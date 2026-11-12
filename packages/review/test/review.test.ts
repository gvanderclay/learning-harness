import assert from "node:assert/strict";
import { it } from "node:test";
import type { QuestionEntry, QuestionId } from "@learning-harness/questions";
import {
  applyReview,
  decodeProgress,
  emptyProgress,
  ReviewError,
  reviewInbox,
  schedule,
} from "../src/index.ts";

const privatePending = /PRIVATE|correctValues|explanation|"values"/u;
const source = {
  answer: {
    answeredAt: 20,
    answers: [],
    correct: false,
    dontKnow: false,
    kind: "probe",
    values: ["a"],
  } as const,
  entry: {
    askedAt: 10,
    face: {
      kind: "probe",
      multiSelect: false,
      options: [
        { label: "A", value: "a" },
        { label: "B", value: "b" },
      ],
      text: "Which?",
    },
    id: "q" as QuestionId,
    key: { correctValues: ["b"], explanation: "PRIVATE", kind: "probe" },
    source: { assistantId: "a", ordinal: 0 },
  } as QuestionEntry,
  kind: "answered" as const,
};
const enroll = {
  id: "e",
  kind: "enroll",
  questionId: "q",
  sessionId: "s",
} as const;
const run = (state = emptyProgress(), command = enroll, now = 100) =>
  applyReview(state, command, now, "new", source);
it("enrolls once by namespaced origin with a stable next-day deadline", () => {
  const first = run();
  assert.equal(first.file.items[0]?.dueAt, 86_400_100);
  const again = applyReview(
    first.file,
    { ...enroll, id: "e2" },
    999,
    "unused",
    source
  );
  assert.deepEqual(again.file.items, first.file.items);
  const other = applyReview(
    first.file,
    { ...enroll, id: "e3", sessionId: "other" },
    100,
    "other",
    source
  );
  assert.equal(other.file.items.length, 2);
});
it("private pending card has fresh identity, no key, explanation or old selections; exact receipts replay and altered payload conflicts", () => {
  const initial = run().file;
  const start = {
    id: "start",
    itemId: "new",
    kind: "start",
    version: 0,
  } as const;
  const pending = applyReview(initial, start, 86_400_100, "attempt").outcome;
  assert.equal(pending.kind, "pending");
  assert.doesNotMatch(JSON.stringify(pending), privatePending);
  const started = applyReview(initial, start, 86_400_100, "attempt");
  assert.deepEqual(
    applyReview(started.file, start, 999_999_999, "ignored").outcome,
    pending
  );
  assert.throws(
    () => applyReview(started.file, { ...start, itemId: "different" }, 1, "x"),
    ReviewError
  );
  const submit = {
    answer: { kind: "submit", values: ["b"] },
    attemptId: "attempt",
    id: "submit",
    kind: "answer",
    version: 1,
  } as const;
  const result = applyReview(started.file, submit, 86_400_200, "x");
  assert.equal(result.outcome.kind, "result");
  assert.equal(result.file.items[0]?.reviewCount, 1);
  assert.equal(result.file.items[0]?.intervalDays, 3);
  assert.deepEqual(
    applyReview(result.file, submit, 90_000_000, "x").outcome,
    result.outcome
  );
  assert.throws(
    () =>
      applyReview(result.file, { ...submit, id: "another" }, 90_000_000, "x"),
    ReviewError
  );
  assert.throws(
    () =>
      applyReview(
        result.file,
        { ...start, id: "early", version: 2 },
        90_000_000,
        "x"
      ),
    ReviewError
  );
});
it("rejects ineligible originals and early starts", () => {
  for (const candidate of [
    { ...source, kind: "pending" },
    { ...source, kind: "rejected" },
    { ...source, answer: { kind: "skipped" } },
    {
      ...source,
      entry: {
        ...source.entry,
        face: { ...source.entry.face, type: "predict" },
      },
    },
    { ...source, entry: { ...source.entry, face: { kind: "recall" } } },
    { ...source, entry: { ...source.entry, face: { kind: "ask" } } },
  ]) {
    assert.throws(
      () =>
        applyReview(
          emptyProgress(),
          enroll,
          100,
          "x",
          candidate as typeof source
        ),
      ReviewError
    );
  }
  assert.throws(
    () =>
      applyReview(
        run().file,
        { id: "early", itemId: "new", kind: "start", version: 0 },
        86_400_099,
        "x"
      ),
    ReviewError
  );
});
it("ports Again and Good vectors, caps interval, ignores confidence for scheduling", () => {
  const state = {
    ease: 2.5,
    intervalDays: 1,
    lapses: 0,
    reviewCount: 0,
    streak: 0,
  };
  const good = schedule(state, true, 100);
  assert.equal(good.intervalDays, 3);
  assert.equal(good.dueAt, 259_200_100);
  const next = schedule(good, true, 200);
  assert.equal(next.intervalDays, 7.5);
  assert.equal(
    schedule({ ...state, intervalDays: 2.625, reviewCount: 1 }, true, 0)
      .intervalDays,
    6.562
  );
  const again = schedule(next, false, 300);
  assert.equal(again.intervalDays, 0.007);
  assert.equal(again.dueAt, 605_100);
  assert.equal(again.ease, 2.3);
  assert.equal(again.lapses, 1);
  assert.equal(
    schedule({ ...next, intervalDays: 300 }, true, 0).intervalDays,
    365
  );
});
it("skip closes attempt without changing due/interval; suspension retains audit and invalidates pending", () => {
  const started = applyReview(
    run().file,
    { id: "start", itemId: "new", kind: "start", version: 0 },
    86_400_100,
    "attempt"
  );
  const skipped = applyReview(
    started.file,
    {
      answer: { kind: "skip" },
      attemptId: "attempt",
      id: "skip",
      kind: "answer",
      version: 1,
    },
    86_400_100,
    "x"
  );
  assert.equal(skipped.file.items[0]?.reviewCount, 0);
  assert.equal(skipped.file.items[0]?.dueAt, 86_400_100);
  const suspended = applyReview(
    skipped.file,
    {
      id: "suspend",
      itemId: "new",
      kind: "suspend",
      reason: "Bad key",
      version: 2,
    },
    86_400_101,
    "x"
  );
  assert.equal(suspended.file.items[0]?.suspension?.reason, "Bad key");
  assert.equal(suspended.file.attempts.length, 1);
});

