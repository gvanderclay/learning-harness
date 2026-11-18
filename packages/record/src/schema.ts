import type {
  AssistantMessage,
  ToolResultMessage,
  Usage,
  UserMessage,
} from "@earendil-works/pi-ai";
import type {
  LearnerAnswer,
  QuestionEntry,
  QuestionId,
} from "@learning-harness/questions";
import { type TSchema, Type } from "typebox";
import { courseSealSchema } from "./course-attempt.ts";
import type { CommandId, SessionId, TurnId } from "./index.ts";

import { practiceMaterialSchema } from "./practice.ts";
import {
  completionSchema,
  conclusionPolicySchema,
} from "./probe-conclusion-schema.ts";

const literals = <const T extends string>(values: readonly T[]) =>
  Type.Union(values.map((value) => Type.Literal(value)));

const text = Type.Object({ text: Type.String(), type: Type.Literal("text") });
const image = Type.Object({
  data: Type.String(),
  mimeType: Type.String(),
  type: Type.Literal("image"),
});
const thinking = Type.Object({
  thinking: Type.String(),
  type: Type.Literal("thinking"),
});
const toolCall = Type.Object({
  arguments: Type.Record(Type.String(), Type.Unknown()),
  id: Type.String(),
  name: Type.String(),
  type: Type.Literal("toolCall"),
});
const cost = Type.Object({
  cacheRead: Type.Number(),
  cacheWrite: Type.Number(),
  input: Type.Number(),
  output: Type.Number(),
  total: Type.Number(),
});
const usage = Type.Object({
  cacheRead: Type.Number(),
  cacheWrite: Type.Number(),
  cost,
  input: Type.Number(),
  output: Type.Number(),
  totalTokens: Type.Number(),
});

/** Type.Unsafe: these check the fields the record reads; Pi owns the rest of each message. */
const userMessage = Type.Unsafe<UserMessage>(
  Type.Object({
    content: Type.Union([Type.String(), Type.Array(Type.Union([text, image]))]),
    role: Type.Literal("user"),
    timestamp: Type.Number(),
  })
);
const assistantMessage = Type.Unsafe<AssistantMessage>(
  Type.Object({
    api: Type.String(),
    content: Type.Array(Type.Union([text, thinking, toolCall])),
    model: Type.String(),
    provider: Type.String(),
    role: Type.Literal("assistant"),
    stopReason: literals([
      "pending",
      "stop",
      "length",
      "toolUse",
      "error",
      "aborted",
      "deferred",
    ]),
    timestamp: Type.Number(),
    usage,
  })
);
const toolResultMessage = Type.Unsafe<ToolResultMessage>(
  Type.Object({
    content: Type.Array(Type.Union([text, image])),
    isError: Type.Boolean(),
    role: Type.Literal("toolResult"),
    timestamp: Type.Number(),
    toolCallId: Type.String(),
    toolName: Type.String(),
  })
);

const callRef = Type.Object({
  assistantId: Type.String(),
  ordinal: Type.Integer({ minimum: 0 }),
});
const faceText = {
  details: Type.Optional(Type.String()),
  nodeId: Type.Optional(Type.String()),
  text: Type.String(),
  type: Type.Optional(literals(["predict", "check"])),
};
const gradedOption = Type.Object({
  label: Type.String(),
  value: Type.String(),
});
const askOption = Type.Object({
  description: Type.Optional(Type.String()),
  label: Type.String(),
  value: Type.String(),
});
const questionEntryOf = (face: TSchema, key: TSchema) =>
  Type.Object({
    askedAt: Type.Number(),
    face,
    id: Type.String(),
    key,
    source: callRef,
  });
