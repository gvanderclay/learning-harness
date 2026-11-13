import type {
  RecordRecovery,
  RecordView,
  TranscriptEntry,
  TurnState,
} from "./index.ts";
import { lastRole } from "./transcript.ts";

function replyHasText(entries: readonly TranscriptEntry[]): boolean {
  const last = entries.at(-1);
  return (
    last?.kind === "assistant" &&
    last.message.content.some(
      (block) => block.type === "text" && block.text.trim().length > 0
    )
  );
}

/** Late Abort must not strand an empty reply or a reply to a stall nudge. */
export function resumableTurn(
  turn: TurnState,
  entries: readonly TranscriptEntry[]
): boolean {
  if (turn.kind === "interrupted") {
    return true;
  }
  if (turn.kind !== "settled") {
    return false;
  }
  if (turn.outcome === "stalled") {
    return true;
  }
  const last = entries.at(-1);
  const before = entries.at(-2);
  return (
    turn.outcome === "aborted" &&
    last?.kind === "assistant" &&
    last.message.stopReason === "stop" &&
    (!replyHasText(entries) ||
      (before?.kind === "user" && before.origin === "nudge")) &&
    !last.message.content.some((block) => block.type === "toolCall")
  );
}

/** Shared Continue gate for commands, open-session recovery and saved summaries. */
export function canContinue(view: RecordView): boolean {
  const role = lastRole(view.entries);
  return (
    !view.questions.some((state) => state.kind === "pending") &&
    (resumableTurn(view.turn, view.entries) ||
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
  if (record.turn.kind === "settled" && record.turn.outcome === "stalled") {
    return {
      kind: replyHasText(record.entries) ? "reply-stalled" : "reply-missing",
      turn: record.turn.id,
    };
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
