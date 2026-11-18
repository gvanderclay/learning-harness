import { fileURLToPath } from "node:url";
import { isCourseId } from "@learning-harness/course-builder";
import type { CourseEvidenceWire } from "../packages/contract/src/index.ts";
import {
  type CourseAnswerEvidence,
  CourseRemovalError,
  courseAnswerEvidence,
  openStore,
  type QuestionState,
  RecordAccessError,
  RecordFileError,
  type RecordView,
  type SessionId,
} from "../packages/record/src/index.ts";
import {
  courseAnswerDisposition,
  courseOutcomeEvidence,
} from "../packages/session/src/course-outcome-evidence.ts";

const SESSION_ID = /^learning_[0-9a-f]{32}$/u;
const LESSON_ID = /^c[0-9]+-l[0-9]+$/u;
const OWNER_MINUTES = /^(?<index>[1-9]\d*)=(?<minutes>\d+(?:\.\d+)?)$/u;
export const DEFAULT_IDLE_MINUTES = 5;
const MINUTE_MS = 60_000;

type Phase = "probe" | "teach" | "unknown";

export interface TrialAttemptRef {
  readonly course: string;
  readonly lesson: string;
  readonly session: string;
}

interface QuestionTally {
  readonly answered: number;
  readonly asked: number;
  readonly pending: number;
}

export interface TrialQuestionCounts {
  /** Ask/decision cards, including finish choices; never score evidence. */
  readonly clarifications: QuestionTally;
  readonly eligible: {
    readonly total: number;
    readonly choice: number;
    readonly ownWords: number;
    readonly correct: number;
    readonly incorrect: number;
    readonly byPhase: Readonly<Record<Phase, number>>;
  };
  readonly excluded: {
    readonly total: number;
    readonly unresolved: number;
    readonly unattributed: number;
    readonly byReason: Readonly<Record<string, number>>;
  };
  /** Graded probe/recall checks, the questions that can make a lesson long. */
  readonly graded: QuestionTally & {
    readonly choice: number;
    readonly ownWords: number;
  };
  /** Asked graded checks by saved phase. */
  readonly gradedByPhase: Readonly<Record<Phase, number>>;
  readonly inWindow: {
    /** Distinct window rows from this attempt. */
    readonly thisAttempt: number;
    /** Window rows across the chain; a sealed retake may inherit earlier ones. */
    readonly allAttempts: number;
  };
  /** Answered graded checks with no saved course-evidence row. */
  readonly missingAnswers: number;
  /** Predictions are prompts, never score evidence. */
  readonly predictions: QuestionTally;
  /** Cards the record refused; they were not shown and are not asked. */
  readonly rejected: number;
}

export interface TrialDuration {
  readonly complete: boolean;
  /** First saved event to the sealed finish or last saved event. */
  readonly elapsedMs: number | undefined;
  readonly missingDurations: number;
  readonly missingTimestamps: number;
  /** Sum of gaps between nearby saved events, outside saved model response time. */
  readonly nearbyEventMs: number | undefined;
  /** Learner-supplied timing, kept separate from record-derived values. */
  readonly ownerMinutes: number | undefined;
  /** Sum of saved assistant response durations; waiting, not study time. */
  readonly tutorResponseMs: number | undefined;
  readonly unobservedGapsMs: readonly number[];
  /** Gaps longer than the cutoff that are not saved model response time. */
  readonly unobservedMs: number | undefined;
}

export interface TrialAttemptMeasurement {
  readonly attempt: number | undefined;
  readonly course: string;
  readonly duration: TrialDuration;
  readonly finishedAt: number | undefined;
  readonly lesson: string;
  readonly outcomes: number;
  readonly outcomesShown: number;
  readonly problems: readonly string[];
  readonly questions: TrialQuestionCounts;
  readonly revision: number;
  readonly sealed: boolean;
  readonly session: string;
  readonly status: "done" | "finished-with-gaps" | "interrupted" | "open";
}

export interface TrialUnread {
  readonly attempt: TrialAttemptRef;
  readonly reason: string;
}

export interface TrialMeasurementReport {
  readonly attempts: readonly TrialAttemptMeasurement[];
  readonly duplicates: number;
  readonly problems: readonly string[];
  readonly unread: readonly TrialUnread[];
}

interface MutableTally {
  answered: number;
  asked: number;
  pending: number;
}

function tally(): MutableTally {
  return { answered: 0, asked: 0, pending: 0 };
}

function questionKind(
  entry: QuestionState["entry"]
): "clarification" | "graded-choice" | "graded-own-words" | "prediction" {
  if (entry.face.kind === "ask") {
    return "clarification";
  }
  if (entry.face.type === "predict") {
    return "prediction";
  }
  return entry.face.kind === "probe" ? "graded-choice" : "graded-own-words";
}

function phaseOfQuestion(
  question: QuestionState["entry"],
  row: CourseAnswerEvidence | undefined,
  assistantOrder: ReadonlyMap<string, number>,
  handoffIndex: number
): Phase {
  if (row) {
    return row.phase;
  }
  const index = assistantOrder.get(question.source.assistantId);
  if (index === undefined) {
    return "unknown";
  }
  return handoffIndex >= 0 && index > handoffIndex ? "teach" : "probe";
}

