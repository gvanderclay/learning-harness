import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { CourseEvidenceWire } from "../packages/contract/src/index.ts";
import {
  answer,
  candidateFingerprint,
  candidateOf,
  type QuestionEntry,
  type QuestionId,
} from "../packages/questions/src/index.ts";
import type { SessionFile } from "../packages/record/src/file.ts";
import {
  COURSE_EVIDENCE_TOOL,
  type CourseAnswerEvidence,
  learningSessionIdFor,
  openStore,
  RecordAccessError,
  type RecordView,
  type TranscriptEntry,
  type TurnId,
} from "../packages/record/src/index.ts";
import type { LessonPacket } from "../packages/record/src/lesson.ts";
import {
  countTrialQuestions,
  measureCourseAttempt,
  measureTrial,
  measureTrialDuration,
  parseTrialArguments,
  renderTrialReport,
  runTrialCommand,
} from "./course-trial-measurements.ts";

const course = "trial-1234abcd";
const lesson = "c1-l1";
const LEASE_HELD = /Another backend holds/u;
const RECOVERY_REQUIRED =
  /Course removal needs reconciliation\. Restart the backend/u;
const material = "A tide has two bulges. ".repeat(20);
const packet: LessonPacket = {
  buildsOn: [],
  course,
  goal: "Explain the tide.",
  goodPerformance: null,
  lab: "",
  lesson,
  material: [{ hash: "synthetic", label: "Reference", text: material }],
  milestone: { name: "Tides", sentences: [] },
  number: "1.1",
  otherLessons: [],
  outcomes: ["Explain where the two bulges are."],
  title: "Tides",
};

const source = { assistantId: "a1", ordinal: 0 } as const;
const authored = fauxToolCall(
  "probe",
  {
    correctAnswer: "opposite",
    explanation: "One bulge faces the Moon, one is opposite.",
    options: [
      { label: "The same side", value: "same" },
      { label: "Opposite sides", value: "opposite" },
    ],
    question: "Where are the two bulges?",
  },
  { id: "call-1" }
);
const built = candidateOf("probe", authored.arguments, source, 2000);
assert.ok("candidate" in built);
const question = built.candidate.entry;

function answerState(entry: QuestionEntry, at: number) {
  return {
    answer: {
      answeredAt: at,
      answers: [{ index: 0, label: "Opposite sides" }],
      correct: true,
      dontKnow: false,
      kind: "probe" as const,
      values: ["opposite"],
    },
    entry,
    kind: "answered" as const,
  };
}

function viewOf(
  input: Partial<RecordView> & {
    entries?: readonly TranscriptEntry[];
    questions?: RecordView["questions"];
  } = {}
): RecordView {
  return {
    contextLayout: "legacy",
    currentPlan: null,
    entries: [],
    id: "learning_00000000000000000000000000000000",
    kind: "learning",
    mechanics: "choice",
    phaseEvents: [],
    plans: [],
    probePolicy: "historical",
    questions: [],
    queuedSteers: [],
    revision: 1,
    teacherHandoff: { kind: "none" },
    turn: { kind: "none" },
    ...input,
  } as RecordView;
}

function fakeQuestion(
  id: string,
  kind: "ask" | "own-words" | "prediction" | "quiz",
  askedAt: number,
  assistantId = "a1"
): QuestionEntry {
  const base = {
    askedAt,
    id: id as QuestionId,
    source: { assistantId, ordinal: 0 },
  };
  if (kind === "ask") {
    return {
      ...base,
      face: {
        kind: "ask",
        multiSelect: false,
        options: [{ label: "Continue", value: "continue" }],
        text: "Continue?",
      },
      key: { kind: "ask" },
    };
  }
  if (kind === "own-words") {
    return {
      ...base,
      face: { kind: "recall", text: "Explain it." },
      key: { committedAnswer: "It is opposite.", kind: "recall" },
    };
  }
  return {
    ...base,
    face: {
      kind: "probe",
      multiSelect: false,
      options: [
        { label: "One", value: "one" },
        { label: "Two", value: "two" },
      ],
      text: kind === "prediction" ? "Predict it." : "Which one?",
      ...(kind === "prediction" ? { type: "predict" as const } : {}),
    },
    key: {
      correctValues: ["two"],
      explanation: "Two.",
      kind: "probe",
    },
  };
}

