import type {
  HistoryItemWire,
  SnapshotWire,
  StreamEvent,
} from "@learning-harness/contract";
import {
  canonicalMermaid,
  phase,
  planPosition,
} from "@learning-harness/phases";
import {
  isQuestionTool,
  type LearnerAnswer,
  type QuestionEntry,
  type Reveal,
  reveal,
} from "@learning-harness/questions";
import type {
  ProbeAssessment,
  QuestionState,
  RecordView,
  TranscriptEntry,
  TurnId,
} from "@learning-harness/record";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { SessionView } from "./index.ts";
import { savedPdf } from "./pdf.ts";
import { practiceItems } from "./practice.ts";
import { savedVisual } from "./visual.ts";

type QuestionItem = Extract<HistoryItemWire, { kind: "question" }>;
type ToolEntry = Extract<TranscriptEntry, { kind: "tool" }>;
type QuestionWire = QuestionItem["question"];
type AnswerWire = NonNullable<QuestionItem["answer"]>;
type RevealWire = NonNullable<QuestionItem["reveal"]>;
type RecoveryWire = SnapshotWire["recovery"];
type AssessmentWire = Extract<
  HistoryItemWire,
  { kind: "handoff" }
>["assessment"];

const interruptedSchema = Type.Object({ kind: Type.Literal("interrupted") });
/** course.ts lab_read success details. */
const labReadSchema = Type.Object({
  material: Type.Object({
    id: Type.String(),
    kind: Type.Literal("lab-spec"),
    spec: Type.String(),
  }),
  ok: Type.Literal(true),
});

/** sources sourceTools success details: exactly what the tutor received. */
const sourceReadSchema = Type.Object({
  ok: Type.Literal(true),
  source: Type.Object({
    target: Type.String(),
    text: Type.String(),
    title: Type.Optional(Type.String()),
    tool: Type.Union([
      Type.Literal("read"),
      Type.Literal("ls"),
      Type.Literal("find"),
      Type.Literal("grep"),
      Type.Literal("web_search"),
      Type.Literal("web_fetch"),
      Type.Literal("archive_list"),
      Type.Literal("archive_read"),
      Type.Literal("archive_pdf"),
    ]),
  }),
});

function textOf(
  content: readonly { readonly type: string; readonly text?: string }[] | string
): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .flatMap((block) =>
      block.type === "text" && block.text !== undefined ? [block.text] : []
    )
    .join("");
}

export function questionWire(entry: QuestionEntry): QuestionWire {
  const { face } = entry;
  const details = face.details === undefined ? {} : { details: face.details };
  const tag =
    face.nodeId === undefined || face.type === undefined
      ? {}
      : { tag: { nodeId: face.nodeId, type: face.type } };
  switch (face.kind) {
    case "probe":
      return {
        ...details,
        ...tag,
        id: entry.id,
        kind: "probe",
        multiSelect: face.multiSelect,
        options: face.options.map(({ label, value }) => ({ label, value })),
        text: face.text,
      };
    case "recall":
      return {
        ...details,
        ...tag,
        id: entry.id,
        kind: "recall",
        text: face.text,
      };
    case "ask":
      return {
        ...details,
        id: entry.id,
        kind: "ask",
        multiSelect: face.multiSelect,
        options: face.options.map((option) => ({ ...option })),
        text: face.text,
      };
    default: {
      const exhaustive: never = face;
      return exhaustive;
    }
  }
}

function answerWire(answer: LearnerAnswer): AnswerWire {
  if (answer.kind === "skipped") {
    return { answeredAt: answer.answeredAt, kind: "skipped" };
  }
  const thinking = {
    ...(answer.thinking === undefined ? {} : { thinking: answer.thinking }),
    ...(answer.thinkingWhileReading === undefined
      ? {}
      : { thinkingWhileReading: answer.thinkingWhileReading }),
  };
  switch (answer.kind) {
    case "probe":
      return {
        ...thinking,
        answeredAt: answer.answeredAt,
        correct: answer.correct,
        dontKnow: answer.dontKnow,
        kind: "probe",
        values: [...answer.values],
        ...(answer.confidence === undefined
          ? {}
          : { confidence: answer.confidence }),
      };
    case "recall":
      return {
        ...thinking,
        answeredAt: answer.answeredAt,
        kind: "recall",
        text: answer.text,
      };
    case "ask":
      return {
        ...thinking,
        answeredAt: answer.answeredAt,
        kind: "ask",
        values: [...answer.values],
        ...(answer.other === undefined ? {} : { other: answer.other }),
        ...(answer.text === undefined ? {} : { text: answer.text }),
      };
    default: {
      const exhaustive: never = answer;
      return exhaustive;
    }
  }
}