function addReason(counts: Record<string, number>, reason: string): void {
  counts[reason] = (counts[reason] ?? 0) + 1;
}

function windowCounts(
  view: RecordView,
  evidence: CourseEvidenceWire
): TrialQuestionCounts["inWindow"] {
  const thisAttempt = new Set<string>();
  let allAttempts = 0;
  for (const outcome of evidence.outcomes) {
    for (const item of outcome.window) {
      allAttempts += 1;
      if (item.session === view.id) {
        thisAttempt.add(item.answerRef);
      }
    }
  }
  return { allAttempts, thisAttempt: thisAttempt.size };
}

interface AskedCounts {
  readonly answeredGraded: ReadonlySet<string>;
  readonly clarifications: MutableTally;
  readonly graded: MutableTally & { choice: number; ownWords: number };
  readonly gradedByPhase: Record<Phase, number>;
  readonly predictions: MutableTally;
  readonly rejected: number;
}

function targetTally(
  kind: ReturnType<typeof questionKind>,
  graded: QuotedTally,
  predictions: MutableTally,
  clarifications: MutableTally
): MutableTally {
  if (kind === "graded-choice" || kind === "graded-own-words") {
    return graded;
  }
  return kind === "prediction" ? predictions : clarifications;
}

interface QuotedTally extends MutableTally {
  choice: number;
  ownWords: number;
}

function countAsked(
  view: RecordView,
  rows: readonly CourseAnswerEvidence[]
): AskedCounts {
  const rowsByQuestion = new Map(
    rows.map((row) => [row.question.id, row] as const)
  );
  const assistantOrder = new Map<string, number>();
  let handoffIndex = -1;
  for (const [index, entry] of view.entries.entries()) {
    if (entry.kind === "assistant") {
      assistantOrder.set(entry.id, index);
    }
    if (entry.kind === "probe-handoff" && handoffIndex < 0) {
      handoffIndex = index;
    }
  }
  const graded: QuotedTally = { ...tally(), choice: 0, ownWords: 0 };
  const predictions = tally();
  const clarifications = tally();
  const gradedByPhase: Record<Phase, number> = {
    probe: 0,
    teach: 0,
    unknown: 0,
  };
  const answeredGraded = new Set<string>();
  const seen = new Set<string>();
  let rejected = 0;
  for (const state of view.questions) {
    if (seen.has(state.entry.id)) {
      continue;
    }
    seen.add(state.entry.id);
    if (state.kind === "rejected") {
      rejected += 1;
      continue;
    }
    const kind = questionKind(state.entry);
    const target = targetTally(kind, graded, predictions, clarifications);
    target.asked += 1;
    if (state.kind === "pending") {
      target.pending += 1;
    } else {
      target.answered += 1;
    }
    if (kind === "graded-choice") {
      graded.choice += 1;
    } else if (kind === "graded-own-words") {
      graded.ownWords += 1;
    }
    if (kind === "graded-choice" || kind === "graded-own-words") {
      gradedByPhase[
        phaseOfQuestion(
          state.entry,
          rowsByQuestion.get(state.entry.id),
          assistantOrder,
          handoffIndex
        )
      ] += 1;
      if (state.kind === "answered") {
        answeredGraded.add(state.entry.id);
      }
    }
  }
  return {
    answeredGraded,
    clarifications,
    graded,
    gradedByPhase,
    predictions,
    rejected,
  };
}

interface EligibleCounts {
  readonly eligible: TrialQuestionCounts["eligible"];
  readonly excludedByReason: Record<string, number>;
  readonly rowQuestions: ReadonlySet<string>;
  readonly unattributed: number;
  readonly unresolved: number;
}

function countEligible(rows: readonly CourseAnswerEvidence[]): EligibleCounts {
  const excludedByReason: Record<string, number> = {};
  const eligible = {
    byPhase: { probe: 0, teach: 0, unknown: 0 } as Record<Phase, number>,
    choice: 0,
    correct: 0,
    incorrect: 0,
    ownWords: 0,
    total: 0,
  };
  const rowQuestions = new Set<string>();
  let unattributed = 0;
  let unresolved = 0;
  for (const row of rows) {
    if (row.question.face.kind === "ask") {
      continue;
    }
    rowQuestions.add(row.question.id);
    if (row.question.face.type === "predict") {
      continue;
    }
    const disposition = courseAnswerDisposition(row);
    if ("correct" in disposition) {
      eligible.total += 1;
      if (row.question.face.kind === "probe") {
        eligible.choice += 1;
      } else {
        eligible.ownWords += 1;
      }
      if (disposition.correct) {
        eligible.correct += 1;
      } else {
        eligible.incorrect += 1;
      }
      eligible.byPhase[row.phase] += 1;
    } else {
      addReason(excludedByReason, disposition.reason);
      if (disposition.unresolved) {
        unresolved += 1;
      }
    }
    if (row.outcome === null) {
      unattributed += 1;
    }
  }
  return {
    eligible,
    excludedByReason,
    rowQuestions,
    unattributed,
    unresolved,
  };
}

