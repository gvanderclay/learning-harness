import type {
  CommandReceipt,
  DurableInput,
  RecordView,
  TranscriptEntry,
} from "@learning-harness/record";
import type { CommandOutcome } from "./index.ts";

type Refusal = Extract<CommandOutcome, { kind: "refused" }>["reason"];

/**
 * The acceptance table. Rows are checked in order: a saved receipt wins over everything, even a
 * running turn; then a reused id, a running turn and the teacher boundary; then the action's own
 * rules. Session.submit runs it inside its serialized lane; record.commit re-checks only invariants.
 */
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
      return pending.length === 0 &&
        (view.turn.kind === "interrupted" ||
          endsAtUnansweredInput(view.entries))
        ? { kind: "accept", startsRun: true }
        : { kind: "refuse", reason: "cannot-continue" };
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
  if (view.phaseEvents.length > 0) {
    return { kind: "refuse", reason: "teacher-boundary" };
  }
  return decideAction(view, command.action);
}