function revealWire(shown: Reveal): RevealWire {
  return shown.kind === "probe"
    ? { ...shown, correctValues: [...shown.correctValues] }
    : { ...shown };
}

export function assessmentWire(assessment: ProbeAssessment): AssessmentWire {
  return {
    ...(assessment.forLearner === undefined
      ? {}
      : { forLearner: assessment.forLearner }),
    strands: assessment.strands.map((strand) => ({ ...strand })),
    ...(assessment.summary === undefined
      ? {}
      : { summary: assessment.summary }),
  };
}

function questionItem(state: QuestionState): QuestionItem | undefined {
  switch (state.kind) {
    case "pending":
      return {
        id: state.entry.id,
        kind: "question",
        question: questionWire(state.entry),
      };
    case "answered":
      return {
        answer: answerWire(state.answer),
        id: state.entry.id,
        kind: "question",
        question: questionWire(state.entry),
        ...(state.answer.kind === "skipped"
          ? {}
          : { reveal: revealWire(reveal(state.entry, state.answer)) }),
      };
    case "rejected":
      return;
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
}

function userItems(
  entry: Extract<TranscriptEntry, { kind: "user" }>,
  view: RecordView
): HistoryItemWire[] {
  if (entry.origin === "learner") {
    return [
      {
        author: "learner",
        failed: false,
        id: entry.id,
        kind: "text",
        text: textOf(entry.message.content),
      },
    ];
  }
  return entry.origin === "lab-material" && view.lab !== undefined
    ? [
        {
          id: entry.id,
          kind: "lab-material",
          lab: view.lab,
          source: "chosen",
          text: textOf(entry.message.content),
        },
      ]
    : [];
}

function assistantItems(
  entry: Extract<TranscriptEntry, { kind: "assistant" }>,
  view: RecordView,
  askedByRunningTurn: TurnId | null
): HistoryItemWire[] {
  const failed =
    entry.message.stopReason === "error" ||
    entry.message.stopReason === "aborted";
  const text =
    entry.message.stopReason === "error"
      ? "The tutor could not finish the reply. Your saved input is kept."
      : textOf(entry.message.content);
  const said: HistoryItemWire[] =
    text.length > 0 || failed
      ? [{ author: "tutor", failed, id: entry.id, kind: "text", text }]
      : [];
  if (entry.turn === askedByRunningTurn) {
    return said;
  }
  const asked = entry.questions.flatMap((question) => {
    const state = view.questions.find((s) => s.entry.id === question.id);
    const item = state ? questionItem(state) : undefined;
    return item ? [item] : [];
  });
  return [...said, ...asked];
}

function planItem(entry: ToolEntry, view: RecordView): HistoryItemWire[] {
  const version = view.plans.findIndex(
    (candidate) =>
      candidate.source.assistantId === entry.source.assistantId &&
      candidate.source.ordinal === entry.source.ordinal
  );
  const plan = view.plans[version];
  return plan
    ? [
        {
          edges: plan.tree.edges.map(({ from, to }) => ({ from, to })),
          id: entry.id,
          kind: "plan",
          mermaid: canonicalMermaid(plan.tree),
          nodes: plan.tree.nodes.map(({ id, title }) => ({ id, title })),
          version: version + 1,
        },
      ]
    : [];
}

function toolItems(entry: ToolEntry, view: RecordView): HistoryItemWire[] {
  const plan = planItem(entry, view);
  if (plan.length > 0) {
    return plan;
  }
  const conclusion = view.phaseEvents.find(
    (event) =>
      event.source.assistantId === entry.source.assistantId &&
      event.source.ordinal === entry.source.ordinal
  );
  if (conclusion) {
    return [
      {
        assessment: assessmentWire(conclusion.assessment),
        id: conclusion.id,
        kind: "handoff",
      },
    ];
  }
  const practice = practiceItems(entry, view);
  if (practice.length) {
    return practice;
  }
  const { message } = entry;
  if (
    !message.isError &&
    message.toolName === "lab_read" &&
    Value.Check(labReadSchema, message.details)
  ) {
    const { material } = message.details;
    return [
      {
        id: entry.id,
        kind: "lab-material",
        lab: material.id,
        source: "read",
        text: material.spec,
      },
    ];
  }
  if (
    !message.isError &&
    Value.Check(sourceReadSchema, message.details) &&
    message.toolName === message.details.source.tool
  ) {
    const { source } = message.details;
    return [
      {
        id: entry.id,
        kind: "source-read",
        target: source.target,
        ...(source.title === undefined ? {} : { title: source.title }),
        text: source.text,
        tool: source.tool,
      },
    ];
  }
  const visual = savedVisual(message);
  if (visual) {
    return [{ id: entry.id, kind: "figure", ...visual }];
  }
  const pdf = savedPdf(message);
  if (pdf) {
    return [
      {
        id: entry.id,
        kind: "source-read",
        target: pdf.target,
        text: pdf.text,
        tool: pdf.tool,
      },
    ];
  }
  return Value.Check(interruptedSchema, message.details) &&
    !isQuestionTool(message.toolName)
    ? [
        {
          id: entry.id,
          kind: "interrupted-tool",
          name: message.toolName,
          text: textOf(message.content),
        },
      ]
    : [];
}

function itemsOf(
  entry: TranscriptEntry,
  view: RecordView,
  askedByRunningTurn: TurnId | null
): HistoryItemWire[] {
  switch (entry.kind) {
    case "user":
      return userItems(entry, view);
    case "assistant":
      return assistantItems(entry, view, askedByRunningTurn);
    case "tool":
      return toolItems(entry, view);
    case "probe-handoff":
      return [];
    default: {
      const exhaustive: never = entry;
      return exhaustive;
    }
  }
}

export function history(view: RecordView): readonly HistoryItemWire[] {
  const askedByRunningTurn =
    view.turn.kind === "unfinished" ? view.turn.id : null;
  return view.entries.flatMap((entry) =>
    itemsOf(entry, view, askedByRunningTurn)
  );
}

function recoveryWire(view: SessionView): RecoveryWire {
  switch (view.recovery.kind) {
    case "none":
      return { kind: "none" };
    case "teacher-pending":
      return {
        conclusionId: view.recovery.conclusionId,
        kind: "teacher-pending",
      };
    default:
      return { kind: view.recovery.kind, turnId: view.recovery.turn };
  }
}

function planWire(view: RecordView): SnapshotWire["plan"] {
  const current = view.currentPlan;
  if (!current) {
    return;
  }
  const entry = view.entries.find(
    (candidate) =>
      candidate.kind === "tool" &&
      candidate.source.assistantId === current.source.assistantId &&
      candidate.source.ordinal === current.source.ordinal
  );
  if (!entry) {
    return;
  }
  const position = planPosition(view, current.tree);
  return {
    current: entry.id,
    position: position.current,
    visited: [...position.visited],
  };
}

export function snapshot(view: SessionView): SnapshotWire {
  const plan = planWire(view.record);
  return {
    continuation: "teacher",
    ...(view.record.lesson
      ? {
          lesson: {
            course: view.record.lesson.course,
            goal: view.record.lesson.goal,
            lesson: view.record.lesson.lesson,
            number: view.record.lesson.number,
            title: view.record.lesson.title,
          },
        }
      : {}),
    history: [...history(view.record)],
    id: view.record.id,
    title: view.record.title ?? "New learning",
    ...(view.record.lab === undefined ? {} : { lab: view.record.lab }),
    phase: view.record.practice ? "practice" : phase(view.record).kind,
    ...(plan ? { plan } : {}),
    queuedSteers: view.record.queuedSteers.map(({ id, text }) => ({
      id,
      text,
    })),
    recovery: recoveryWire(view),
    revision: view.record.revision,
  };
}

export function agentEnd(view: SessionView): StreamEvent {
  const plan = planWire(view.record);
  return {
    phase: view.record.practice ? "practice" : phase(view.record).kind,
    ...(plan ? { plan } : {}),
    recovery: recoveryWire(view),
    revision: view.record.revision,
    type: "agent_end",
  };
}