export function countTrialQuestions(
  view: RecordView,
  evidence: CourseEvidenceWire,
  rows: readonly CourseAnswerEvidence[]
): TrialQuestionCounts {
  const asked = countAsked(view, rows);
  const counted = countEligible(rows);
  let missingAnswers = 0;
  for (const question of asked.answeredGraded) {
    if (counted.rowQuestions.has(question)) {
      continue;
    }
    if (view.courseEvidencePolicy) {
      missingAnswers += 1;
      addReason(counted.excludedByReason, "missing-answer-evidence");
    } else {
      addReason(counted.excludedByReason, "unscored-legacy");
    }
  }
  return {
    clarifications: asked.clarifications,
    eligible: counted.eligible,
    excluded: {
      byReason: counted.excludedByReason,
      total: Object.values(counted.excludedByReason).reduce(
        (sum, value) => sum + value,
        0
      ),
      unattributed: counted.unattributed,
      unresolved: counted.unresolved,
    },
    graded: asked.graded,
    gradedByPhase: asked.gradedByPhase,
    inWindow: windowCounts(view, evidence),
    missingAnswers,
    predictions: asked.predictions,
    rejected: asked.rejected,
  };
}

interface DurationPoint {
  readonly at: number;
  readonly kind: string;
}

interface ResponseInterval {
  readonly end: number;
  readonly start: number;
}

