// Practice scheduler adapted from DeepTutor 60fb3bd (Apache-2.0).
// Copyright 2025 Data Intelligence Lab, The University of Hong Kong.
// Modified for TypeScript, backend Again/Good grading and a learning-folder aggregate.
// See ../LICENSE-DeepTutor and ../README.md for source paths and policy differences.
import {
  type AnswerInput,
  answer,
  type LearnerAnswer,
  type QuestionEntry,
  type QuestionId,
} from "@learning-harness/questions";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

export class ReviewError extends Error {
  readonly reason: "invalid" | "conflict" | "missing" | "unavailable";
  constructor(reason: ReviewError["reason"], options?: ErrorOptions) {
    super(reason, options);
    this.reason = reason;
  }
}
const number = Type.Number({ minimum: 0 });
const option = Type.Object({ label: Type.String(), value: Type.String() });
type ChoiceCard = Extract<QuestionEntry, { key: { kind: "probe" } }>;
const cardSchema = Type.Unsafe<ChoiceCard>(
  Type.Object({
    askedAt: number,
    face: Type.Object({
      details: Type.Optional(Type.String()),
      kind: Type.Literal("probe"),
      multiSelect: Type.Boolean(),
      nodeId: Type.Optional(Type.String()),
      options: Type.Array(option, { minItems: 2 }),
      text: Type.String(),
      type: Type.Optional(Type.Literal("check")),
    }),
    id: Type.String(),
    key: Type.Object({
      correctValues: Type.Array(Type.String(), { minItems: 1 }),
      explanation: Type.String(),
      kind: Type.Literal("probe"),
    }),
    source: Type.Object({
      assistantId: Type.String(),
      ordinal: Type.Integer({ minimum: 0 }),
    }),
  })
);
const scheduleSchema = {
  dueAt: number,
  ease: Type.Number({ minimum: 1.3 }),
  intervalDays: number,
  lapses: number,
  reviewCount: number,
  streak: number,
};
const itemSchema = Type.Object({
  card: cardSchema,
  id: Type.String(),
  isMistake: Type.Boolean(),
  questionId: Type.String(),
  savedAt: number,
  sessionId: Type.String(),
  sourceAnsweredAt: number,
  version: Type.Integer({ minimum: 0 }),
  ...scheduleSchema,
  suspension: Type.Optional(Type.Object({ at: number, reason: Type.String() })),
});
const submittedSchema = Type.Object({
  answeredAt: number,
  answers: Type.Array(
    Type.Object({ index: Type.Integer({ minimum: 1 }), label: Type.String() })
  ),
  confidence: Type.Optional(number),
  correct: Type.Boolean(),
  dontKnow: Type.Boolean(),
  kind: Type.Literal("probe"),
  thinking: Type.Optional(Type.String()),
  thinkingWhileReading: Type.Optional(Type.String()),
  values: Type.Array(Type.String()),
});
const skippedSchema = Type.Object({
  answeredAt: number,
  kind: Type.Literal("skipped"),
  questionKind: Type.Literal("probe"),
});
const savedAnswerSchema = Type.Union([submittedSchema, skippedSchema]);
const publicItemSchema = Type.Object(
  {
    dueAt: number,
    id: Type.String(),
    isMistake: Type.Boolean(),
    questionId: Type.String(),
    reviewCount: Type.Integer({ minimum: 0 }),
    savedAt: number,
    sessionId: Type.String(),
    sourceAnsweredAt: number,
    suspension: Type.Optional(
      Type.Object({ at: number, reason: Type.String() })
    ),
    text: Type.String(),
    version: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false }
);
const pendingSchema = Type.Object(
  {
    id: Type.String(),
    itemId: Type.String(),
    question: Type.Object(
      {
        details: Type.Optional(Type.String()),
        id: Type.String(),
        kind: Type.Literal("probe"),
        multiSelect: Type.Boolean(),
        options: Type.Array(option),
        text: Type.String(),
      },
      { additionalProperties: false }
    ),
    startedAt: number,
    version: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false }
);
const publicAnswerSchema = Type.Union([
  Type.Object(
    { answeredAt: number, kind: Type.Literal("skipped") },
    { additionalProperties: false }
  ),
  Type.Object(
    {
      answeredAt: number,
      confidence: Type.Optional(number),
      correct: Type.Boolean(),
      dontKnow: Type.Boolean(),
      kind: Type.Literal("probe"),
      thinking: Type.Optional(Type.String()),
      thinkingWhileReading: Type.Optional(Type.String()),
      values: Type.Array(Type.String()),
    },
    { additionalProperties: false }
  ),
]);
const outcomeSchema = Type.Union([
  Type.Object(
    { item: publicItemSchema, kind: Type.Literal("item") },
    { additionalProperties: false }
  ),
  Type.Object(
    { attempt: pendingSchema, kind: Type.Literal("pending") },
    { additionalProperties: false }
  ),
  Type.Object(
    {
      answer: publicAnswerSchema,
      attemptId: Type.String(),
      item: publicItemSchema,
      kind: Type.Literal("result"),
      reveal: Type.Union([
        Type.Object(
          { kind: Type.Literal("none") },
          { additionalProperties: false }
        ),
        Type.Object(
          {
            correctValues: Type.Array(Type.String()),
            explanation: Type.String(),
            kind: Type.Literal("probe"),
          },
          { additionalProperties: false }
        ),
      ]),
    },
    { additionalProperties: false }
  ),
]);
const attemptSchema = Type.Object({
  answer: Type.Optional(savedAnswerSchema),
  card: cardSchema,
  completedAt: Type.Optional(number),
  id: Type.String(),
  itemId: Type.String(),
  startedAt: number,
  status: Type.Union([
    Type.Literal("pending"),
    Type.Literal("answered"),
    Type.Literal("suspended"),
  ]),
  version: Type.Integer({ minimum: 1 }),
});
const progressSchema = Type.Object({
  attempts: Type.Array(attemptSchema),
  items: Type.Array(itemSchema),
  policy: Type.Literal("deeptutor-practice-again-good-v1"),
  receipts: Type.Array(
    Type.Object({
      id: Type.String(),
      outcome: outcomeSchema,
      payload: Type.String(),
    })
  ),
  version: Type.Literal(1),
});
export type ReviewItem = Static<typeof itemSchema>;
export type ReviewAttempt = Omit<Static<typeof attemptSchema>, "answer"> & {
  answer?: LearnerAnswer;
};
export interface ProgressFile
  extends Omit<Static<typeof progressSchema>, "attempts" | "receipts"> {
  attempts: ReviewAttempt[];
  receipts: { id: string; payload: string; outcome: ReviewOutcome }[];
}
/** Remove owned attempts and replay receipts too: neither may resurrect a deleted card. */
export function withoutSessions(
  file: ProgressFile,
  sessions: ReadonlySet<string>
): ProgressFile {
  const removed = new Set(
    file.items
      .filter((item) => sessions.has(item.sessionId))
      .map((item) => item.id)
  );
  if (removed.size === 0) {
    return file;
  }
  return {
    ...file,
    attempts: file.attempts.filter((attempt) => !removed.has(attempt.itemId)),
    items: file.items.filter((item) => !removed.has(item.id)),
    receipts: file.receipts.filter(
      ({ outcome }) =>
        !removed.has(
          outcome.kind === "pending" ? outcome.attempt.itemId : outcome.item.id
        )
    ),
  };
}

