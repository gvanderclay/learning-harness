import { type Static, type TSchema, Type } from "typebox";

function schemaId(schema: TSchema): string {
  // TypeBox 1.3 keeps schema options out of TSchema.
  throw new Error("not implemented");
}
function ref<S extends TSchema>(schema: S) {
  return Type.Unsafe<Static<S>>({ $ref: schemaId(schema) });
}
const Id = Type.String({ maxLength: 200, minLength: 1 });
const GradedOption = Type.Object({
  label: Type.String(),
  value: Type.String(),
});
const AskOption = Type.Object({
  description: Type.Optional(Type.String()),
  label: Type.String(),
  value: Type.String(),
});
const QuestionCommon = {
  details: Type.Optional(Type.String()),
  id: Id,
  text: Type.String(),
};
const ProbeQuestion = Type.Object(
  {
    ...QuestionCommon,
    kind: Type.Literal("probe"),
    multiSelect: Type.Boolean(),
    options: Type.Array(GradedOption),
  },
  { $id: "ProbeQuestion" }
);
const RecallQuestion = Type.Object(
  { ...QuestionCommon, kind: Type.Literal("recall") },
  { $id: "RecallQuestion" }
);
const AskQuestion = Type.Object(
  {
    ...QuestionCommon,
    kind: Type.Literal("ask"),
    multiSelect: Type.Boolean(),
    options: Type.Array(AskOption),
  },
  { $id: "AskQuestion" }
);
export const QuestionSchema = Type.Union(
  [ProbeQuestion, RecallQuestion, AskQuestion],
  { $id: "Question" }
);

export const AnswerInputSchema = Type.Union(
  [
    Type.Object({ kind: Type.Literal("skip") }),
    Type.Object({
      confidence: Type.Optional(Type.Number()),
      dontKnow: Type.Optional(Type.Boolean()),
      kind: Type.Literal("submit"),
      other: Type.Optional(Type.String()),
      text: Type.Optional(Type.String()),
      thinking: Type.Optional(Type.String()),
      thinkingWhileReading: Type.Optional(Type.String()),
      values: Type.Optional(Type.Array(Type.String())),
    }),
  ],
  { $id: "AnswerInput" }
);
const AnswerCommon = {
  answeredAt: Type.Number(),
  thinking: Type.Optional(Type.String()),
  thinkingWhileReading: Type.Optional(Type.String()),
};
export const AnswerSchema = Type.Union(
  [
    Type.Object({ answeredAt: Type.Number(), kind: Type.Literal("skipped") }),
    Type.Object({
      ...AnswerCommon,
      confidence: Type.Optional(Type.Number()),
      correct: Type.Boolean(),
      dontKnow: Type.Boolean(),
      kind: Type.Literal("probe"),
      values: Type.Array(Type.String()),
    }),
    Type.Object({
      ...AnswerCommon,
      kind: Type.Literal("recall"),
      text: Type.String(),
    }),
    Type.Object({
      ...AnswerCommon,
      kind: Type.Literal("ask"),
      other: Type.Optional(Type.String()),
      text: Type.Optional(Type.String()),
      values: Type.Array(Type.String()),
    }),
  ],
  { $id: "Answer" }
);
export const RevealSchema = Type.Union(
  [
    Type.Object({ kind: Type.Literal("none") }),
    Type.Object({
      correctValues: Type.Array(Type.String()),
      explanation: Type.String(),
      kind: Type.Literal("probe"),
    }),
    Type.Object({
      committedAnswer: Type.String(),
      kind: Type.Literal("recall"),
    }),
  ],
  { $id: "Reveal" }
);
export const AssessmentSchema = Type.Object(
  {
    strands: Type.Array(
      Type.Object({ assessment: Type.String(), strand: Type.String() }),
      { minItems: 1 }
    ),
    summary: Type.Optional(Type.String()),
  },
  { $id: "Assessment" }
);
export const HistoryItemSchema = Type.Union(
  [
    Type.Object({
      author: Type.Union([Type.Literal("learner"), Type.Literal("tutor")]),
      failed: Type.Boolean(),
      id: Id,
      kind: Type.Literal("text"),
      text: Type.String(),
    }),
    Type.Object({
      answer: Type.Optional(ref(AnswerSchema)),
      id: Id,
      kind: Type.Literal("question"),
      question: ref(QuestionSchema),
      reveal: Type.Optional(ref(RevealSchema)),
    }),
    Type.Object({
      assessment: ref(AssessmentSchema),
      id: Id,
      kind: Type.Literal("handoff"),
    }),
    Type.Object({
      id: Id,
      kind: Type.Literal("interrupted-tool"),
      name: Type.String(),
      text: Type.String(),
    }),
  ],
  { $id: "HistoryItem" }
);
export const RecoverySchema = Type.Union(
  [
    Type.Object({ kind: Type.Literal("none") }),
    Type.Object({ kind: Type.Literal("continue-required"), turnId: Id }),
  ],
  { $id: "Recovery" }
);
export const SnapshotSchema = Type.Object(
  {
    history: Type.Array(ref(HistoryItemSchema)),
    id: Id,
    lab: Type.String(),
    phase: Type.Union([Type.Literal("probe"), Type.Literal("plan")]),
    recovery: ref(RecoverySchema),
    revision: Type.Integer({ minimum: 0 }),
  },
  { $id: "Snapshot" }
);