function validTimestamp(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

interface DurationFacts {
  readonly intervals: readonly ResponseInterval[];
  readonly missingDurations: number;
  readonly missingTimestamps: number;
  readonly points: readonly DurationPoint[];
}

function addTimestamp(
  points: DurationPoint[],
  at: number | undefined,
  kind: string
): number {
  if (validTimestamp(at)) {
    points.push({ at, kind });
    return 0;
  }
  return 1;
}

function addEntryDuration(
  entry: RecordView["entries"][number],
  points: DurationPoint[],
  intervals: ResponseInterval[]
): { missingDurations: number; missingTimestamps: number } {
  if (entry.kind === "user") {
    return {
      missingDurations: 0,
      missingTimestamps:
        entry.origin === "nudge"
          ? 0
          : addTimestamp(
              points,
              entry.message.timestamp,
              `user:${entry.origin}`
            ),
    };
  }
  if (entry.kind === "assistant") {
    const missingTimestamps = addTimestamp(
      points,
      entry.message.timestamp,
      "assistant-request"
    );
    if (
      validTimestamp(entry.message.timestamp) &&
      validTimestamp(entry.message.durationMs)
    ) {
      intervals.push({
        end: entry.message.timestamp + entry.message.durationMs,
        start: entry.message.timestamp,
      });
      points.push({
        at: entry.message.timestamp + entry.message.durationMs,
        kind: "assistant-response-end",
      });
      return { missingDurations: 0, missingTimestamps };
    }
    return { missingDurations: 1, missingTimestamps };
  }
  if (entry.kind === "tool") {
    return {
      missingDurations: 0,
      missingTimestamps: addTimestamp(
        points,
        entry.message.timestamp,
        "tool-result"
      ),
    };
  }
  return {
    missingDurations: 0,
    missingTimestamps: addTimestamp(points, entry.timestamp, "probe-handoff"),
  };
}

function collectDurationFacts(view: RecordView): DurationFacts {
  const points: DurationPoint[] = [];
  const intervals: ResponseInterval[] = [];
  let missingDurations = 0;
  let missingTimestamps = 0;
  for (const entry of view.entries) {
    const added = addEntryDuration(entry, points, intervals);
    missingDurations += added.missingDurations;
    missingTimestamps += added.missingTimestamps;
  }
  const seenQuestions = new Set<string>();
  for (const state of view.questions) {
    if (state.kind === "rejected" || seenQuestions.has(state.entry.id)) {
      continue;
    }
    seenQuestions.add(state.entry.id);
    missingTimestamps += addTimestamp(
      points,
      state.entry.askedAt,
      "question-asked"
    );
    if (state.kind === "answered") {
      missingTimestamps += addTimestamp(
        points,
        state.answer.answeredAt,
        "question-answered"
      );
    }
  }
  const finishedAt = view.courseAttempt?.seal?.result.finishedAt;
  if (finishedAt !== undefined) {
    missingTimestamps += addTimestamp(points, finishedAt, "sealed-finish");
  }
  return { intervals, missingDurations, missingTimestamps, points };
}

function uniquePoints(points: readonly DurationPoint[]): DurationPoint[] {
  const sorted = points.toSorted((left, right) => left.at - right.at);
  const unique: DurationPoint[] = [];
  for (const point of sorted) {
    if (unique.at(-1)?.at !== point.at) {
      unique.push(point);
    }
  }
  return unique;
}

function durationOwner(ownerMinutes: number | undefined): number | undefined {
  return ownerMinutes !== undefined &&
    Number.isFinite(ownerMinutes) &&
    ownerMinutes > 0
    ? ownerMinutes
    : undefined;
}

function isResponseGap(
  intervals: readonly ResponseInterval[],
  from: number,
  to: number
): boolean {
  return intervals.some(
    (interval) => interval.start <= from + 1 && interval.end >= to - 1
  );
}

function summarizeDuration(
  unique: readonly DurationPoint[],
  intervals: readonly ResponseInterval[],
  idleCutoffMs: number
): Pick<
  TrialDuration,
  | "complete"
  | "elapsedMs"
  | "nearbyEventMs"
  | "tutorResponseMs"
  | "unobservedGapsMs"
  | "unobservedMs"
> {
  const [first] = unique;
  const last = unique.at(-1);
  if (!(first && last) || last.at < first.at) {
    return {
      complete: false,
      elapsedMs: undefined,
      nearbyEventMs: undefined,
      tutorResponseMs: undefined,
      unobservedGapsMs: [],
      unobservedMs: undefined,
    };
  }
  const elapsedMs = last.at - first.at;
  let nearbyEventMs = 0;
  let tutorResponseMs = 0;
  let unobservedMs = 0;
  const unobservedGapsMs: number[] = [];
  for (let index = 1; index < unique.length; index += 1) {
    const from = unique[index - 1];
    const to = unique[index];
    if (!(from && to)) {
      continue;
    }
    const gap = to.at - from.at;
    if (gap <= 0) {
      continue;
    }
    if (isResponseGap(intervals, from.at, to.at)) {
      tutorResponseMs += gap;
    } else if (gap <= idleCutoffMs) {
      nearbyEventMs += gap;
    } else {
      unobservedMs += gap;
      unobservedGapsMs.push(gap);
    }
  }
  return {
    complete: elapsedMs === nearbyEventMs + tutorResponseMs + unobservedMs,
    elapsedMs,
    nearbyEventMs,
    tutorResponseMs,
    unobservedGapsMs,
    unobservedMs,
  };
}

export function measureTrialDuration(
  view: RecordView,
  ownerMinutes: number | undefined,
  idleCutoffMs: number
): TrialDuration {
  const facts = collectDurationFacts(view);
  const summary = summarizeDuration(
    uniquePoints(facts.points),
    facts.intervals,
    idleCutoffMs
  );
  return {
    ...summary,
    complete:
      summary.complete &&
      facts.missingTimestamps === 0 &&
      facts.missingDurations === 0,
    missingDurations: facts.missingDurations,
    missingTimestamps: facts.missingTimestamps,
    ownerMinutes: durationOwner(ownerMinutes),
  };
}

type EvidenceOutcome = CourseEvidenceWire["outcomes"][number];
type EvidenceWindowRow = EvidenceOutcome["window"][number];

function verifyWindowRow(
  outcome: EvidenceOutcome,
  item: EvidenceWindowRow,
  view: RecordView,
  byRef: ReadonlyMap<string, CourseAnswerEvidence>,
  problems: string[]
): void {
  if (item.session === undefined) {
    problems.push(
      `outcome ${outcome.outcome} cites ${item.answerRef} without an attempt identity.`
    );
    return;
  }
  if (item.session !== view.id) {
    return;
  }
  const saved = byRef.get(item.answerRef);
  if (!saved) {
    problems.push(
      `outcome ${outcome.outcome} cites ${item.answerRef} from this attempt, but no eligible saved answer has that ref.`
    );
    return;
  }
  const disposition = courseAnswerDisposition(saved);
  if (!("correct" in disposition)) {
    return;
  }
  if (
    disposition.correct !== item.correct ||
    (saved.question.face.kind === "probe") === (item.format === "own-words")
  ) {
    problems.push(
      `outcome ${outcome.outcome} cites ${item.answerRef} with a different correctness or format than the saved answer.`
    );
  }
}

function openWindowMatches(
  outcome: EvidenceOutcome,
  view: RecordView,
  eligible: readonly CourseAnswerEvidence[]
): boolean {
  const expected = eligible
    .filter((row) => row.outcome === outcome.outcome)
    .slice(-5);
  return (
    outcome.window.length === expected.length &&
    outcome.window.every((item, index) => {
      const saved = expected[index];
      if (saved === undefined) {
        return false;
      }
      const disposition = courseAnswerDisposition(saved);
      return (
        item.answerRef === saved.answerRef &&
        item.session === view.id &&
        "correct" in disposition &&
        item.correct === disposition.correct &&
        (item.format === "own-words") ===
          (saved.question.face.kind === "recall")
      );
    })
  );
}

function verifyOutcome(
  outcome: EvidenceOutcome,
  view: RecordView,
  eligible: readonly CourseAnswerEvidence[],
  byRef: ReadonlyMap<string, CourseAnswerEvidence>,
  sealed: boolean,
  problems: string[]
): void {
  if (outcome.window.length > 5) {
    problems.push(
      `outcome ${outcome.outcome} has ${outcome.window.length} answers in its window; the policy allows five.`
    );
  }
  for (const item of outcome.window) {
    verifyWindowRow(outcome, item, view, byRef, problems);
  }
  if (!(sealed || openWindowMatches(outcome, view, eligible))) {
    problems.push(
      `outcome ${outcome.outcome} window does not match this attempt's last five eligible answers.`
    );
  }
}

function verifyWindows(
  view: RecordView,
  evidence: CourseEvidenceWire,
  rows: readonly CourseAnswerEvidence[],
  problems: string[]
): void {
  if (evidence.session !== view.id) {
    problems.push("evidence belongs to a different session.");
  }
  const eligible = rows.filter(
    (row) => "correct" in courseAnswerDisposition(row)
  );
  const byRef = new Map(eligible.map((row) => [row.answerRef, row] as const));
  const sealed = view.courseAttempt?.seal !== undefined;
  for (const outcome of evidence.outcomes) {
    verifyOutcome(outcome, view, eligible, byRef, sealed, problems);
  }
}

export function measureCourseAttempt(input: {
  readonly ref: TrialAttemptRef;
  readonly view: RecordView;
  readonly ownerMinutes?: number;
  readonly idleCutoffMs?: number;
}): TrialAttemptMeasurement {
  const { ref, view } = input;
  const problems: string[] = [];
  if (!view.lesson) {
    problems.push("record has no saved lesson packet.");
  }
  if (!view.courseAttempt) {
    problems.push("record is not a course attempt.");
  }
  const evidence = courseOutcomeEvidence(view);
  const rows = view.courseEvidencePolicy
    ? courseAnswerEvidence(view.entries)
    : [];
  verifyWindows(view, evidence, rows, problems);
  const questions = countTrialQuestions(view, evidence, rows);
  const duration = measureTrialDuration(
    view,
    input.ownerMinutes,
    input.idleCutoffMs ?? DEFAULT_IDLE_MINUTES * MINUTE_MS
  );
  if (
    duration.elapsedMs !== undefined &&
    duration.nearbyEventMs !== undefined &&
    duration.tutorResponseMs !== undefined &&
    duration.unobservedMs !== undefined &&
    duration.nearbyEventMs +
      duration.tutorResponseMs +
      duration.unobservedMs !==
      duration.elapsedMs
  ) {
    problems.push("duration parts do not add up to elapsed time.");
  }
  const sealedResult = view.courseAttempt?.seal?.result;
  let status: TrialAttemptMeasurement["status"] = "open";
  if (sealedResult) {
    status = sealedResult.state;
  } else if (view.turn.kind === "interrupted") {
    status = "interrupted";
  }
  if (
    questions.graded.asked !==
    questions.graded.answered + questions.graded.pending
  ) {
    problems.push("graded asked count does not equal answered plus pending.");
  }
  if (questions.eligible.total > questions.graded.answered) {
    problems.push("eligible count exceeds answered graded checks.");
  }
  if (questions.inWindow.thisAttempt > questions.eligible.total) {
    problems.push("window count exceeds this attempt's eligible answers.");
  }
  return {
    attempt: view.courseAttempt?.number,
    course: ref.course,
    duration,
    finishedAt: sealedResult?.finishedAt,
    lesson: ref.lesson,
    outcomes: view.lesson?.outcomes.length ?? evidence.outcomes.length,
    outcomesShown: evidence.outcomes.filter(
      (outcome) => outcome.status === "shown"
    ).length,
    problems,
    questions,
    revision: view.revision,
    sealed: sealedResult !== undefined,
    session: ref.session,
    status,
  };
}

interface TrialMeasureInput {
  readonly attempts: readonly TrialAttemptRef[];
  readonly checkChain?: (attempt: TrialAttemptRef) => Promise<void>;
  readonly idleMinutes?: number;
  readonly ownerMinutes?: ReadonlyMap<string, number>;
  readonly read: (attempt: TrialAttemptRef) => Promise<RecordView | undefined>;
}

function uniqueAttempts(attempts: readonly TrialAttemptRef[]): {
  duplicates: number;
  problems: string[];
  unique: Map<string, TrialAttemptRef>;
} {
  const unique = new Map<string, TrialAttemptRef>();
  const problems: string[] = [];
  let duplicates = 0;
  for (const attempt of attempts) {
    const previous = unique.get(attempt.session);
    if (!previous) {
      unique.set(attempt.session, attempt);
      continue;
    }
    duplicates += 1;
    if (
      previous.course !== attempt.course ||
      previous.lesson !== attempt.lesson
    ) {
      problems.push(
        `session ${attempt.session} was supplied with two different course/lesson owners.`
      );
    }
  }
  return { duplicates, problems, unique };
}

function readableReason(error: unknown): string {
  return error instanceof RecordFileError || error instanceof RecordAccessError
    ? error.message
    : "unreadable saved attempt";
}

async function measureOne(
  input: TrialMeasureInput,
  ref: TrialAttemptRef,
  idleCutoffMs: number
): Promise<TrialAttemptMeasurement | TrialUnread> {
  try {
    await input.checkChain?.(ref);
    const view = await input.read(ref);
    if (!view) {
      return { attempt: ref, reason: "not found as an owned course attempt" };
    }
    const ownerMinutes = input.ownerMinutes?.get(ref.session);
    return measureCourseAttempt({
      idleCutoffMs,
      ref,
      view,
      ...(ownerMinutes === undefined ? {} : { ownerMinutes }),
    });
  } catch (error) {
    if (
      error instanceof CourseRemovalError &&
      error.code === "course-recovery"
    ) {
      throw error;
    }
    return { attempt: ref, reason: readableReason(error) };
  }
}

export async function measureTrial(
  input: TrialMeasureInput
): Promise<TrialMeasurementReport> {
  const idleMinutes = input.idleMinutes ?? DEFAULT_IDLE_MINUTES;
  if (!(Number.isFinite(idleMinutes) && idleMinutes > 0)) {
    throw new Error("idleMinutes must be a positive number.");
  }
  const idleCutoffMs = idleMinutes * MINUTE_MS;
  const counted = uniqueAttempts(input.attempts);
  const attempts: TrialAttemptMeasurement[] = [];
  const unread: TrialUnread[] = [];
  for (const ref of counted.unique.values()) {
    // biome-ignore lint/performance/noAwaitInLoops: The store serializes reads, and a failure is reported per explicit attempt.
    const result = await measureOne(input, ref, idleCutoffMs);
    if ("reason" in result) {
      unread.push(result);
      continue;
    }
    attempts.push(result);
    counted.problems.push(
      ...result.problems.map(
        (problem) =>
          `${ref.course}/${ref.lesson} (${shortSession(ref.session)}): ${problem}`
      )
    );
  }
  return {
    attempts,
    duplicates: counted.duplicates,
    problems: counted.problems,
    unread,
  };
}

function shortSession(session: string): string {
  return session.length > 10 ? `…${session.slice(-8)}` : session;
}

function formatMinutes(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) {
    return "unknown";
  }
  const minutes = value / MINUTE_MS;
  return minutes >= 10 ? `${Math.round(minutes)}m` : `${minutes.toFixed(1)}m`;
}