export function emptyProgress(): ProgressFile {
  return {
    attempts: [],
    items: [],
    policy: "deeptutor-practice-again-good-v1",
    receipts: [],
    version: 1,
  };
}
export function decodeProgress(value: unknown): ProgressFile {
  if (!Value.Check(progressSchema, value)) {
    throw new ReviewError("unavailable");
  }
  const file = value as ProgressFile;
  const ids = new Set(file.items.map((item) => item.id));
  const origins = new Set(
    file.items.map((item) => JSON.stringify([item.sessionId, item.questionId]))
  );
  if (
    ids.size !== file.items.length ||
    origins.size !== file.items.length ||
    new Set(file.attempts.map((attempt) => attempt.id)).size !==
      file.attempts.length ||
    new Set(file.receipts.map((receipt) => receipt.id)).size !==
      file.receipts.length
  ) {
    throw new ReviewError("unavailable");
  }
  for (const item of file.items) {
    const values = new Set(item.card.face.options.map((opt) => opt.value));
    if (
      values.size !== item.card.face.options.length ||
      item.card.key.correctValues.some((v) => !values.has(v)) ||
      (!item.card.face.multiSelect && item.card.key.correctValues.length !== 1)
    ) {
      throw new ReviewError("unavailable");
    }
  }
  for (const attempt of file.attempts) {
    if (
      !ids.has(attempt.itemId) ||
      (attempt.status === "answered" &&
        (!attempt.answer || attempt.completedAt === undefined)) ||
      (attempt.status === "pending" &&
        (attempt.answer !== undefined || attempt.completedAt !== undefined)) ||
      attempt.card.id !== attempt.id ||
      (attempt.status === "pending" &&
        file.attempts.some(
          (other) =>
            other !== attempt &&
            other.itemId === attempt.itemId &&
            other.status === "pending"
        ))
    ) {
      throw new ReviewError("unavailable");
    }
  }
  return file;
}
export interface ScheduleState {
  ease: number;
  intervalDays: number;
  lapses: number;
  reviewCount: number;
  streak: number;
}
/** Port: DeepTutor 60fb3bd deeptutor/services/practice/scheduler.py:31–60.
 * Backend verdict selects Again/Good; confidence never selects interval strength.
 * The 3-decimal rounding (including Again's 0.007 days) matches that policy. */