function rowOf(input: {
  readonly answerRef: string;
  readonly correct?: boolean;
  readonly face: "choice" | "own-words" | "prediction";
  readonly outcome?: number | null;
  readonly phase?: "probe" | "teach";
  readonly questionId: string;
  readonly reason?: CourseAnswerEvidence["source"];
  readonly judgment?: CourseAnswerEvidence["judgment"];
}): CourseAnswerEvidence {
  const entry =
    input.face === "prediction"
      ? fakeQuestion(input.questionId, "prediction", 10)
      : fakeQuestion(
          input.questionId,
          input.face === "own-words" ? "own-words" : "quiz",
          10
        );
  const learnerAnswer =
    input.face === "own-words"
      ? {
          answeredAt: 20,
          dontKnow: false,
          kind: "recall" as const,
          text: "It is opposite.",
        }
      : {
          answeredAt: 20,
          answers: [{ index: 1, label: "Two" }],
          correct: input.correct ?? true,
          dontKnow: false,
          kind: "probe" as const,
          values: ["two"],
        };
  return {
    answer: learnerAnswer,
    answerRef: input.answerRef,
    ...(input.judgment ? { judgment: input.judgment } : {}),
    outcome: input.outcome === undefined ? 1 : input.outcome,
    phase: input.phase ?? "probe",
    question: entry,
    source: input.reason ?? "sourced",
  } as CourseAnswerEvidence;
}

function evidenceOf(
  window: CourseEvidenceWire["outcomes"][number]["window"],
  session: string
): CourseEvidenceWire {
  return {
    kind: "formative",
    outcomes: [
      {
        excluded: [],
        outcome: 1,
        reason: "shown",
        score: 1,
        status: "shown",
        text: "Explain where the two bulges are.",
        window: window.map((item) => ({ ...item, session })),
      },
    ],
    passMark: 0.9,
    revision: 1,
    session,
    status: "observed",
    unattributed: [],
  };
}