function formatOwnerMinutes(value: number | undefined): string {
  return value === undefined ? "—" : `${value}m`;
}

function formatReasons(reasons: Readonly<Record<string, number>>): string {
  const entries = Object.entries(reasons).sort(([left], [right]) =>
    left.localeCompare(right)
  );
  return entries.length === 0
    ? "none"
    : entries.map(([reason, count]) => `${reason} ${count}`).join(", ");
}

function renderAttempt(
  attempt: TrialAttemptMeasurement,
  index: number
): string {
  const { questions, duration } = attempt;
  return [
    `### ${index + 1}. ${attempt.course}/${attempt.lesson} — attempt ${attempt.attempt ?? "?"} (${attempt.session})`,
    `State: ${attempt.status}${attempt.sealed ? " (sealed)" : ""}; outcomes shown ${attempt.outcomesShown}/${attempt.outcomes}; revision ${attempt.revision}.`,
    `Questions: graded asked ${questions.graded.asked} (choice ${questions.graded.choice}, own words ${questions.graded.ownWords}; probe ${questions.gradedByPhase.probe}, teach ${questions.gradedByPhase.teach}, unknown phase ${questions.gradedByPhase.unknown}); answered ${questions.graded.answered}; pending ${questions.graded.pending}; predictions ${questions.predictions.asked} (${questions.predictions.answered} answered); clarifications/decisions ${questions.clarifications.asked} (${questions.clarifications.answered} answered); rejected ${questions.rejected}.`,
    `Eligible: ${questions.eligible.total} (choice ${questions.eligible.choice}, own words ${questions.eligible.ownWords}; correct ${questions.eligible.correct}, incorrect ${questions.eligible.incorrect}; probe ${questions.eligible.byPhase.probe}, teach ${questions.eligible.byPhase.teach}, unknown phase ${questions.eligible.byPhase.unknown}).`,
    `Current five-answer window: ${questions.inWindow.thisAttempt} from this attempt, ${questions.inWindow.allAttempts} across the chain (a sealed retake may inherit earlier answers; this is not a total eligible count).`,
    `Excluded: ${questions.excluded.total} (${formatReasons(questions.excluded.byReason)}; unresolved ${questions.excluded.unresolved}; unattributed ${questions.excluded.unattributed}; missing answer evidence ${questions.missingAnswers}).`,
    `Duration (${duration.complete ? "record-complete" : "incomplete"}): elapsed ${formatMinutes(duration.elapsedMs)}; nearby saved-event intervals ${formatMinutes(duration.nearbyEventMs)}; saved model response ${formatMinutes(duration.tutorResponseMs)}; unobserved gaps ${formatMinutes(duration.unobservedMs)}${duration.unobservedGapsMs.length ? ` (${duration.unobservedGapsMs.map((gap) => formatMinutes(gap)).join(", ")})` : ""}; missing timestamps ${duration.missingTimestamps}; missing response durations ${duration.missingDurations}; owner-stated ${formatOwnerMinutes(duration.ownerMinutes)}.`,
    ...(attempt.problems.length
      ? [`Problems: ${attempt.problems.join(" ")}`]
      : []),
  ].join("\n");
}