function roundedDays(value: number): number {
  if (value >= 365) {
    return 365;
  }
  // Python round(x, 3) in scheduler.py:50 uses nearest/even on the binary float.
  // Math.round(x * 1000) rounds ties up and can first lose the binary remainder.
  // Round its exact positive IEEE-754 ratio instead, preserving the upstream policy.
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, value);
  const raw = bits.getBigUint64(0);
  // biome-ignore lint/suspicious/noBitwiseOperators: decode the IEEE-754 significand and exponent.
  const fraction = (raw & ((1n << 52n) - 1n)) | (1n << 52n);
  // biome-ignore lint/suspicious/noBitwiseOperators: decode the IEEE-754 exponent.
  const exponent = Number((raw >> 52n) & 0x7ffn) - 1023 - 52;
  const numerator = fraction * 1000n;
  // All scheduled intervals reaching this branch are positive, normal and below 365 days.
  // biome-ignore lint/suspicious/noBitwiseOperators: exact binary denominator.
  const denominator = 1n << BigInt(-exponent);
  let units = numerator / denominator;
  const remainder = (numerator % denominator) * 2n;
  if (
    remainder > denominator ||
    (remainder === denominator && units % 2n !== 0n)
  ) {
    units += 1n;
  }
  return Number(units) / 1000;
}
export function schedule(state: ScheduleState, correct: boolean, now: number) {
  let { intervalDays, ease, streak, lapses } = state;
  if (correct) {
    intervalDays =
      intervalDays <= 1 || !state.reviewCount ? 3 : intervalDays * ease;
    streak += 1;
  } else {
    intervalDays = 10 / 1440;
    streak = 0;
    lapses += 1;
    ease = Math.max(1.3, ease - 0.2);
  }
  intervalDays = roundedDays(intervalDays);
  return {
    dueAt: now + intervalDays * 86_400_000,
    ease,
    intervalDays,
    lapses,
    reviewCount: state.reviewCount + 1,
    streak,
  };
}
export type ReviewCommand =
  | { kind: "enroll"; id: string; sessionId: string; questionId: string }
  | { kind: "start"; id: string; itemId: string; version: number }
  | {
      kind: "answer";
      id: string;
      attemptId: string;
      version: number;
      answer: AnswerInput;
    }
  | {
      kind: "suspend";
      id: string;
      itemId: string;
      version: number;
      reason: string;
    };
