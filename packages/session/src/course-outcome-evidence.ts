import { isDeepStrictEqual } from "node:util";
import type {
  CourseAttemptResultWire,
  CourseEvidenceWire,
} from "@learning-harness/contract";
import {
  type CourseAnswerEvidence,
  type CourseAttemptListing,
  courseAnswerEvidence,
  evidenceFormat,
  type RecordView,
} from "@learning-harness/record";
import {
  COURSE_SCORE_WINDOW_SIZE,
  type CourseOutcomeAnswer,
  scoreCourseOutcome,
} from "./course-outcome-score.ts";
import type { CourseProgressLesson } from "./course-progress.ts";

type Outcome = CourseEvidenceWire["outcomes"][number];
type Included = Outcome["window"][number];
type Excluded = Outcome["excluded"][number];
type Position = Pick<
  Excluded,
  "answerRef" | "answeredAt" | "questionId" | "session"
>;

function position(
  row: CourseAnswerEvidence,
  session: RecordView["id"]
): Position {
  return {
    answeredAt: row.answer.answeredAt,
    answerRef: row.answerRef,
    questionId: row.question.id,
    session,
  };
}

export type CourseAnswerDisposition =
  | { readonly correct: boolean; readonly ownWords: boolean }
  | {
      readonly reason: CourseEvidenceWire["outcomes"][number]["excluded"][number]["reason"];
      readonly unresolved: boolean;
    };
type Disposition = CourseAnswerDisposition;

function exclude(reason: Excluded["reason"], unresolved = false): Disposition {
  return { reason, unresolved };
}

