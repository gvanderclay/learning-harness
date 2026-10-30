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

export const AgentEndEvent = Type.Object(
  { type: Type.Literal("agent_end") },
  { $id: "AgentEndEvent" }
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
  | Static<typeof AgentEndEvent>
  | Static<typeof ErrorEvent>;

const variants = {
  agent_end: "AgentEndEvent",
  error: "ErrorEvent",
  message_end: "MessageEndEvent",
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
  AgentEndEvent,
  ErrorEvent,
  StreamEventSchema,
];