export const CreateSchema = Type.Object(
  {
    createId: Id,
    lab: Type.String(),
    mechanics: Type.Union([Type.Literal("choice"), Type.Literal("recall")]),
  },
  { $id: "CreateSession" }
);
export const CreatedSchema = Type.Object({ id: Id }, { $id: "CreatedSession" });
export const CommandSchema = Type.Object(
  {
    action: Type.Union([
      Type.Object({
        kind: Type.Literal("message"),
        text: Type.String({ minLength: 1 }),
      }),
      Type.Object({
        answer: ref(AnswerInputSchema),
        kind: Type.Literal("answer"),
        question: Id,
      }),
      Type.Object({ kind: Type.Literal("continue") }),
    ]),
    id: Id,
  },
  { $id: "Command" }
);
export const ReceiptSchema = Type.Object(
  { id: Id, revision: Type.Integer(), turn: Type.Union([Id, Type.Null()]) },
  { $id: "Receipt" }
);
export const ProblemSchema = Type.Object(
  {
    code: Type.Union([
      Type.Literal("invalid"),
      Type.Literal("missing"),
      Type.Literal("busy"),
      Type.Literal("pending-question"),
      Type.Literal("already-answered"),
      Type.Literal("cannot-continue"),
      Type.Literal("id-reused"),
      Type.Literal("teacher-boundary"),
      Type.Literal("store-unavailable"),
      Type.Literal("unsupported-record"),
      Type.Literal("unauthorized"),
    ]),
    message: Type.String(),
  },
  { $id: "Problem" }
);
const ErrorEvent = Type.Object(
  {
    message: Type.String(),
    retryable: Type.Boolean(),
    type: Type.Literal("error"),
  },
  { $id: "ErrorEvent" }
);
const SnapshotEvent = Type.Object(
  { snapshot: ref(SnapshotSchema), type: Type.Literal("snapshot") },
  { $id: "SnapshotEvent" }
);
const AgentStartEvent = Type.Object(
  { turnId: Id, type: Type.Literal("agent_start") },
  { $id: "AgentStartEvent" }
);
const AgentEndEvent = Type.Object(
  {
    recovery: ref(RecoverySchema),
    revision: Type.Integer(),
    type: Type.Literal("agent_end"),
  },
  { $id: "AgentEndEvent" }
);
const TextEvent = Type.Object(
  {
    messageId: Id,
    mode: Type.Union([Type.Literal("append"), Type.Literal("replace")]),
    text: Type.String(),
    turnId: Id,
    type: Type.Literal("text_delta"),
  },
  { $id: "TextEvent" }
);
const ToolStartEvent = Type.Object(
  {
    name: Type.String(),
    occurrence: Id,
    turnId: Id,
    type: Type.Literal("tool_call_start"),
  },
  { $id: "ToolStartEvent" }
);
const MessageEndEvent = Type.Object(
  {
    item: ref(HistoryItemSchema),
    revision: Type.Integer(),
    type: Type.Literal("message_end"),
  },
  { $id: "MessageEndEvent" }
);
const QuestionEvent = Type.Object(
  { question: ref(QuestionSchema), type: Type.Literal("question") },
  { $id: "QuestionEvent" }
);
const TeacherReadyEvent = Type.Object(
  {
    assessment: ref(AssessmentSchema),
    markerId: Id,
    type: Type.Literal("teacher_ready"),
  },
  { $id: "TeacherReadyEvent" }
);
const eventSchemas = {
  agent_end: AgentEndEvent,
  agent_start: AgentStartEvent,
  error: ErrorEvent,
  message_end: MessageEndEvent,
  question: QuestionEvent,
  snapshot: SnapshotEvent,
  teacher_ready: TeacherReadyEvent,
  text_delta: TextEvent,
  tool_call_start: ToolStartEvent,
} as const;
export type StreamEvent = Static<
  (typeof eventSchemas)[keyof typeof eventSchemas]
>;
export const StreamEventSchema = Type.Unsafe<StreamEvent>({
  $id: "StreamEvent",
  discriminator: {
    mapping: Object.fromEntries(
      Object.entries(eventSchemas).map(([type, schema]) => [
        type,
        `#/components/schemas/${schemaId(schema)}`,
      ])
    ),
    propertyName: "type",
  },
  oneOf: Object.values(eventSchemas).map((schema) => ({
    $ref: schemaId(schema),
  })),
});
/** Register every schema by $id; derive component registration from schema references in implementation. */
export function schemas(): readonly TSchema[] {
  throw new Error("not implemented");
}

export type CreateWire = Static<typeof CreateSchema>;
export type CommandWire = Static<typeof CommandSchema>;
export type SnapshotWire = Static<typeof SnapshotSchema>;
export type HistoryItemWire = Static<typeof HistoryItemSchema>;
export type ReceiptWire = Static<typeof ReceiptSchema>;