it("correct enrollment is due in three days; stable due ordering breaks ties by ID", () => {
  const correctSource = {
    ...source,
    answer: { ...source.answer, correct: true },
  };
  const first = applyReview(emptyProgress(), enroll, 100, "z", correctSource);
  const second = applyReview(
    first.file,
    { ...enroll, id: "other", sessionId: "other" },
    100,
    "a",
    correctSource
  );
  assert.deepEqual(
    reviewInbox(second.file).items.map((item) => item.id),
    ["a", "z"]
  );
  assert.equal(first.file.items[0]?.dueAt, 259_200_100);
});
it("backend set grading maps correct/incorrect/don't-know to Good/Again, with confidence separate and source untouched", () => {
  const original = structuredClone(source);
  for (const input of [
    { confidence: 0, kind: "submit", values: ["b"] },
    { confidence: 100, kind: "submit", values: ["a"] },
    { dontKnow: true, kind: "submit" },
    { kind: "skip" },
  ] as const) {
    const started = applyReview(
      run().file,
      { id: "start", itemId: "new", kind: "start", version: 0 },
      86_400_100,
      "attempt"
    );
    const result = applyReview(
      started.file,
      {
        answer: input,
        attemptId: "attempt",
        id: "answer",
        kind: "answer",
        version: 1,
      },
      86_400_101,
      "x"
    );
    const [item] = result.file.items;
    assert.ok(item);
    assert.equal(item.reviewCount, input.kind === "skip" ? 0 : 1);
    let expectedInterval = 0.007;
    if (input.kind === "skip") {
      expectedInterval = 1;
    } else if ("values" in input && input.values[0] === "b") {
      expectedInterval = 3;
    }
    assert.equal(item.intervalDays, expectedInterval);
    assert.deepEqual(source, original);
  }
  const multiSource = {
    ...source,
    entry: {
      ...source.entry,
      face: {
        ...source.entry.face,
        kind: "probe" as const,
        multiSelect: true,
        options: [
          { label: "A", value: "a" },
          { label: "B", value: "b" },
          { label: "C", value: "c" },
        ],
      },
      key: {
        correctValues: ["a", "c"],
        explanation: "PRIVATE",
        kind: "probe" as const,
      },
    },
  };
  const bank = applyReview(emptyProgress(), enroll, 100, "new", multiSource);
  const pending = applyReview(
    bank.file,
    { id: "start", itemId: "new", kind: "start", version: 0 },
    86_400_100,
    "attempt"
  );
  const graded = applyReview(
    pending.file,
    {
      answer: { kind: "submit", values: ["c", "a"] },
      attemptId: "attempt",
      id: "answer",
      kind: "answer",
      version: 1,
    },
    86_400_101,
    "x"
  );
  assert.equal(graded.file.items[0]?.intervalDays, 3);
});
it("corrupt pending/receipt data is refused instead of exposing a private payload", () => {
  const first = run().file;
  const pending = applyReview(
    first,
    { id: "start", itemId: "new", kind: "start", version: 0 },
    86_400_100,
    "attempt"
  ).file;
  const bad = structuredClone(pending);
  const receipt = bad.receipts.at(-1);
  assert.ok(receipt && receipt.outcome.kind === "pending");
  Object.assign(receipt.outcome.attempt.question, {
    explanation: "MUST NOT LEAK",
  });
  assert.throws(() => decodeProgress(bad), ReviewError);
});