export interface SourceQuestion {
  readonly answer?: LearnerAnswer;
  readonly entry: QuestionEntry;
  readonly kind: string;
}
export function eligible(source: SourceQuestion): boolean {
  return (
    source.kind === "answered" &&
    source.answer?.kind === "probe" &&
    source.entry.face.kind === "probe" &&
    source.entry.key.kind === "probe" &&
    source.entry.face.type !== "predict"
  );
}
export function publicItem(item: ReviewItem) {
  return {
    dueAt: item.dueAt,
    id: item.id,
    isMistake: item.isMistake,
    questionId: item.questionId,
    reviewCount: item.reviewCount,
    savedAt: item.savedAt,
    sessionId: item.sessionId,
    sourceAnsweredAt: item.sourceAnsweredAt,
    text: item.card.face.text,
    version: item.version,
    ...(item.suspension ? { suspension: { ...item.suspension } } : {}),
  };
}
export function pendingAttempt(attempt: ReviewAttempt) {
  const { face } = attempt.card;
  return {
    id: attempt.id,
    itemId: attempt.itemId,
    question: {
      id: attempt.id,
      kind: "probe" as const,
      text: face.text,
      ...(face.details ? { details: face.details } : {}),
      multiSelect: face.multiSelect,
      options: face.options.map((choice) => ({ ...choice })),
    },
    startedAt: attempt.startedAt,
    version: attempt.version,
  };
}
function publicAnswer(result: LearnerAnswer) {
  if (result.kind === "skipped") {
    return { answeredAt: result.answeredAt, kind: "skipped" as const };
  }
  if (result.kind !== "probe") {
    throw new ReviewError("invalid");
  }
  return {
    answeredAt: result.answeredAt,
    correct: result.correct,
    dontKnow: result.dontKnow,
    kind: "probe" as const,
    values: [...result.values],
    ...(result.confidence === undefined
      ? {}
      : { confidence: result.confidence }),
    ...(result.thinking ? { thinking: result.thinking } : {}),
    ...(result.thinkingWhileReading
      ? { thinkingWhileReading: result.thinkingWhileReading }
      : {}),
  };
}
export type ReviewOutcome =
  | { kind: "item"; item: ReturnType<typeof publicItem> }
  | { kind: "pending"; attempt: ReturnType<typeof pendingAttempt> }
  | {
      kind: "result";
      attemptId: string;
      item: ReturnType<typeof publicItem>;
      answer: ReturnType<typeof publicAnswer>;
      reveal:
        | { kind: "none" }
        | { kind: "probe"; correctValues: string[]; explanation: string };
    };