test("question counts use distinct occurrences and keep asked, answered, eligible and window separate", () => {
  const quiz = fakeQuestion("q1", "quiz", 10);
  const own = fakeQuestion("q2", "own-words", 11, "a2");
  const prediction = fakeQuestion("q3", "prediction", 12, "a3");
  const clarification = fakeQuestion("q4", "ask", 13, "a4");
  const pending = fakeQuestion("q5", "quiz", 14, "a5");
  const rejected = fakeQuestion("q6", "quiz", 15, "a6");
  const questions: RecordView["questions"] = [
    answerState(quiz, 20),
    answerState(own, 21),
    answerState(prediction, 22),
    answerState(clarification, 23),
    { entry: pending, kind: "pending" },
    { entry: rejected, kind: "rejected", reason: "refused" },
    // The same card reposed/open twice is one occurrence.
    answerState(quiz, 20),
  ];
  const entries = [
    {
      id: "lesson-material",
      kind: "user",
      message: { content: JSON.stringify(packet), role: "user", timestamp: 1 },
      origin: "lesson-material",
    },
    {
      id: "a1",
      kind: "assistant",
      message: fauxAssistantMessage([], { timestamp: 10 }),
      questions: [quiz],
      turn: "turn:1" as TurnId,
    },
    {
      id: "a2",
      kind: "assistant",
      message: fauxAssistantMessage([], { timestamp: 11 }),
      questions: [own],
      turn: "turn:1" as TurnId,
    },
    {
      id: "a3",
      kind: "assistant",
      message: fauxAssistantMessage([], { timestamp: 12 }),
      questions: [prediction],
      turn: "turn:1" as TurnId,
    },
    {
      id: "a4",
      kind: "assistant",
      message: fauxAssistantMessage([], { timestamp: 13 }),
      questions: [clarification],
      turn: "turn:1" as TurnId,
    },
    {
      id: "a5",
      kind: "assistant",
      message: fauxAssistantMessage([], { timestamp: 14 }),
      questions: [pending],
      turn: "turn:1" as TurnId,
    },
    {
      id: "a6",
      kind: "assistant",
      message: fauxAssistantMessage([], { timestamp: 15 }),
      questions: [rejected],
      turn: "turn:1" as TurnId,
    },
    {
      conclusionId: "c1",
      content: "handoff",
      id: "h1",
      kind: "probe-handoff",
      timestamp: 30,
    },
  ] as TranscriptEntry[];
  const eligibleJudgment = {
    assistance: "unaided" as const,
    outcome: 1,
    rationale: "Synthetic eligible answer.",
    seal: "c".repeat(64),
    standard: "at-standard" as const,
    verdict: "use-choice-result" as const,
    version: 1 as const,
  };
  const rows = [
    rowOf({
      answerRef: "answer:1",
      face: "choice",
      judgment: { ...eligibleJudgment, answerRef: "answer:1", question: "q1" },
      questionId: "q1",
    }),
    rowOf({
      answerRef: "answer:2",
      correct: false,
      face: "choice",
      judgment: { ...eligibleJudgment, answerRef: "answer:2", question: "q2" },
      questionId: "q2",
    }),
    rowOf({
      answerRef: "answer:3",
      face: "choice",
      judgment: {
        answerRef: "answer:3",
        assistance: "hinted",
        outcome: 1,
        question: "q3",
        rationale: "Hinted.",
        seal: "a".repeat(64),
        standard: "at-standard",
        verdict: "use-choice-result",
        version: 1,
      },
      questionId: "q3",
      reason: "sourced",
    }),
    rowOf({
      answerRef: "answer:4",
      face: "choice",
      judgment: {
        answerRef: "answer:4",
        assistance: "uncertain",
        outcome: 1,
        question: "q4",
        rationale: "Missing judgment.",
        seal: "b".repeat(64),
        standard: "at-standard",
        verdict: "use-choice-result",
        version: 1,
      },
      outcome: null,
      questionId: "q4",
    }),
    rowOf({ answerRef: "answer:5", face: "prediction", questionId: "q5" }),
    rowOf({ answerRef: "answer:6", face: "choice", questionId: "q6" }),
  ];
  const session = "learning_00000000000000000000000000000000";
  const evidence = evidenceOf(
    [
      {
        answeredAt: 20,
        answerRef: "answer:1",
        correct: true,
        format: "choice",
        phase: "probe",
        question: "q1",
        questionId: "q1",
        response: ["Two"],
      },
      {
        answeredAt: 21,
        answerRef: "answer:2",
        correct: false,
        format: "choice",
        phase: "probe",
        question: "q2",
        questionId: "q2",
        response: ["One"],
      },
    ],
    session
  );
  const counts = countTrialQuestions(
    viewOf({ entries, questions }),
    evidence,
    rows
  );
  assert.equal(counts.graded.asked, 3);
  assert.equal(counts.graded.answered, 2);
  assert.equal(counts.graded.pending, 1);
  assert.equal(counts.graded.choice, 2);
  assert.equal(counts.graded.ownWords, 1);
  assert.equal(counts.predictions.asked, 1);
  assert.equal(counts.predictions.answered, 1);
  assert.equal(counts.clarifications.asked, 1);
  assert.equal(counts.clarifications.answered, 1);
  assert.equal(counts.rejected, 1);
  assert.equal(counts.eligible.total, 2);
  assert.equal(counts.eligible.choice, 2);
  assert.equal(counts.eligible.correct, 1);
  assert.equal(counts.eligible.incorrect, 1);
  assert.equal(counts.eligible.byPhase.probe, 2);
  assert.equal(counts.inWindow.thisAttempt, 2);
  assert.equal(counts.inWindow.allAttempts, 2);
  assert.equal(counts.excluded.byReason.hinted, 1);
  assert.equal(counts.excluded.byReason["not-an-outcome-check"], 1);
  assert.equal(counts.excluded.unresolved, 1);
  assert.equal(counts.excluded.unattributed, 1);
  assert.equal(counts.missingAnswers, 0);
});