export function renderTrialReport(
  report: TrialMeasurementReport,
  options: { readonly idleMinutes?: number } = {}
): string {
  const idleMinutes = options.idleMinutes ?? DEFAULT_IDLE_MINUTES;
  const lines = [
    "# Course trial measurements",
    "",
    "Read-only report from saved course-attempt records. No model was called, no record was repaired, and no external telemetry was sent.",
    "",
    `Interpretation: **elapsed** is the first saved event to the sealed finish or last saved event. **Nearby saved-event intervals** are gaps of at most ${idleMinutes} minute(s) outside saved model response time; they are not learner attention. **Saved model response** is waiting time from assistant durations, not study time. **Unobserved gaps** are longer gaps outside response time; they are unknown, not necessarily pauses. Missing timestamps leave duration unknown and are never filled in.`,
    "",
    "Eligible means answers saved in this attempt that the scorer can count. The five-answer window is shown separately and is never called a total eligible count. Predictions, asks, decisions and rejected cards are not graded checks.",
    "",
    `Attempts read: ${report.attempts.length}; distinct lessons: ${new Set(report.attempts.map((attempt) => `${attempt.course}/${attempt.lesson}`)).size} (the first-five check expects five); duplicate supplies ignored: ${report.duplicates}; unread: ${report.unread.length}.`,
    "",
    "| # | Lesson | Attempt | State | Outcomes | Asked | Answered | Eligible | Window (this) | Excluded | Pending | Elapsed | Nearby | Model | Unobserved | Owner |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...report.attempts.map((attempt, index) => {
      const q = attempt.questions;
      const d = attempt.duration;
      return `| ${index + 1} | ${attempt.course}/${attempt.lesson} | ${attempt.attempt ?? "?"} | ${attempt.status} | ${attempt.outcomesShown}/${attempt.outcomes} | ${q.graded.asked} | ${q.graded.answered} | ${q.eligible.total} | ${q.inWindow.thisAttempt} | ${q.excluded.total} | ${q.graded.pending} | ${formatMinutes(d.elapsedMs)} | ${formatMinutes(d.nearbyEventMs)} | ${formatMinutes(d.tutorResponseMs)} | ${formatMinutes(d.unobservedMs)} | ${formatOwnerMinutes(d.ownerMinutes)} |`;
    }),
    "",
    "## Attempts",
    "",
    ...report.attempts.map((attempt, index) => renderAttempt(attempt, index)),
    "",
    "## Unread attempts",
    "",
    ...(report.unread.length
      ? report.unread.map(
          (item) =>
            `- ${item.attempt.course}/${item.attempt.lesson} (${shortSession(item.attempt.session)}): ${item.reason}`
        )
      : ["None."]),
    "",
    "## Data problems",
    "",
    ...(report.problems.length
      ? report.problems.map((problem) => `- ${problem}`)
      : ["None."]),
    "",
    "## Owner judgment (fill in privately)",
    "",
    "Copy this report into your private worksheet. For each of the first five lessons, record whether it felt too long and whether the displayed evidence supports each result. Use your own timing where the record is incomplete; do not treat nearby saved-event intervals or model response time as time you spent studying. If a lesson was too long, the first fix is fewer outcomes per lesson; the copied score numbers are the second fix.",
    "",
  ];
  return lines.join("\n");
}