function compareIds(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}
export function reviewInbox(file: ProgressFile) {
  return {
    items: file.items
      .map(publicItem)
      .sort((a, b) => a.dueAt - b.dueAt || compareIds(a.id, b.id)),
    pending: file.attempts
      .filter((a) => a.status === "pending")
      .map(pendingAttempt),
  };
}
function payloadOf(command: ReviewCommand): string {
  // Explicit fields make receipt identity independent of JSON property insertion order.
  switch (command.kind) {
    case "enroll":
      return JSON.stringify([
        command.kind,
        command.sessionId,
        command.questionId,
      ]);
    case "start":
      return JSON.stringify([command.kind, command.itemId, command.version]);
    case "suspend":
      return JSON.stringify([
        command.kind,
        command.itemId,
        command.version,
        command.reason,
      ]);
    case "answer": {
      const a = command.answer;
      return JSON.stringify([
        command.kind,
        command.attemptId,
        command.version,
        a.kind,
        a.kind === "submit"
          ? [
              a.values,
              a.dontKnow,
              a.confidence,
              a.text,
              a.other,
              a.thinking,
              a.thinkingWhileReading,
            ]
          : null,
      ]);
    }
    default:
      throw new ReviewError("invalid");
  }
}
function checkedAnswer(
  card: QuestionEntry,
  input: AnswerInput,
  now: number
): LearnerAnswer {
  if (input.kind === "submit") {
    if (card.face.kind !== "probe") {
      throw new ReviewError("invalid");
    }
    const { face } = card;
    const values = input.values ?? [];
    if (
      new Set(values).size !== values.length ||
      values.some((v) => !face.options.some((o) => o.value === v)) ||
      (input.dontKnow
        ? values.length > 0
        : values.length === 0 ||
          (!card.face.multiSelect && values.length !== 1)) ||
      input.other ||
      input.text ||
      (input.confidence !== undefined &&
        (!Number.isFinite(input.confidence) ||
          input.confidence < 0 ||
          input.confidence > 100))
    ) {
      throw new ReviewError("invalid");
    }
  }
  return answer(card, input, now);
}
function enrollItem(
  file: ProgressFile,
  command: Extract<ReviewCommand, { kind: "enroll" }>,
  now: number,
  newId: string,
  source?: SourceQuestion
): ReviewOutcome {
  const old = file.items.find(
    (i) =>
      i.sessionId === command.sessionId && i.questionId === command.questionId
  );
  if (old) {
    return { item: publicItem(old), kind: "item" };
  }
  if (
    !(source && eligible(source)) ||
    source.answer?.kind !== "probe" ||
    !Value.Check(cardSchema, source.entry)
  ) {
    throw new ReviewError("invalid");
  }
  const isMistake = !source.answer.correct;
  const item: ReviewItem = {
    card: structuredClone(source.entry),
    dueAt: now + (isMistake ? 1 : 3) * 86_400_000,
    ease: 2.5,
    id: newId,
    intervalDays: 1,
    isMistake,
    lapses: 0,
    questionId: command.questionId,
    reviewCount: 0,
    savedAt: now,
    sessionId: command.sessionId,
    sourceAnsweredAt: source.answer.answeredAt,
    streak: 0,
    version: 0,
  };
  file.items.push(item);
  return { item: publicItem(item), kind: "item" };
}
function completeAttempt(
  file: ProgressFile,
  command: Extract<ReviewCommand, { kind: "answer" }>,
  now: number
): ReviewOutcome {
  const attempt = file.attempts.find((a) => a.id === command.attemptId);
  const item = file.items.find((i) => i.id === attempt?.itemId);
  if (!(attempt && item)) {
    throw new ReviewError("missing");
  }
  if (
    attempt.status !== "pending" ||
    item.suspension ||
    attempt.version !== command.version ||
    item.version !== command.version
  ) {
    throw new ReviewError("conflict");
  }
  const result = checkedAnswer(attempt.card, command.answer, now);
  attempt.answer = result;
  attempt.status = "answered";
  attempt.completedAt = now;
  if (result.kind === "probe") {
    Object.assign(item, schedule(item, result.correct, now));
    item.isMistake ||= !result.correct;
  }
  item.version += 1;
  return {
    answer: publicAnswer(result),
    attemptId: attempt.id,
    item: publicItem(item),
    kind: "result",
    reveal:
      result.kind === "skipped"
        ? { kind: "none" }
        : {
            correctValues: [...attempt.card.key.correctValues],
            explanation: attempt.card.key.explanation,
            kind: "probe",
          },
  };
}
function changeItem(
  file: ProgressFile,
  command: Extract<ReviewCommand, { kind: "start" | "suspend" }>,
  now: number,
  newId: string
): ReviewOutcome {
  const item = file.items.find((i) => i.id === command.itemId);
  if (!item) {
    throw new ReviewError("missing");
  }
  if (item.version !== command.version || item.suspension) {
    throw new ReviewError("conflict");
  }
  if (command.kind === "suspend") {
    if (!command.reason.trim()) {
      throw new ReviewError("invalid");
    }
    item.suspension = { at: now, reason: command.reason.trim() };
    item.version += 1;
    for (const attempt of file.attempts) {
      if (attempt.itemId === item.id && attempt.status === "pending") {
        attempt.status = "suspended";
        attempt.completedAt = now;
      }
    }
    return { item: publicItem(item), kind: "item" };
  }
  if (item.dueAt > now) {
    throw new ReviewError("conflict");
  }
  let attempt = file.attempts.find(
    (a) => a.itemId === item.id && a.status === "pending"
  );
  if (!attempt) {
    item.version += 1;
    attempt = {
      card: { ...structuredClone(item.card), id: newId as QuestionId },
      id: newId,
      itemId: item.id,
      startedAt: now,
      status: "pending",
      version: item.version,
    };
    file.attempts.push(attempt);
  }
  return { attempt: pendingAttempt(attempt), kind: "pending" };
}
export function applyReview(
  file: ProgressFile,
  command: ReviewCommand,
  now: number,
  newId: string,
  source?: SourceQuestion
): { file: ProgressFile; outcome: ReviewOutcome } {
  const payload = payloadOf(command);
  const prior = file.receipts.find((r) => r.id === command.id);
  if (prior) {
    if (prior.payload !== payload) {
      throw new ReviewError("conflict");
    }
    return { file, outcome: structuredClone(prior.outcome) };
  }
  const next = structuredClone(file);
  let outcome: ReviewOutcome;
  switch (command.kind) {
    case "enroll":
      outcome = enrollItem(next, command, now, newId, source);
      break;
    case "answer":
      outcome = completeAttempt(next, command, now);
      break;
    case "start":
    case "suspend":
      outcome = changeItem(next, command, now, newId);
      break;
    default:
      throw new ReviewError("invalid");
  }
  next.receipts.push({
    id: command.id,
    outcome: structuredClone(outcome),
    payload,
  });
  return { file: decodeProgress(next), outcome };
}