test("duration separates elapsed, nearby saved-event gaps, saved model response and unobserved gaps", () => {
  const entries = [
    {
      id: "lesson-material",
      kind: "user",
      message: { content: "packet", role: "user", timestamp: 1000 },
      origin: "lesson-material",
    },
    {
      id: "a1",
      kind: "assistant",
      message: {
        ...fauxAssistantMessage([], { timestamp: 1000 }),
        durationMs: 30_000,
      },
      questions: [],
      turn: "turn:1" as TurnId,
    },
    {
      id: "tool-1",
      kind: "tool",
      message: {
        content: [{ text: "ok", type: "text" }],
        isError: false,
        role: "toolResult",
        timestamp: 32_000,
        toolCallId: "call-1",
        toolName: "probe",
      },
      source: { assistantId: "a1", ordinal: 0 },
      turn: "turn:1" as TurnId,
    },
    {
      id: "a2",
      kind: "assistant",
      message: {
        ...fauxAssistantMessage([], { timestamp: 2_000_000 }),
        durationMs: 20_000,
      },
      questions: [],
      turn: "turn:2" as TurnId,
    },
  ] as TranscriptEntry[];
  const duration = measureTrialDuration(
    viewOf({
      courseAttempt: {
        chainStart: 1,
        number: 1,
        ordinal: 1,
        seal: {
          expectedRevision: 2,
          result: { finishedAt: 2_100_000 } as never,
          version: 1,
        },
      },
      entries,
    }),
    undefined,
    5 * 60_000
  );
  assert.equal(duration.elapsedMs, 2_099_000);
  assert.equal(duration.tutorResponseMs, 50_000);
  assert.equal(duration.nearbyEventMs, 81_000);
  assert.equal(duration.unobservedMs, 1_968_000);
  assert.deepEqual(duration.unobservedGapsMs, [1_968_000]);
  assert.equal(duration.complete, true);
});

test("missing timestamps leave duration unknown instead of inventing minutes", () => {
  const entries = [
    {
      id: "lesson-material",
      kind: "user",
      message: { content: "packet", role: "user", timestamp: 0 },
      origin: "lesson-material",
    },
    {
      id: "a1",
      kind: "assistant",
      message: fauxAssistantMessage([], { timestamp: 0 }),
      questions: [],
      turn: "turn:1" as TurnId,
    },
  ] as TranscriptEntry[];
  const duration = measureTrialDuration(viewOf({ entries }), 35, 5 * 60_000);
  assert.equal(duration.elapsedMs, undefined);
  assert.equal(duration.nearbyEventMs, undefined);
  assert.equal(duration.unobservedMs, undefined);
  assert.equal(duration.complete, false);
  assert.ok(duration.missingTimestamps >= 2);
  assert.equal(duration.ownerMinutes, 35);
});

test("an interrupted attempt is reported as interrupted, not finished", () => {
  const entry = {
    id: "lesson-material",
    kind: "user",
    message: { content: JSON.stringify(packet), role: "user", timestamp: 1 },
    origin: "lesson-material",
  } as TranscriptEntry;
  const view = viewOf({
    courseAttempt: { chainStart: 1, number: 1, ordinal: 1 },
    entries: [entry],
    lesson: packet,
    turn: { id: "turn:1" as TurnId, kind: "interrupted" },
  });
  const measured = measureCourseAttempt({
    ref: { course, lesson, session: view.id },
    view,
  });
  assert.equal(measured.status, "interrupted");
  assert.equal(measured.sealed, false);
  assert.equal(measured.outcomes, 1);
});

test("duplicate supplies are read once and unread attempts are reported", async () => {
  const entry = {
    id: "lesson-material",
    kind: "user",
    message: { content: JSON.stringify(packet), role: "user", timestamp: 1 },
    origin: "lesson-material",
  } as TranscriptEntry;
  const view = viewOf({
    courseAttempt: { chainStart: 1, number: 1, ordinal: 1 },
    entries: [entry],
    lesson: packet,
    turn: { kind: "none" },
  });
  const ref = { course, lesson, session: view.id };
  let reads = 0;
  const report = await measureTrial({
    attempts: [ref, ref],
    read: () => {
      reads += 1;
      return Promise.resolve(view);
    },
  });
  assert.equal(reads, 1);
  assert.equal(report.duplicates, 1);
  assert.equal(report.attempts.length, 1);
  const missing = await measureTrial({
    attempts: [
      { course, lesson, session: "learning_11111111111111111111111111111111" },
    ],
    read: async () => undefined,
  });
  assert.equal(missing.attempts.length, 0);
  assert.equal(missing.unread.length, 1);
  let refusedReads = 0;
  const refused = await measureTrial({
    attempts: [ref],
    checkChain: () =>
      Promise.reject(
        new RecordAccessError(
          "stale-attempt",
          "A course removal is pending. Restart the backend before reading."
        )
      ),
    read: () => {
      refusedReads += 1;
      return Promise.resolve(view);
    },
  });
  assert.equal(refusedReads, 0);
  assert.equal(refused.attempts.length, 0);
  assert.ok((refused.unread[0]?.reason ?? "").includes("Restart the backend"));
});

