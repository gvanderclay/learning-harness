import {
  type CommandReceipt,
  canContinue,
  type DurableInput,
  type RecordView,
} from "@learning-harness/record";
import type { CommandOutcome } from "./index.ts";

type Refusal = Extract<CommandOutcome, { kind: "refused" }>["reason"];

export type Decision =
  | { readonly kind: "replay"; readonly outcome: CommandOutcome }
  | { readonly kind: "accept"; readonly startsRun: boolean }
  | { readonly kind: "refuse"; readonly reason: Refusal };

function decideAction(
  view: RecordView,
  action: DurableInput,
  active: boolean
): Decision {
  const pending = view.questions.filter((state) => state.kind === "pending");
  switch (action.kind) {
    case "dismiss-steer":
      return view.queuedSteers.some((steer) => steer.id === action.steer)
        ? { kind: "accept", startsRun: false }
        : { kind: "refuse", reason: "steer-not-queued" };
    case "message":
      return pending.length > 0 && !active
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
      if (view.practice) {
        return { kind: "refuse", reason: "practice-material-fixed" };
      }
      // Same gates as the record's own, checked again there before it reads the spec.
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
  if (
    active &&
    command.action.kind !== "message" &&
    command.action.kind !== "dismiss-steer"
  ) {
    return { kind: "refuse", reason: "busy" };
  }
  const decision = decideAction(view, command.action, active);
  return active && decision.kind === "accept"
    ? { ...decision, startsRun: false }
    : decision;
}
