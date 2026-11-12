import type { RecordRecovery, RecordView } from "./index.ts";
import { lastRole } from "./transcript.ts";

/** Shared Continue gate for commands, open-session recovery and saved summaries. */
export function canContinue(view: RecordView): boolean {
  const role = lastRole(view.entries);
  return (
    !view.questions.some((state) => state.kind === "pending") &&
    (view.turn.kind === "interrupted" ||
      view.queuedSteers.length > 0 ||
      role === "user" ||
      role === "toolResult")
  );
}

/** Recovery for an idle record. The caller suppresses this while a live turn runs. */
export function recordRecovery(record: RecordView): RecordRecovery {
  if (!canContinue(record)) {
    return { kind: "none" };
  }
  if (record.turn.kind === "interrupted") {
    return { kind: "continue-required", turn: record.turn.id };
  }
  if (record.turn.kind === "settled" && record.turn.outcome !== "complete") {
    return {
      kind: record.turn.outcome === "failed" ? "reply-failed" : "reply-aborted",
      turn: record.turn.id,
    };
  }
  if (record.teacherHandoff.kind === "pending") {
    return {
      conclusionId: record.teacherHandoff.conclusionId,
      kind: "teacher-pending",
    };
  }
  if (record.queuedSteers.length > 0 && record.turn.kind === "settled") {
    return { kind: "continue-required", turn: record.turn.id };
  }
  return { kind: "none" };
}