export interface TrialCliOptions {
  readonly attempts: readonly TrialAttemptRef[];
  readonly help: boolean;
  readonly idleMinutes: number;
  readonly json: boolean;
  readonly learning: string;
  readonly ownerMinutes: ReadonlyMap<string, number>;
}

function parseAttempt(value: string): TrialAttemptRef {
  const parts = value.split("/");
  if (parts.length !== 3) {
    throw new Error(
      `Attempt must be COURSE/LESSON/SESSION, got ${JSON.stringify(value)}.`
    );
  }
  const [course, lesson, session] = parts;
  if (!(course && isCourseId(course))) {
    throw new Error(`Invalid course id in attempt ${JSON.stringify(value)}.`);
  }
  if (!(lesson && LESSON_ID.test(lesson))) {
    throw new Error(`Invalid lesson id in attempt ${JSON.stringify(value)}.`);
  }
  if (!(session && SESSION_ID.test(session))) {
    throw new Error(`Invalid session id in attempt ${JSON.stringify(value)}.`);
  }
  return { course, lesson, session };
}

interface TrialParseState {
  attempts: TrialAttemptRef[];
  help: boolean;
  idleMinutes: number;
  json: boolean;
  learning: string | undefined;
  ownerByIndex: { index: number; minutes: number }[];
}

function parseOwnerMinutes(value: string): { index: number; minutes: number } {
  const match = OWNER_MINUTES.exec(value);
  const index = Number(match?.groups?.index);
  const minutes = Number(match?.groups?.minutes);
  if (
    !(
      Number.isSafeInteger(index) &&
      index > 0 &&
      Number.isFinite(minutes) &&
      minutes > 0
    )
  ) {
    throw new Error(
      `--owner-minutes must be INDEX=MINUTES with a 1-based attempt index, got ${JSON.stringify(value)}.`
    );
  }
  return { index, minutes };
}

function parseIdleMinutes(value: string): number {
  const parsed = Number(value);
  if (!(Number.isFinite(parsed) && parsed > 0)) {
    throw new Error("--idle-minutes must be a positive number.");
  }
  return parsed;
}

function applyValueOption(
  flag: string,
  value: string,
  state: TrialParseState
): void {
  switch (flag) {
    case "--learning": {
      state.learning = value;
      return;
    }
    case "--attempt": {
      state.attempts.push(parseAttempt(value));
      return;
    }
    case "--idle-minutes": {
      state.idleMinutes = parseIdleMinutes(value);
      return;
    }
    case "--owner-minutes": {
      state.ownerByIndex.push(parseOwnerMinutes(value));
      return;
    }
    default: {
      throw new Error(`Unknown option ${JSON.stringify(flag)}.`);
    }
  }
}