function disposition(row: CourseAnswerEvidence): CourseAnswerDisposition {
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

/**
 * The scorer's eligibility decision for one saved course answer. Exposed for
 * read-only measurement so it cannot drift into a second copy of the rules.
 * Correctness, own words and exclusions are the same values the evidence read uses.
 */
export function courseAnswerDisposition(
  row: CourseAnswerEvidence
): CourseAnswerDisposition {
  return disposition(row);
}

function include(
  row: CourseAnswerEvidence,
  result: Extract<Disposition, { correct: boolean }>,
  session: RecordView["id"]
): Included {
  const { answer, question, phase } = row;
  const choices =
    answer.kind === "probe" ? answer.answers.map(({ label }) => label) : [];
  return {
    ...position(row, session),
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

function classifiedAnswers(view: RecordView) {
  const rows = view.courseEvidencePolicy
    ? courseAnswerEvidence(view.entries)
    : [];
  return rows.map((row) => ({
    result: disposition(row),
    row,
    session: view.id,
  }));
}

type CountedAnswer = CourseOutcomeAnswer & Position;

function countedAnswer(
  row: CourseAnswerEvidence,
  counted: Extract<Disposition, { correct: boolean }>,
  session: RecordView["id"]
): CountedAnswer {
  return {
    ...position(row, session),
    ...counted,
    id: `${session}:${row.answerRef}`,
  };
}

function windowMatches(
  window: Outcome["window"],
  counted: readonly CountedAnswer[]
): boolean {
  const expected = counted.slice(-COURSE_SCORE_WINDOW_SIZE);
  return (
    window.length === expected.length &&
    window.every((saved, index) => {
      const row = expected[index];
      return (
        row &&
        saved.answerRef === row.answerRef &&
        saved.session === row.session &&
        saved.questionId === row.questionId &&
        saved.answeredAt === row.answeredAt &&
        saved.correct === row.correct &&
        (saved.format === "own-words") === row.ownWords
      );
    })
  );
}

function freshOutcomeInputs(
  answers: readonly CourseAnswerEvidence[],
  session: RecordView["id"]
) {
  const fresh = new Map<number, Map<string, CountedAnswer>>();
  const unsettled = new Set<number | null>();
  for (const row of answers) {
    const answer = disposition(row);
    if ("reason" in answer) {
      if (answer.unresolved) {
        unsettled.add(row.outcome);
      }
    } else if (row.outcome !== null) {
      const counted = countedAnswer(row, answer, session);
      const bucket = fresh.get(row.outcome) ?? new Map<string, CountedAnswer>();
      bucket.set(counted.id, counted);
      fresh.set(row.outcome, bucket);
    }
  }
  return { fresh, unsettled };
}

function retainedAnswers(counted: readonly CountedAnswer[]) {
  // Keep the exact five-answer window and the only older fact the scorer
  // consults: whether a correct own-words answer aged out.
  const start = Math.max(0, counted.length - COURSE_SCORE_WINDOW_SIZE);
  const olderOwnWords = counted
    .slice(0, start)
    .find((answer) => answer.correct && answer.ownWords);
  return olderOwnWords
    ? [olderOwnWords, ...counted.slice(start)]
    : counted.slice(start);
}

function verifiedSeal(
  attempt: CourseAttemptListing,
  prior: Map<number, readonly CountedAnswer[]>
): CourseProgressLesson["sealed"][number] | undefined {
  const { build, result, scoring, session } = attempt;
  if (!(result && scoring)) {
    return;
  }
  const { fresh, unsettled } = freshOutcomeInputs(scoring.answers, session);
  const outcomes: (Outcome["status"] | null)[] = [];
  const carry = build !== undefined && scoring.observed;
  for (const saved of scoring.outcomes) {
    const newAnswers = fresh.get(saved.outcome);
    const inherited = carry ? (prior.get(saved.outcome) ?? []) : [];
    const counted = [...inherited, ...(newAnswers?.values() ?? [])];
    const score = scoreCourseOutcome(counted);
    const { reason, status } = outcomeStatus(
      score,
      unsettled.has(null) || unsettled.has(saved.outcome)
    );
    if (
      saved.score !== (score.windowIds.length ? score.score : null) ||
      saved.status !== status ||
      saved.reason !== reason ||
      !windowMatches(saved.window, counted)
    ) {
      return;
    }
    outcomes.push(newAnswers?.size ? status : null);
    if (carry) {
      prior.set(saved.outcome, retainedAnswers(counted));
    }
  }
  return { outcomes, session, state: result.state };
}

/** Verify the seal's credit against attributed eligible facts. An inherited
 * score or duplicate reference is not fresh evidence. The catalog already
 * checked that these attempts are a current build chain with exact packets. */
export function verifiedProgressSeals(
  attempts: readonly CourseAttemptListing[]
): CourseProgressLesson["sealed"] | undefined {
  const accepted: CourseProgressLesson["sealed"][number][] = [];
  const prior = new Map<number, readonly CountedAnswer[]>();
  for (const attempt of attempts) {
    const verified = verifiedSeal(attempt, prior);
    if (!verified) {
      return;
    }
    accepted.push(verified);
  }
  return accepted;
}

/** The score follows the exact saved packet and its build, never a display label or index across builds. */
export function courseOutcomeEvidence(
  view: RecordView,
  earlier: readonly RecordView[] = []
): CourseEvidenceWire {
  const enabled = view.courseEvidencePolicy !== undefined;
  const sealed = view.courseAttempt?.seal?.result;
  if (sealed) {
    const { outcomes, passMark, status, unattributed } = sealed;
    return {
      kind: "formative",
      outcomes: enabled ? outcomes : [],
      passMark,
      revision: view.revision,
      session: view.id,
      status,
      unattributed,
    };
  }
  const classified = classifiedAnswers(view);
  const previous = earlier.flatMap((attempt) =>
    attempt.courseAttempt?.seal &&
    attempt.courseAttempt.build !== undefined &&
    attempt.courseAttempt.chainStart === view.courseAttempt?.chainStart &&
    attempt.courseAttempt.build === view.courseAttempt.build &&
    isDeepStrictEqual(attempt.lesson, view.lesson)
      ? classifiedAnswers(attempt).filter(({ result }) => "correct" in result)
      : []
  );
  const unattributed = classified.flatMap(({ row, result, session }) =>
    row.outcome === null && "reason" in result
      ? [{ ...position(row, session), reason: result.reason }]
      : []
  );
  const unbound = classified.some(
    ({ row, result }) =>
      row.outcome === null && "unresolved" in result && result.unresolved
  );
  const answers = [...previous, ...classified];
  return {
    kind: "formative",
    outcomes: (enabled ? (view.lesson?.outcomes ?? []) : []).map(
      (text, index): Outcome => {
        const outcome = index + 1;
        const eligible = new Map<string, Included>();
        const excluded: Excluded[] = [];
        let unresolved = unbound;
        for (const { row, result, session } of answers) {
          if (row.outcome !== outcome) {
            continue;
          }
          if ("reason" in result) {
            excluded.push({ ...position(row, session), reason: result.reason });
            unresolved ||= result.unresolved;
          } else {
            eligible.set(
              `${session}:${row.answerRef}`,
              include(row, result, session)
            );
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

function savedTutorNotes(
  view: RecordView
): Pick<
  CourseAttemptResultWire,
  "taught" | "tutorSummary" | "misunderstandings"
> {
  const assessment = view.phaseEvents.at(-1);
  const summary = assessment?.assessment.summary;
  const planAssistant = view.plans[0]?.source.assistantId;
  const planIndex = view.entries.findIndex(
    (entry) => entry.id === planAssistant
  );
  const publicQuestions = new Set(
    view.questions.filter((q) => q.kind !== "rejected").map((q) => q.entry.id)
  );
  // Keep excerpts of saved tutor text associated with real teaching cards, not a plan,
  // attempted tool call, private judgment, or a claim that the learner understood it.
  const taught =
    planIndex < 0
      ? []
      : view.entries
          .slice(planIndex + 1)
          .flatMap((entry) => {
            if (
              entry.kind !== "assistant" ||
              entry.message.stopReason === "error" ||
              entry.message.stopReason === "aborted" ||
              !entry.questions.some(
                (q) => q.face.nodeId && publicQuestions.has(q.id)
              )
            ) {
              return [];
            }
            const text = entry.message.content
              .flatMap((block) => (block.type === "text" ? [block.text] : []))
              .join("")
              .trim();
            return text
              ? [
                  {
                    entryRef: entry.id,
                    text: text.length > 1200 ? `${text.slice(0, 1200)}…` : text,
                  },
                ]
              : [];
          })
          .slice(-5);
  return {
    misunderstandings: [], // No dedicated saved public misunderstanding event. A miss is not one.
    taught,
    tutorSummary:
      assessment && summary?.trim()
        ? { entryRef: assessment.id, text: summary }
        : null,
  };
}

export function courseAttemptResult(
  view: RecordView,
  attempt: number,
  history: readonly RecordView[],
  finishedAt: number
): CourseAttemptResultWire {
  const evidence = courseOutcomeEvidence(view, history);
  // Old unscored attempts still get an explicit row for every saved outcome.
  const outcomes = view.courseEvidencePolicy
    ? evidence.outcomes
    : (view.lesson?.outcomes ?? []).map(
        (text, index): Outcome => ({
          excluded: [],
          outcome: index + 1,
          reason: "no-eligible-evidence",
          score: null,
          status: "not-shown",
          text,
          window: [],
        })
      );
  return {
    ...savedTutorNotes(view),
    attempt,
    finishedAt,
    kind: "result",
    outcomes,
    passMark: evidence.passMark,
    session: view.id,
    state:
      outcomes.length > 0 && outcomes.every(({ status }) => status === "shown")
        ? "done"
        : "finished-with-gaps",
    status: evidence.status,
    unattributed: evidence.unattributed,
  };
}
