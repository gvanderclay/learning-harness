import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import {
  answer,
  candidateFingerprint,
  candidateOf,
  type QuestionEntry,
} from "@learning-harness/questions";
import {
  COURSE_EVIDENCE_TOOL,
  courseAnswerEvidence,
} from "../src/course-evidence.ts";
import { decodeFile, type SessionFile } from "../src/file.ts";
import { learningSessionIdFor } from "../src/ids.ts";
import type { TranscriptEntry, TurnId } from "../src/index.ts";
import type { LessonPacket } from "../src/lesson.ts";
import { assistant, call, probeArgs, result } from "./support.ts";

const policy = { version: 1 } as const;
const invalidSavedJudgment =
  /saved course evidence does not match its answer and question/u;
const turn = "turn:synthetic" as TurnId;
const outcome = "Distinguish the innermost planet";
const lesson = {
  buildsOn: [],
  course: "planets-12345678",
  goal: "Locate the planets",
  goodPerformance: null,
  lab: "",
  lesson: "c1-l1",
  material: [
    {
      hash: "synthetic",
      label: "Lesson",
      text: "Mercury is innermost. ".repeat(10_000),
    },
  ],
  milestone: { name: "Planets", sentences: [] },
  number: "1",
  otherLessons: [],
  outcomes: [outcome],
  title: "Planet positions",
} satisfies LessonPacket;
const packet = JSON.stringify(lesson);

function batch(
  id: string,
  tool: ToolCall,
  details: ToolResultMessage["details"],
  questions: QuestionEntry[] = [],
  resultId = `result:${id}`
): TranscriptEntry[] {
  return [
    { id, kind: "assistant", message: assistant([tool]), questions, turn },
    {
      id: resultId,
      kind: "tool",
      message: result(tool, { details }),
      source: { assistantId: id, ordinal: 0 },
      turn,
    },
  ];
}

function brief(id: string) {
  return batch(id, call("probe_prepare", {}, id), {
    kind: "probe-preparation",
    ok: true,
    preparation: {
      acceptedAt: 20,
      anchors: ["lesson-material"],
      coverage: { gaps: [], notes: [], supported: [outcome] },
      criteria: [
        {
          ability: outcome,
          evidence: [
            {
              handle: "m1",
              id: "synthetic",
              kind: "lesson",
              quote: "Mercury is innermost.",
              snapshotHash: "synthetic",
              target: "Lesson",
            },
          ],
          expectation: "Names the innermost planet",
          id: "o1",
          mode: "sourced",
        },
      ],
      goal: lesson.goal,
      id,
      protocol: 1,
      targetRevision: 1,
    },
  });
}

function gradedProbe(index: number, briefId: string) {
  const id = `probe-${index}`;
  const receiptId = `receipt-${index}`;
  const authored = call(
    "probe",
    { ...probeArgs, supportReceipt: receiptId },
    id
  );
  const built = candidateOf(
    "probe",
    authored.arguments,
    { assistantId: id, ordinal: 0 },
    10
  );
  assert.ok("candidate" in built);
  const { candidate } = built;
  const question = candidate.entry;
  const response = answer(
    question,
    { kind: "submit", values: ["Mercury"] },
    20
  );
  const answerRef = `answer:${index}`;
  const args = {
    answerRef,
    assistance: "unaided",
    rationale: "Synthetic grade.",
    standard: "at-standard",
    verdict: "use-choice-result",
  };
  return [
    ...batch(`check-${index}`, call("probe_question_check", {}, id), {
      kind: "probe-question-check",
      ok: true,
      receipt: {
        briefId,
        criterionId: "o1",
        fingerprint: candidateFingerprint(candidate),
        id: receiptId,
        issuedAt: 20,
        mode: "sourced",
        protocol: 1,
        targetRevision: 1,
        verdict: { reason: "Supported", support: [1], verdict: "accept" },
      },
    }),
    ...batch(
      id,
      authored,
      {
        answer: { ...response },
        kind: "learner-answer",
        question: question.id,
      },
      [question],
      answerRef
    ),
    ...batch(`grade-${index}`, call(COURSE_EVIDENCE_TOOL, args, id), {
      ...args,
      outcome: 1,
      question: question.id,
      seal: createHash("sha256")
        .update(JSON.stringify([question, response]))
        .digest("hex"),
      version: 1,
    }),
  ];
}

function sample(count: number): SessionFile {
  const createId = `course:${lesson.course}:lesson:${lesson.lesson}:attempt:1`;
  const entries: TranscriptEntry[] = [
    {
      id: "lesson-material",
      kind: "user",
      message: { content: packet, role: "user", timestamp: 0 },
      origin: "lesson-material",
    },
  ];
  for (let index = 0; index < count; index += 1) {
    const briefId = index < count / 2 ? "first" : "second";
    if (index === 0 || index === Math.ceil(count / 2)) {
      entries.push(...brief(briefId));
    }
    entries.push(...gradedProbe(index, briefId));
  }
  return {
    commands: [],
    courseEvidencePolicy: policy,
    createdAt: 0,
    createId,
    entries,
    id: learningSessionIdFor(createId),
    kind: "learning",
    mechanics: "choice",
    probeConclusionPolicy: { kind: "answer-evidence", version: 1 },
    probePolicy: { kind: "source-grounded", version: 1 },
    revision: entries.length,
    turn: { id: turn, kind: "settled", outcome: "complete" },
    updatedAt: 20,
    version: 2,
  };
}

test("a long course attempt shares the immutable packet across decode and evidence projection", (t) => {
  const file = sample(60);
  const { parse } = JSON;
  let packets = 0;
  const spy = t.mock.method(JSON, "parse", (value: string) => {
    if (value === packet) {
      packets += 1;
    }
    return parse(value);
  });
  const start = performance.now();
  const decoded = decodeFile(file);
  const decodes = packets;
  const elapsed = performance.now() - start;
  const rows = courseAnswerEvidence(decoded.entries);
  spy.mock.restore();

  t.diagnostic(
    `60 grades, ${Buffer.byteLength(packet)} packet bytes: ${decodes} packet parses in decode (${Math.round(elapsed)} ms), ${packets - decodes} in projection`
  );
  assert.equal(rows.length, 60);
  assert.ok(
    rows.every(({ judgment, outcome: position }) => judgment && position === 1)
  );
  assert.ok(rows.slice(0, 30).every((row) => row.source === "superseded"));
  assert.ok(rows.slice(30).every((row) => row.source === "sourced"));
  assert.equal(decodes, 1);
  assert.equal(packets - decodes, 1);
});

test("a saved grade cannot anticipate a later answer or duplicate a judgment", () => {
  const file = sample(1);
  const grade = file.entries.at(-2);
  const judgment = file.entries.at(-1);
  const answerIndex = file.entries.findIndex((entry) => entry.id === "probe-0");
  assert.ok(grade?.kind === "assistant" && judgment?.kind === "tool");
  assert.ok(answerIndex > 0);
  const premature = [
    ...file.entries.slice(0, answerIndex),
    grade,
    judgment,
    ...file.entries.slice(answerIndex, -2),
  ];
  const duplicate = [
    ...file.entries,
    { ...grade, id: "duplicate-grade" },
    {
      ...judgment,
      id: "duplicate-result",
      source: { ...judgment.source, assistantId: "duplicate-grade" },
    },
  ];
  for (const entries of [premature, duplicate]) {
    assert.throws(() => decodeFile({ ...file, entries }), invalidSavedJudgment);
  }
});