function syntheticFile(): { file: SessionFile; id: string } {
  const createId = `course:${course}:lesson:${lesson}:attempt:1`;
  const id = learningSessionIdFor(createId);
  return {
    file: {
      commands: [],
      createdAt: 1000,
      createId,
      entries: [
        {
          id: "lesson-material",
          kind: "user",
          message: {
            content: JSON.stringify(packet),
            role: "user",
            timestamp: 1000,
          },
          origin: "lesson-material",
        },
        {
          id: "a1",
          kind: "assistant",
          message: fauxAssistantMessage([authored], {
            stopReason: "toolUse",
            timestamp: 2000,
          }),
          questions: [question],
          turn: "turn:1" as TurnId,
        },
      ],
      id,
      kind: "learning",
      mechanics: "choice",
      revision: 2,
      turn: { id: "turn:1" as TurnId, kind: "settled", outcome: "complete" },
      updatedAt: 2000,
      version: 2,
    },
    id,
  };
}

function toolEntry(
  id: string,
  call: ReturnType<typeof fauxToolCall>,
  assistantId: string,
  details: unknown,
  timestamp = 20
): TranscriptEntry {
  return {
    id,
    kind: "tool",
    message: {
      content: [{ text: "ok", type: "text" }],
      details: details as NonNullable<ToolResultMessage["details"]>,
      isError: false,
      role: "toolResult",
      timestamp,
      toolCallId: call.id,
      toolName: call.name,
    },
    source: { assistantId, ordinal: 0 },
    turn: "turn:1" as TurnId,
  };
}

function assistantEntry(
  id: string,
  calls: ReturnType<typeof fauxToolCall>[],
  questions: QuestionEntry[],
  timestamp: number
): TranscriptEntry {
  return {
    id,
    kind: "assistant",
    message: fauxAssistantMessage(calls, { stopReason: "toolUse", timestamp }),
    questions,
    turn: "turn:1" as TurnId,
  };
}