const questionEntry = Type.Unsafe<QuestionEntry>(
  Type.Union([
    questionEntryOf(
      Type.Object({
        ...faceText,
        kind: Type.Literal("probe"),
        multiSelect: Type.Boolean(),
        options: Type.Array(gradedOption),
      }),
      Type.Object({
        correctValues: Type.Array(Type.String()),
        explanation: Type.String(),
        kind: Type.Literal("probe"),
      })
    ),
    questionEntryOf(
      Type.Object({ ...faceText, kind: Type.Literal("recall") }),
      Type.Object({
        committedAnswer: Type.String(),
        kind: Type.Literal("recall"),
      })
    ),
    questionEntryOf(
      Type.Object({
        ...faceText,
        kind: Type.Literal("ask"),
        multiSelect: Type.Boolean(),
        options: Type.Array(askOption),
      }),
      Type.Object({ kind: Type.Literal("ask") })
    ),
  ])
);

const selections = Type.Array(
  Type.Object({ index: Type.Integer(), label: Type.String() })
);
const answerBase = {
  answeredAt: Type.Number(),
  dontKnow: Type.Boolean(),
  other: Type.Optional(Type.String()),
  text: Type.Optional(Type.String()),
  thinking: Type.Optional(Type.String()),
  thinkingWhileReading: Type.Optional(Type.String()),
};
const learnerAnswer = Type.Unsafe<LearnerAnswer>(
  Type.Union([
    Type.Object({
      answeredAt: Type.Number(),
      kind: Type.Literal("skipped"),
      questionKind: literals(["probe", "recall", "ask"]),
    }),
    Type.Object({
      ...answerBase,
      answers: selections,
      confidence: Type.Optional(Type.Number()),
      correct: Type.Boolean(),
      kind: Type.Literal("probe"),
      values: Type.Array(Type.String()),
    }),
    Type.Object({
      ...answerBase,
      kind: Type.Literal("recall"),
      text: Type.String(),
    }),
    Type.Object({
      ...answerBase,
      answers: selections,
      kind: Type.Literal("ask"),
      values: Type.Array(Type.String()),
    }),
  ])
);

export const answerDetailsSchema = Type.Object({
  answer: learnerAnswer,
  kind: Type.Literal("learner-answer"),
  question: Type.Unsafe<QuestionId>(Type.String()),
});
export const probeSuccessSchema = Type.Object({
  event: Type.Object({
    assessment: Type.Object({
      forLearner: Type.Optional(Type.String()),
      strands: Type.Array(
        Type.Object({ assessment: Type.String(), strand: Type.String() })
      ),
      summary: Type.Optional(Type.String()),
    }),
    completion: Type.Optional(completionSchema),
    id: Type.String(),
    source: callRef,
    type: Type.Literal("probe-concluded"),
  }),
  ok: Type.Literal(true),
});
export const probeRefusalSchema = Type.Object({
  error: Type.String(),
  ok: Type.Literal(false),
});
export const placeholderSchema = Type.Object({
  kind: Type.Literal("question-placeholder"),
});

const sessionId = Type.Unsafe<SessionId>(
  Type.String({ pattern: "^learning_[0-9a-f]{32}$" })
);
const turnId = Type.Unsafe<TurnId>(Type.String({ pattern: "^turn:." }));
const commandId = Type.Unsafe<CommandId>(Type.String({ minLength: 1 }));

