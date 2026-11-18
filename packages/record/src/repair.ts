import type { QuestionId } from "@learning-harness/questions";
import type { SessionFile } from "./file.ts";
import type { RepairReport, TranscriptEntry, TurnState } from "./index.ts";
import {
  closeDangling,
  concludedIn,
  conclusions,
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

function repose(file: SessionFile): {
  readonly entries: readonly TranscriptEntry[];
  readonly ids: QuestionId[];
} {
  const last = file.entries.at(-1);
  if (last?.kind !== "assistant") {
    return { entries: file.entries, ids: [] };
  }
  const known = new Set(last.questions.map((q) => q.source.ordinal));
  const added = questionsIn({
    askedAt: last.message.timestamp,
    assistantId: last.id,
    before: file.entries.slice(0, -1),
    ...(file.courseEvidencePolicy
      ? { courseEvidencePolicy: file.courseEvidencePolicy }
      : {}),
    mechanics: file.mechanics,
    message: last.message,
    ...(file.probeConclusionPolicy
      ? { probeConclusionPolicy: file.probeConclusionPolicy }
      : {}),
    probePolicy: file.probePolicy ? "source-grounded" : "historical",
    savedQuestions: last.questions,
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

export function repair(
  file: SessionFile,
  now: number
): { readonly next: SessionFile; readonly report: RepairReport } {
  if (file.courseSeal) {
    return { next: file, report: noRepair };
  }
  const reposed = repose(file);
  const closed = closeDangling(
    reposed.entries,
    (call, batch, final) => keepFinalQuestions(call, batch, final),
    now
  );
  const entries = withHandoff(closed.entries, now);
  const turn = resolvedTurn(file.turn, entries);
  const [conclusion] = conclusions(entries);
  let handoff = file.teacherHandoff;
  if (conclusion && (!handoff || handoff.kind === "none")) {
    handoff = {
      automatic: false,
      conclusionId: conclusion.id,
      kind: "pending",
    };
  } else if (handoff?.kind === "pending" && handoff.automatic) {
    handoff = { ...handoff, automatic: false };
  }
  if (
    entries === file.entries &&
    turn === file.turn &&
    handoff === file.teacherHandoff
  ) {
    return { next: file, report: noRepair };
  }
  return {
    next: {
      ...file,
      ...(handoff ? { teacherHandoff: handoff } : {}),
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