function ownerMinutesFor(
  attempts: readonly TrialAttemptRef[],
  ownerByIndex: readonly { index: number; minutes: number }[]
): ReadonlyMap<string, number> {
  const ownerMinutes = new Map<string, number>();
  for (const { index, minutes } of ownerByIndex) {
    const attempt = attempts[index - 1];
    if (!attempt) {
      throw new Error(
        `--owner-minutes index ${index} has no matching --attempt.`
      );
    }
    if (ownerMinutes.has(attempt.session)) {
      throw new Error(
        `--owner-minutes was supplied twice for ${shortSession(attempt.session)}.`
      );
    }
    ownerMinutes.set(attempt.session, minutes);
  }
  return ownerMinutes;
}

export function parseTrialArguments(args: readonly string[]): TrialCliOptions {
  const state: TrialParseState = {
    attempts: [],
    help: false,
    idleMinutes: DEFAULT_IDLE_MINUTES,
    json: false,
    learning: undefined,
    ownerByIndex: [],
  };
  for (let at = 0; at < args.length; at += 1) {
    const flag = args[at] ?? "";
    if (flag === "--help" || flag === "-h") {
      state.help = true;
      continue;
    }
    if (flag === "--json") {
      state.json = true;
      continue;
    }
    const value = args[at + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${flag}.`);
    }
    applyValueOption(flag, value, state);
    at += 1;
  }
  if (state.help) {
    return {
      attempts: state.attempts,
      help: true,
      idleMinutes: state.idleMinutes,
      json: state.json,
      learning: state.learning ?? "",
      ownerMinutes: new Map(),
    };
  }
  if (!state.learning) {
    throw new Error("--learning DIRECTORY is required; there is no default.");
  }
  if (state.attempts.length === 0) {
    throw new Error(
      "At least one explicit --attempt COURSE/LESSON/SESSION is required."
    );
  }
  return {
    attempts: state.attempts,
    help: false,
    idleMinutes: state.idleMinutes,
    json: state.json,
    learning: state.learning,
    ownerMinutes: ownerMinutesFor(state.attempts, state.ownerByIndex),
  };
}

export const TRIAL_USAGE = `Usage: node scripts/course-trial-measurements.ts --learning DIRECTORY --attempt COURSE/LESSON/SESSION [--attempt ...] [--owner-minutes INDEX=MINUTES ...] [--idle-minutes MINUTES] [--json]

Reads only the explicitly named course attempts. It reads each named lesson's
saved chain to validate ownership and refuse a pending recovery/removal, but it
never lists courses, opens a tutor turn, grades, repairs or writes a record.
--learning has no default. The store lease is read-only and refuses while
another backend holds the folder.`;

function chainChecker(
  store: Awaited<ReturnType<typeof openStore>>
): (attempt: TrialAttemptRef) => Promise<void> {
  const checked = new Map<string, Promise<void>>();
  return (attempt) => {
    const key = `${attempt.course}/${attempt.lesson}`;
    let check = checked.get(key);
    if (!check) {
      check = (async () => {
        const history = await store.readCourseHistory(
          attempt.course,
          attempt.lesson
        );
        if (!history.some((view) => view.id === attempt.session)) {
          throw new RecordAccessError(
            "course-attempt",
            "The named attempt is not in the saved lesson chain."
          );
        }
      })();
      checked.set(key, check);
    }
    return check;
  };
}

export async function runTrialCommand(options: TrialCliOptions): Promise<{
  readonly exitCode: number;
  readonly report: TrialMeasurementReport;
  readonly text: string;
}> {
  const store = await openStore(options.learning, options.learning);
  try {
    if (store.courseRemovalPending) {
      throw new CourseRemovalError("course-recovery");
    }
    const report = await measureTrial({
      attempts: options.attempts,
      checkChain: chainChecker(store),
      idleMinutes: options.idleMinutes,
      ownerMinutes: options.ownerMinutes,
      read: (attempt) =>
        store.readCourseAttempt(
          attempt.course,
          attempt.lesson,
          attempt.session as SessionId
        ),
    });
    const rendered = options.json
      ? JSON.stringify(report, null, 2)
      : renderTrialReport(report, { idleMinutes: options.idleMinutes });
    return {
      exitCode: report.problems.length > 0 || report.unread.length > 0 ? 1 : 0,
      report,
      text: rendered.split(options.learning).join("<learning>"),
    };
  } finally {
    await store.close();
  }
}

function sanitize(error: unknown, learning: string): string {
  const text = error instanceof Error ? error.message : "Unknown error.";
  return text.split(learning).join("<learning>");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const options = parseTrialArguments(process.argv.slice(2));
    if (options.help) {
      console.log(TRIAL_USAGE);
    } else {
      const result = await runTrialCommand(options);
      console.log(result.text);
      process.exitCode = result.exitCode;
    }
  } catch (error) {
    const learning = process.argv.includes("--learning")
      ? (process.argv[process.argv.indexOf("--learning") + 1] ?? "")
      : "";
    console.error(sanitize(error, learning));
    process.exitCode = 1;
  }
}
