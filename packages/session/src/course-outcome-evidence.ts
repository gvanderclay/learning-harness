import type { CourseEvidenceWire } from "@learning-harness/contract";
import {
  type CourseAnswerEvidence,
  courseAnswerEvidence,
  evidenceFormat,
  type RecordView,
} from "@learning-harness/record";
import { scoreCourseOutcome } from "./course-outcome-score.ts";

type Outcome = CourseEvidenceWire["outcomes"][number];
type Included = Outcome["window"][number];
type Excluded = Outcome["excluded"][number];
type Position = Pick<Excluded, "answerRef" | "answeredAt" | "questionId">;

function position(row: CourseAnswerEvidence): Position {
  return {
    answeredAt: row.answer.answeredAt,
    answerRef: row.answerRef,
    questionId: row.question.id,
  };
}

type Disposition =
  | { readonly correct: boolean; readonly ownWords: boolean }
  | { readonly reason: Excluded["reason"]; readonly unresolved: boolean };

function exclude(reason: Excluded["reason"], unresolved = false): Disposition {
  return { reason, unresolved };
}

function disposition(row: CourseAnswerEvidence): Disposition {
  const { answer, judgment, outcome, question, source } = row;
  if (question.face.type === "predict") {
    return exclude("prediction");
  }
  if (source === "unbound") {
    return exclude("unbound-diagnostic", true);
  }
  if (outcome === null) {
    return exclude("not-an-outcome-check");
  }
  if (answer.kind === "skipped") {
    return exclude("skipped");
  }
  if (judgment?.assistance === "hinted") {
    return exclude("hinted");
  }
  if (judgment?.standard === "below-standard") {
    return exclude("below-standard");
  }
  if (source === "superseded" || source === "unsourced") {
    return exclude(
      source === "superseded" ? "superseded-brief" : "unsourced-diagnostic",
      true
    );
  }
  if (answer.dontKnow) {
    return exclude("dont-know-policy", true);
  }
  if (!evidenceFormat(row)) {
    return exclude("unsupported-response", true);
  }
  if (!judgment) {
    return exclude("judgment-missing", true);
  }
  if (
    judgment.assistance !== "unaided" ||
    judgment.standard !== "at-standard"
  ) {
    return exclude("eligibility-uncertain", true);
  }
  if (answer.kind === "probe") {
    return { correct: answer.correct, ownWords: false };
  }
  switch (judgment.verdict) {
    case "partial":
      return exclude("partial-credit-policy", true);
    case "correct":
    case "incorrect":
      return { correct: judgment.verdict === "correct", ownWords: true };
    default:
      return exclude("grade-uncertain", true);
  }
}

function include(
  row: CourseAnswerEvidence,
  result: Extract<Disposition, { correct: boolean }>
): Included {
  const { answer, question, phase } = row;
  const choices =
    answer.kind === "probe" ? answer.answers.map(({ label }) => label) : [];
  return {
    ...position(row),
    correct: result.correct,
    format: result.ownWords ? "own-words" : "choice",
    phase,
    question: question.face.text,
    ...(question.face.details === undefined
      ? {}
      : { questionDetails: question.face.details }),
    response: answer.kind === "recall" ? [answer.text] : choices,
  };
}

function outcomeStatus(
  score: ReturnType<typeof scoreCourseOutcome>,
  unresolved: boolean
): Pick<Outcome, "status" | "reason"> {
  if (unresolved) {
    return { reason: "unresolved-evidence", status: "unresolved" };
  }
  if (score.windowIds.length === 0) {
    return { reason: "no-eligible-evidence", status: "not-shown" };
  }
  if (!score.passesScore) {
    return { reason: "below-pass-mark", status: "not-shown" };
  }
  if (score.ownWordsInWindow) {
    return { reason: "shown", status: "shown" };
  }
  return score.ownWordsBeforeWindow
    ? { reason: "own-words-window-policy", status: "unresolved" }
    : { reason: "needs-own-words", status: "not-shown" };
}

/** The immutable attempt is the only source. No raw entries or answer keys cross this boundary. */
export function courseOutcomeEvidence(view: RecordView): CourseEvidenceWire {
  const enabled = view.courseEvidencePolicy !== undefined;
  const rows = enabled ? courseAnswerEvidence(view.entries) : [];
  const classified = rows.map((row) => ({ result: disposition(row), row }));
  const unattributed = classified.flatMap(({ row, result }) =>
    row.outcome === null && "reason" in result
      ? [{ ...position(row), reason: result.reason }]
      : []
  );
  const unbound = classified.some(
    ({ row, result }) =>
      row.outcome === null && "unresolved" in result && result.unresolved
  );
  return {
    kind: "formative",
    outcomes: (enabled ? (view.lesson?.outcomes ?? []) : []).map(
      (text, index): Outcome => {
        const outcome = index + 1;
        const eligible = new Map<string, Included>();
        const excluded: Excluded[] = [];
        let unresolved = unbound;
        for (const { row, result } of classified) {
          if (row.outcome !== outcome) {
            continue;
          }
          if ("reason" in result) {
            excluded.push({ ...position(row), reason: result.reason });
            unresolved ||= result.unresolved;
          } else {
            eligible.set(row.answerRef, include(row, result));
          }
        }
        const score = scoreCourseOutcome(
          [...eligible].map(([id, item]) => ({
            correct: item.correct,
            id,
            ownWords: item.format === "own-words",
          }))
        );
        return {
          ...outcomeStatus(score, unresolved),
          excluded,
          outcome,
          score: score.windowIds.length > 0 ? score.score : null,
          text,
          window: score.windowIds.flatMap((id) => {
            const item = eligible.get(id);
            return item ? [item] : [];
          }),
        };
      }
    ),
    passMark: 0.9,
    revision: view.revision,
    session: view.id,
    status: enabled ? "observed" : "unscored-legacy",
    unattributed,
  };
}
