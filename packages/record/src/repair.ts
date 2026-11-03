import type { QuestionId } from "@learning-harness/questions";
import type { SessionFileV1 } from "./file.ts";
import type { RepairReport, TranscriptEntry, TurnState } from "./index.ts";
import {
  closeDangling,
  concludedIn,
  hasPendingQuestion,
  keepFinalQuestions,
  questionsIn,
  withHandoff,
} from "./transcript.ts";

export const noRepair: RepairReport = {
  addedHandoff: false,
  interrupted: [],
  reposed: [],
};

/** A question call saved without its entry is posed again only from the record's literally last message. */
function repose(
  file: SessionFileV1,
  now: number
): {
  readonly entries: readonly TranscriptEntry[];
  readonly ids: QuestionId[];
} {
  const last = file.entries.at(-1);
  if (last?.kind !== "assistant") {
    return { entries: file.entries, ids: [] };
  }
  const known = new Set(last.questions.map((q) => q.source.ordinal));
  const added = questionsIn({
    askedAt: now,
    assistantId: last.id,
    mechanics: file.mechanics,
    message: last.message,
  }).filter((question) => !known.has(question.source.ordinal));
  if (added.length === 0) {
    return { entries: file.entries, ids: [] };
  }
  const questions = [...last.questions, ...added].sort(
    (left, right) => left.source.ordinal - right.source.ordinal
  );
  return {
    entries: [...file.entries.slice(0, -1), { ...last, questions }],
    ids: added.map((question) => question.id),
  };
}

/** An open question or a conclusion in this turn ends it; anything else needs an explicit Continue. */
function resolvedTurn(
  turn: TurnState,
  entries: readonly TranscriptEntry[]
): TurnState {
  if (turn.kind !== "unfinished") {
    return turn;
  }
  return hasPendingQuestion(entries) || concludedIn(entries, turn.id)
    ? { id: turn.id, kind: "settled", outcome: "complete" }
    : { id: turn.id, kind: "interrupted" };
}

/** Pure and idempotent: repairing a repaired file returns it unchanged. Never runs a tool or invents a result. */
export function repair(
  file: SessionFileV1,
  now: number
): { readonly next: SessionFileV1; readonly report: RepairReport } {
  const reposed = repose(file, now);
  const closed = closeDangling(reposed.entries, keepFinalQuestions, now);
  const entries = withHandoff(closed.entries, now);
  const turn = resolvedTurn(file.turn, entries);
  if (entries === file.entries && turn === file.turn) {
    return { next: file, report: noRepair };
  }
  return {
    next: {
      ...file,
      entries,
      revision: file.revision + 1,
      turn,
      updatedAt: now,
    },
    report: {
      addedHandoff: entries !== closed.entries,
      interrupted: closed.closed,
      reposed: reposed.ids,
    },
  };
}