function gradedFile(): { file: SessionFile; id: string } {
  const createId = `course:${course}:lesson:${lesson}:attempt:1`;
  const id = learningSessionIdFor(createId);
  const briefId = "brief-1";
  const receiptId = "receipt-1";
  const briefCall = fauxToolCall("probe_prepare", {}, { id: "call-brief" });
  const checkCall = fauxToolCall(
    "probe_question_check",
    {},
    { id: "call-check" }
  );
  const probeSource = { assistantId: "a3", ordinal: 0 } as const;
  const probeArgs = { ...authored.arguments, supportReceipt: receiptId };
  const probeCall = fauxToolCall("probe", probeArgs, { id: "call-probe" });
  const builtProbe = candidateOf("probe", probeArgs, probeSource, 10);
  assert.ok("candidate" in builtProbe);
  const probeQuestion = builtProbe.candidate.entry;
  const response = answer(
    probeQuestion,
    { kind: "submit", values: ["opposite"] },
    20
  );
  const gradeArgs = {
    answerRef: "answer:1",
    assistance: "unaided",
    rationale: "Synthetic eligible answer.",
    standard: "at-standard",
    verdict: "use-choice-result",
  };
  const gradeCall = fauxToolCall(COURSE_EVIDENCE_TOOL, gradeArgs, {
    id: "call-grade",
  });
  const entries: TranscriptEntry[] = [
    {
      id: "lesson-material",
      kind: "user",
      message: {
        content: JSON.stringify(packet),
        role: "user",
        timestamp: 0,
      },
      origin: "lesson-material",
    },
    assistantEntry("a1", [briefCall], [], 10),
    toolEntry("brief-result", briefCall, "a1", {
      kind: "probe-preparation",
      ok: true,
      preparation: {
        acceptedAt: 20,
        anchors: ["lesson-material"],
        coverage: {
          gaps: [],
          notes: [],
          supported: [packet.outcomes[0] ?? ""],
        },
        criteria: [
          {
            ability: packet.outcomes[0] ?? "",
            evidence: [
              {
                handle: "m1",
                id: "synthetic",
                kind: "lesson",
                quote: "A tide has two bulges.",
                snapshotHash: "synthetic",
                target: "Reference",
              },
            ],
            expectation: "Names the two bulges.",
            id: "o1",
            mode: "sourced",
          },
        ],
        goal: packet.goal,
        id: briefId,
        protocol: 1,
        targetRevision: 1,
      },
    }),
    assistantEntry("a2", [checkCall], [], 10),
    toolEntry("check-result", checkCall, "a2", {
      kind: "probe-question-check",
      ok: true,
      receipt: {
        briefId,
        criterionId: "o1",
        fingerprint: candidateFingerprint(builtProbe.candidate),
        id: receiptId,
        issuedAt: 20,
        mode: "sourced",
        protocol: 1,
        targetRevision: 1,
        verdict: { reason: "Supported", support: [1], verdict: "accept" },
      },
    }),
    assistantEntry("a3", [probeCall], [probeQuestion], 10),
    toolEntry(
      "answer:1",
      probeCall,
      "a3",
      {
        answer: response,
        kind: "learner-answer",
        question: probeQuestion.id,
      },
      20
    ),
    assistantEntry("a4", [gradeCall], [], 20),
    toolEntry("grade-result", gradeCall, "a4", {
      ...gradeArgs,
      outcome: 1,
      question: probeQuestion.id,
      seal: createHash("sha256")
        .update(JSON.stringify([probeQuestion, response]))
        .digest("hex"),
      version: 1,
    }),
  ];
  return {
    file: {
      commands: [],
      courseEvidencePolicy: { version: 1 },
      createdAt: 0,
      createId,
      entries,
      id,
      kind: "learning",
      mechanics: "choice",
      probeConclusionPolicy: { kind: "answer-evidence", version: 1 },
      probePolicy: { kind: "source-grounded", version: 1 },
      revision: entries.length,
      turn: { id: "turn:1" as TurnId, kind: "settled", outcome: "complete" },
      updatedAt: 20,
      version: 2,
    },
    id,
  };
}

async function hashes(root: string): Promise<Record<string, string>> {
  const files = await readdir(root, { recursive: true });
  const entries = await Promise.all(
    files.sort().map(async (file) => {
      const contents = await readFile(join(root, file)).catch(() => undefined);
      return contents
        ? ([file, createHash("sha256").update(contents).digest("hex")] as const)
        : undefined;
    })
  );
  return Object.fromEntries(
    entries.filter(
      (entry): entry is readonly [string, string] => entry !== undefined
    )
  );
}

test("the supported read path reads a saved attempt without changing bytes and refuses a second lease", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "course-trial-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const learning = join(root, "learning");
  const directory = join(learning, "courses", course, "lessons");
  await mkdir(directory, { recursive: true });
  const { file, id } = syntheticFile();
  await writeFile(join(directory, `${id}.json`), JSON.stringify(file));
  const before = await hashes(learning);
  const store = await openStore(learning, learning);
  t.after(() => store.close());
  const view = await store.readCourseAttempt(course, lesson, id as never);
  assert.ok(view);
  assert.equal(view.id, id);
  assert.equal(view.questions[0]?.kind, "pending");
  const afterRead = await hashes(learning);
  assert.deepEqual(afterRead, before);
  await assert.rejects(openStore(learning, learning), LEASE_HELD);
  await store.close();
  const afterClose = await hashes(learning);
  assert.deepEqual(afterClose, before);
});

