import { type Static, Type } from "typebox";

// Wire schemas. These are the single source of the OpenAPI contract
// (contract/openapi.json); the Swift client is generated from that file.

export const SendMessageRequest = Type.Object(
  { text: Type.String({ minLength: 1 }) },
  { $id: "SendMessageRequest", additionalProperties: false }
);
export type SendMessageRequest = Static<typeof SendMessageRequest>;

export const SendMessageAccepted = Type.Object(
  { accepted: Type.Boolean() },
  { $id: "SendMessageAccepted" }
);

export const Health = Type.Object({ ok: Type.Boolean() }, { $id: "Health" });

export const ErrorBody = Type.Object(
  { error: Type.String() },
  { $id: "ErrorBody" }
);

export const TextDeltaEvent = Type.Object(
  {
    delta: Type.String(),
    type: Type.Literal("text_delta"),
  },
  { $id: "TextDeltaEvent" }
);

export const MessageEndEvent = Type.Object(
  {
    text: Type.String(),
    type: Type.Literal("message_end"),
  },
  { $id: "MessageEndEvent" }
);

export const AgentStartEvent = Type.Object(
  { type: Type.Literal("agent_start") },
  { $id: "AgentStartEvent" }
);

export const AgentEndEvent = Type.Object(
  { type: Type.Literal("agent_end") },
  { $id: "AgentEndEvent" }
);

export const QuizOption = Type.Object(
  { label: Type.String(), value: Type.String() },
  { $id: "QuizOption" }
);

/** A quiz the agent asked; the turn has ended. Carries no correct answer or explanation. */
export const QuestionEvent = Type.Object(
  {
    details: Type.Optional(Type.String()),
    multiSelect: Type.Boolean(),
    options: Type.Array(
      Type.Unsafe<Static<typeof QuizOption>>({ $ref: "QuizOption" })
    ),
    question: Type.String(),
    // One string enum, not a union of literals, so Swift gets an enum.
    questionType: Type.Unsafe<"predict" | "check">({
      enum: ["predict", "check"],
      type: "string",
    }),
    toolCallId: Type.String(),
    type: Type.Literal("question"),
  },
  { $id: "QuestionEvent" }
);
export type QuestionEvent = Static<typeof QuestionEvent>;

export const AnswerRequest = Type.Object(
  {
    confidence: Type.Optional(Type.Integer({ maximum: 100, minimum: 0 })),
    dontKnow: Type.Boolean(),
    thinking: Type.Optional(Type.String()),
    values: Type.Array(Type.String()),
  },
  { $id: "AnswerRequest", additionalProperties: false }
);
export type AnswerRequest = Static<typeof AnswerRequest>;

/** The graded answer, returned once it is saved; the card reveals it. */
export const AnswerResult = Type.Object(
  {
    correct: Type.Boolean(),
    correctValues: Type.Array(Type.String()),
    explanation: Type.String(),
  },
  { $id: "AnswerResult" }
);

export const ErrorEvent = Type.Object(
  {
    message: Type.String(),
    type: Type.Literal("error"),
  },
  { $id: "ErrorEvent" }
);

export type StreamEvent =
  | Static<typeof TextDeltaEvent>
  | Static<typeof MessageEndEvent>
  | Static<typeof AgentStartEvent>
  | Static<typeof AgentEndEvent>
  | Static<typeof ErrorEvent>
  | QuestionEvent;

const variants = {
  agent_end: "AgentEndEvent",
  agent_start: "AgentStartEvent",
  error: "ErrorEvent",
  message_end: "MessageEndEvent",
  question: "QuestionEvent",
  text_delta: "TextDeltaEvent",
} as const;

// A discriminated oneOf over component refs, so swift-openapi-generator
// emits an enum. TypeBox has no builder for a discriminator, hence Unsafe.
export const StreamEventSchema = Type.Unsafe<StreamEvent>({
  $id: "StreamEvent",
  discriminator: {
    mapping: Object.fromEntries(
      Object.entries(variants).map(([key, name]) => [
        key,
        `#/components/schemas/${name}`,
      ])
    ),
    propertyName: "type",
  },
  oneOf: Object.values(variants).map((name) => ({ $ref: name })),
});

export const sharedSchemas = [
  SendMessageRequest,
  SendMessageAccepted,
  Health,
  ErrorBody,
  TextDeltaEvent,
  MessageEndEvent,
  AgentStartEvent,
  AgentEndEvent,
  ErrorEvent,
  QuizOption,
  QuestionEvent,
  AnswerRequest,
  AnswerResult,
  StreamEventSchema,
];
