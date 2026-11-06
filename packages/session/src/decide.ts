import type {
  CommandReceipt,
  DurableInput,
  RecordView,
  TranscriptEntry,
} from "@learning-harness/record";
import type { CommandOutcome } from "./index.ts";

type Refusal = Extract<CommandOutcome, { kind: "refused" }>["reason"];

export type Decision =
  | { readonly kind: "replay"; readonly outcome: CommandOutcome }
  | { readonly kind: "accept"; readonly startsRun: boolean }
  | { readonly kind: "refuse"; readonly reason: Refusal };

function endsAtUnansweredInput(entries: readonly TranscriptEntry[]): boolean {
  for (const entry of entries.toReversed()) {
    switch (entry.kind) {
      case "assistant":
        if (
          entry.message.stopReason !== "error" &&
          entry.message.stopReason !== "aborted"
        ) {
          return false;
        }
        break;
      case "tool":
      case "user":
      case "probe-handoff":
        return true;
      default: {
        const exhaustive: never = entry;
        return exhaustive;
      }
    }
  }
  return false;
}

/** The legacy selected-lab tracer ends at its assessment; new learning continues to the teacher. */
function pastTeacherBoundary(view: RecordView): boolean {
  return view.kind !== "learning" && view.phaseEvents.length > 0;
}

export function canContinue(view: RecordView): boolean {
  return (
    !(
      pastTeacherBoundary(view) ||
      view.questions.some((state) => state.kind === "pending")
    ) &&
    (view.turn.kind === "interrupted" || endsAtUnansweredInput(view.entries))
  );
}

function decideAction(view: RecordView, action: DurableInput): Decision {
  const pending = view.questions.filter((state) => state.kind === "pending");
  switch (action.kind) {
    case "message":
      return pending.length > 0
        ? { kind: "refuse", reason: "pending-question" }
        : { kind: "accept", startsRun: true };
    case "answer": {
      const target = view.questions.find(
        (state) => state.entry.id === action.question
      );
      if (!target) {
        return { kind: "refuse", reason: "unknown-question" };
      }
      if (target.kind !== "pending") {
        return { kind: "refuse", reason: "already-answered" };
      }
      return { kind: "accept", startsRun: pending.length === 1 };
    }
    case "continue":
      return canContinue(view)
        ? { kind: "accept", startsRun: true }
        : { kind: "refuse", reason: "cannot-continue" };
    case "use-lab":
      // Same gates as the record's own, checked again there before it reads the spec.
      if (view.kind !== "learning") {
        return { kind: "refuse", reason: "not-learning" };
      }
      if (pending.length > 0) {
        return { kind: "refuse", reason: "pending-question" };
      }
      if (view.lab !== undefined && view.lab !== action.lab) {
        return { kind: "refuse", reason: "lab-already-associated" };
      }
      // Choosing the already-chosen lab again saves nothing new and starts no turn.
      return { kind: "accept", startsRun: view.lab === undefined };
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}

export function decide(
  view: RecordView,
  active: boolean,
  command: { readonly id: string; readonly action: DurableInput },
  prior: CommandReceipt | "id-reused" | null
): Decision {
  if (prior === "id-reused") {
    return { kind: "refuse", reason: "id-reused" };
  }
  if (prior) {
    return {
      kind: "replay",
      outcome: { kind: "accepted", receipt: prior, replay: true },
    };
  }
  if (active) {
    return { kind: "refuse", reason: "busy" };
  }
  if (pastTeacherBoundary(view)) {
    return { kind: "refuse", reason: "teacher-boundary" };
  }
  return decideAction(view, command.action);
}