const entry = Type.Union([
  Type.Object({
    id: Type.String(),
    kind: Type.Literal("user"),
    message: userMessage,
    origin: literals([
      "learner",
      "lab-material",
      "lesson-material",
      "resume",
      "nudge",
    ]),
  }),
  Type.Object({
    id: Type.String(),
    kind: Type.Literal("assistant"),
    message: assistantMessage,
    questions: Type.Array(questionEntry),
    turn: turnId,
  }),
  Type.Object({
    id: Type.String(),
    kind: Type.Literal("tool"),
    message: toolResultMessage,
    source: callRef,
    turn: turnId,
  }),
  Type.Object({
    conclusionId: Type.String(),
    content: Type.String(),
    id: Type.String(),
    kind: Type.Literal("probe-handoff"),
    timestamp: Type.Number(),
  }),
]);
const turn = Type.Union([
  Type.Object({ kind: Type.Literal("none") }),
  Type.Object({
    command: commandId,
    id: turnId,
    kind: Type.Literal("unfinished"),
  }),
  Type.Object({
    id: turnId,
    kind: Type.Literal("settled"),
    outcome: literals(["complete", "aborted", "failed", "stalled"]),
  }),
  Type.Object({ id: turnId, kind: Type.Literal("interrupted") }),
]);
const fileFields = {
  commands: Type.Array(
    Type.Object({
      fingerprint: Type.String(),
      receipt: Type.Object({
        id: commandId,
        revision: Type.Integer({ minimum: 1 }),
        turn: Type.Union([turnId, Type.Null()]),
      }),
    })
  ),
  createdAt: Type.Number(),
  createId: Type.String({ minLength: 1 }),
  entries: Type.Array(entry),
  id: sessionId,
  mechanics: literals(["choice", "recall"]),
  revision: Type.Integer({ minimum: 1 }),
  turn,
  updatedAt: Type.Number(),
};
export const fileSchema = Type.Object(
  {
    ...fileFields,
    association: Type.Optional(
      Type.Object({
        lab: Type.String({
          minLength: 1,
          pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$",
        }),
        materialEntryId: Type.String({ minLength: 1 }),
        spec: Type.String(),
      })
    ),
    compactions: Type.Optional(
      Type.Array(
        Type.Object({
          afterEntryId: Type.String(),
          calls: Type.Array(Type.Unsafe<Usage>(usage)),
          id: Type.String({ minLength: 1 }),
          model: Type.Object({
            api: Type.String(),
            id: Type.String(),
            provider: Type.String(),
            thinking: Type.String(),
          }),
          result: Type.Union([
            Type.Object({
              firstKeptEntryId: Type.String(),
              kind: Type.Literal("complete"),
              state: Type.Optional(
                Type.Object({
                  asOfEntryId: Type.String({ minLength: 1 }),
                  text: Type.String(),
                })
              ),
              summary: Type.String({ minLength: 1 }),
            }),
            Type.Object({
              kind: Type.Literal("failed"),
              reason: Type.String(),
            }),
          ]),
          timestamp: Type.Number(),
          tokensBefore: Type.Number({ minimum: 0 }),
          turn: turnId,
        })
      )
    ),
    contextLayout: Type.Optional(
      Type.Object({
        kind: Type.Literal("event-anchored"),
        version: Type.Literal(1),
      })
    ),
    courseBuild: Type.Optional(Type.String({ minLength: 1 })),
    courseChainStart: Type.Optional(Type.Integer({ minimum: 2 })),
    courseEvidencePolicy: Type.Optional(
      Type.Object({ version: Type.Literal(1) }, { additionalProperties: false })
    ),
    courseSeal: Type.Optional(courseSealSchema),
    kind: literals(["learning", "practice"]),
    practice: Type.Optional(practiceMaterialSchema),
    probeConclusionPolicy: Type.Optional(conclusionPolicySchema),
    probePolicy: Type.Optional(
      Type.Object({
        kind: Type.Literal("source-grounded"),
        version: Type.Literal(1),
      })
    ),
    queuedSteers: Type.Optional(
      Type.Array(
        Type.Object({
          id: Type.String({ minLength: 1 }),
          text: Type.String({ minLength: 1 }),
          timestamp: Type.Number(),
        })
      )
    ),
    teacherHandoff: Type.Optional(
      Type.Union([
        Type.Object({ kind: Type.Literal("none") }),
        Type.Object({
          automatic: Type.Boolean(),
          conclusionId: Type.String(),
          kind: Type.Literal("pending"),
        }),
        Type.Object({
          conclusionId: Type.String(),
          kind: Type.Literal("consumed"),
          turn: turnId,
        }),
      ])
    ),
    version: Type.Literal(2),
  },
  { additionalProperties: false }
);
export const versioned = Type.Object({ version: Type.Unknown() });