test("a saved scored attempt reports one eligible answer without treating the window as a total", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "course-trial-graded-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const learning = join(root, "learning");
  const directory = join(learning, "courses", course, "lessons");
  await mkdir(directory, { recursive: true });
  const { file, id } = gradedFile();
  await writeFile(join(directory, `${id}.json`), JSON.stringify(file));
  const store = await openStore(learning, learning);
  t.after(() => store.close());
  const view = await store.readCourseAttempt(course, lesson, id as never);
  assert.ok(view);
  const measured = measureCourseAttempt({
    ref: { course, lesson, session: id },
    view,
  });
  assert.equal(measured.questions.graded.asked, 1);
  assert.equal(measured.questions.graded.answered, 1);
  assert.equal(measured.questions.graded.choice, 1);
  assert.equal(measured.questions.eligible.total, 1);
  assert.equal(measured.questions.eligible.correct, 1);
  assert.equal(measured.questions.inWindow.thisAttempt, 1);
  assert.equal(measured.outcomesShown, 0);
  assert.equal(measured.status, "open");
  assert.equal(measured.sealed, false);
  assert.deepEqual(measured.problems, []);
  const text = renderTrialReport({
    attempts: [measured],
    duplicates: 0,
    problems: [],
    unread: [],
  });
  assert.ok(text.includes("nearby saved-event intervals"));
  assert.ok(text.includes("not a total eligible count"));
  assert.ok(text.includes("not learner attention"));
});

test("the CLI report reads an explicit attempt and keeps its output free of raw question text", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "course-trial-cli-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const learning = join(root, "learning");
  const directory = join(learning, "courses", course, "lessons");
  await mkdir(directory, { recursive: true });
  const { file, id } = syntheticFile();
  await writeFile(join(directory, `${id}.json`), JSON.stringify(file));
  const options = parseTrialArguments([
    "--learning",
    learning,
    "--attempt",
    `${course}/${lesson}/${id}`,
    "--owner-minutes",
    "1=12",
  ]);
  const result = await runTrialCommand(options);
  assert.equal(result.report.attempts.length, 1);
  assert.equal(result.exitCode, 0);
  assert.ok(result.text.includes("Course trial measurements"));
  assert.ok(result.text.includes("owner-stated 12m"));
  assert.ok(!result.text.includes("Where are the two bulges?"));
  assert.ok(!result.text.includes("One bulge faces the Moon"));
  assert.ok(!result.text.includes(learning));
});

test("the report CLI refuses a committed reset intent without running recovery or publishing a report", async (t) => {
  const learning = await mkdtemp(join(tmpdir(), "course-trial-removal-"));
  t.after(() => rm(learning, { force: true, recursive: true }));
  const owner = join(learning, "courses", course);
  const sibling = join(learning, "courses", "sibling-11aa22bb");
  const archive = join(learning, "archive");
  await Promise.all([
    mkdir(join(owner, "lessons"), { recursive: true }),
    mkdir(sibling, { recursive: true }),
    mkdir(archive, { recursive: true }),
  ]);
  const { file, id } = syntheticFile();
  await Promise.all([
    writeFile(join(owner, "lessons", `${id}.json`), JSON.stringify(file)),
    writeFile(join(owner, "course.json"), '{"synthetic":"target"}'),
    writeFile(join(sibling, "course.json"), '{"synthetic":"sibling"}'),
    writeFile(join(archive, "source.txt"), "Shared synthetic source."),
  ]);
  const store = await openStore(learning, learning, (step) => {
    if (step === "intent") {
      throw new Error("Stop after the actual Reset intent is durable.");
    }
  });
  try {
    const incarnation = await store.courseIncarnation(course);
    assert.ok(incarnation);
    await store.setCourseClaim({
      assertCurrent: () => Promise.resolve(),
      build: "a".repeat(64),
      claimed: true,
      course,
      incarnation,
      lesson: "c1-l2",
    });
    const plan = await store.prepareCourseRemoval(course, "reset");
    await assert.rejects(store.removeCourse(plan), { code: "course-recovery" });
  } finally {
    await store.close();
  }

  const before = await hashes(learning);
  assert.ok(before[".course-removal.json"]);
  assert.ok(before[`courses/${course}/progress.json`]);
  const command = fileURLToPath(
    new URL("./course-trial-measurements.ts", import.meta.url)
  );
  await assert.rejects(
    promisify(execFile)(process.execPath, [
      command,
      "--learning",
      learning,
      "--attempt",
      `${course}/${lesson}/${id}`,
      "--json",
    ]),
    {
      code: 1,
      stderr: RECOVERY_REQUIRED,
      stdout: "",
    }
  );
  assert.deepEqual(
    await hashes(learning),
    before,
    "The report CLI must not reconcile the store"
  );
  const next = await openStore(learning, learning);
  try {
    assert.equal(
      next.courseRemovalPending,
      true,
      "The journal remains for backend recovery"
    );
  } finally {
    await next.close();
  }
});
