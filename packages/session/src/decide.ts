import type { DurableInput, RecordView } from "@learning-harness/record";
import type { CommandOutcome } from "./index.ts";

/**
 * Pure acceptance policy (graft from candidate 1's session/core.ts decide()).
 * Every turn rule lives in this one table, testable without Pi, a store or a server.
 * Session.submit runs it inside its serialized lane; record.commit re-checks only invariants.
 *
 * Order matters and is part of the contract:
 * 1. receipt replay (exact same id + payload) wins over everything, even while running;
 * 2. id reused with another payload -> "id-reused";
 * 3. active run -> "busy";
 * 4. teacher boundary reached -> "teacher-boundary";
 * 5. per action:
 *    - message: refused while any question is pending -> "pending-question";
 *    - answer: unknown id -> "unknown-question"; already answered -> "already-answered";
 *    - continue: only when view.turn is "interrupted", or the record ends at input the model has
 *      not answered -> otherwise "cannot-continue".
 */
export type Decision =
  | { readonly kind: "replay"; readonly outcome: CommandOutcome }
  | { readonly kind: "accept"; readonly startsRun: boolean }
  | {
      readonly kind: "refuse";
      readonly reason: Extract<CommandOutcome, { kind: "refused" }>["reason"];
    };

export function decide(
  view: RecordView,
  active: boolean,
  command: { readonly id: string; readonly action: DurableInput }
): Decision {
  throw new Error("not implemented");
}
