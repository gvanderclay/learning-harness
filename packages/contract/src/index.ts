import { type Static, type TSchema, Type } from "typebox";

const registered: TSchema[] = [];

function named<S extends TSchema>(schema: S): S {
  registered.push(schema);
  return schema;
}

function schemaId(schema: TSchema): string {
  if (!("$id" in schema) || typeof schema.$id !== "string") {
    throw new Error("A registered schema needs a string $id.");
  }
  return schema.$id;
}
function ref<S extends TSchema>(schema: S) {
  return Type.Unsafe<Static<S>>({ $ref: schemaId(schema) });
}
const Id = Type.String({ maxLength: 2048, minLength: 1 });
const CommandId = Type.String({ maxLength: 200, minLength: 1 });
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
/** A teacher question's plan node and role. Predictions arrive open before teaching; checks
 * arrive behind "Check your understanding" after it. The node may be absent from a later map. */
const TeachingTag = named(
  Type.Object(
    {
      nodeId: Type.String({ minLength: 1 }),
      type: Type.Union([Type.Literal("predict"), Type.Literal("check")]),
    },
    { $id: "TeachingTag" }
  )
);
const ProbeQuestion = named(
  Type.Object(
    {
      ...QuestionCommon,
      kind: Type.Literal("probe"),
      multiSelect: Type.Boolean(),
      options: Type.Array(GradedOption),
      tag: Type.Optional(ref(TeachingTag)),
    },
    { $id: "ProbeQuestion" }
  )
);
const RecallQuestion = named(
  Type.Object(
    {
      ...QuestionCommon,
      kind: Type.Literal("recall"),
      tag: Type.Optional(ref(TeachingTag)),
    },
    { $id: "RecallQuestion" }
  )
);
const AskQuestion = named(
  Type.Object(
    {
      ...QuestionCommon,
      kind: Type.Literal("ask"),
      multiSelect: Type.Boolean(),
      options: Type.Array(AskOption),
    },
    { $id: "AskQuestion" }
  )
);
export const QuestionSchema = named(
  Type.Union([ref(ProbeQuestion), ref(RecallQuestion), ref(AskQuestion)], {
    $id: "Question",
  })
);

export const AnswerInputSchema = named(
  Type.Union(
    [
      Type.Object(
        { kind: Type.Literal("skip") },
        { additionalProperties: false }
      ),
      Type.Object(
        {
          confidence: Type.Optional(Type.Number()),
          dontKnow: Type.Optional(Type.Boolean()),
          kind: Type.Literal("submit"),
          other: Type.Optional(Type.String()),
          text: Type.Optional(Type.String()),
          thinking: Type.Optional(Type.String()),
          thinkingWhileReading: Type.Optional(Type.String()),
          values: Type.Optional(Type.Array(Type.String())),
        },
        { additionalProperties: false }
      ),
    ],
    { $id: "AnswerInput" }
  )
);
const AnswerCommon = {
  answeredAt: Type.Number(),
  thinking: Type.Optional(Type.String()),
  thinkingWhileReading: Type.Optional(Type.String()),
};
export const AnswerSchema = named(
  Type.Union(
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
  )
);
export const RevealSchema = named(
  Type.Union(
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
  )
);
const ReviewItemSchema = named(
  Type.Object(
    {
      dueAt: Type.Number(),
      id: Id,
      isMistake: Type.Boolean(),
      questionId: Id,
      reviewCount: Type.Integer({ minimum: 0 }),
      savedAt: Type.Number(),
      sessionId: Id,
      sourceAnsweredAt: Type.Number(),
      suspension: Type.Optional(
        Type.Object({ at: Type.Number(), reason: Type.String() })
      ),
      text: Type.String(),
      version: Type.Integer({ minimum: 0 }),
    },
    { $id: "ReviewItem" }
  )
);
const ReviewPendingSchema = named(
  Type.Object(
    {
      id: Id,
      itemId: Id,
      question: ref(ProbeQuestion),
      startedAt: Type.Number(),
      version: Type.Integer({ minimum: 1 }),
    },
    { $id: "ReviewPending" }
  )
);
export const ReviewInboxSchema = named(
  Type.Object(
    {
      items: Type.Array(ref(ReviewItemSchema)),
      pending: Type.Array(ref(ReviewPendingSchema)),
    },
    { $id: "ReviewInbox" }
  )
);
export const ReviewCommandSchema = named(
  Type.Union(
    [
      Type.Object(
        {
          id: CommandId,
          kind: Type.Literal("enroll"),
          questionId: Id,
          sessionId: Id,
        },
        { additionalProperties: false }
      ),
      Type.Object(
        {
          id: CommandId,
          itemId: Id,
          kind: Type.Literal("start"),
          version: Type.Integer({ minimum: 0 }),
        },
        { additionalProperties: false }
      ),
      Type.Object(
        {
          answer: ref(AnswerInputSchema),
          attemptId: Id,
          id: CommandId,
          kind: Type.Literal("answer"),
          version: Type.Integer({ minimum: 1 }),
        },
        { additionalProperties: false }
      ),
      Type.Object(
        {
          id: CommandId,
          itemId: Id,
          kind: Type.Literal("suspend"),
          reason: Type.String({ maxLength: 2000, minLength: 1 }),
          version: Type.Integer({ minimum: 0 }),
        },
        { additionalProperties: false }
      ),
    ],
    { $id: "ReviewCommand" }
  )
);
export const ReviewOutcomeSchema = named(
  Type.Union(
    [
      Type.Object({ item: ref(ReviewItemSchema), kind: Type.Literal("item") }),
      Type.Object({
        attempt: ref(ReviewPendingSchema),
        kind: Type.Literal("pending"),
      }),
      Type.Object({
        answer: ref(AnswerSchema),
        attemptId: Id,
        item: ref(ReviewItemSchema),
        kind: Type.Literal("result"),
        reveal: ref(RevealSchema),
      }),
    ],
    { $id: "ReviewOutcome" }
  )
);
export type ReviewInboxWire = Static<typeof ReviewInboxSchema>;
export type ReviewCommandWire = Static<typeof ReviewCommandSchema>;
export type ReviewOutcomeWire = Static<typeof ReviewOutcomeSchema>;

export const AssessmentSchema = named(
  Type.Object(
    {
      forLearner: Type.Optional(Type.String()),
      strands: Type.Array(
        Type.Object({ assessment: Type.String(), strand: Type.String() }),
        { minItems: 1 }
      ),
      summary: Type.Optional(Type.String()),
    },
    { $id: "Assessment" }
  )
);
/** One saved plan_init map. Every version stays in history where it was saved. */
export const PlanMapSchema = named(
  Type.Object(
    {
      edges: Type.Array(
        Type.Object({ from: Type.String(), to: Type.String() })
      ),
      id: Id,
      kind: Type.Literal("plan"),
      /** Canonical graph TD source generated from the validated nodes and edges. */
      mermaid: Type.String(),
      nodes: Type.Array(
        Type.Object({ id: Type.String(), title: Type.String() })
      ),
      /** 1-based count of successful plan_init results in this record. */
      version: Type.Integer({ minimum: 1 }),
    },
    { $id: "PlanMap" }
  )
);
/** Course material actually supplied to the tutor, shown read-only. read: a lab_read result
 * (reference only, no lab chosen). chosen: the spec saved when the learner chose Use this lab. */
export const LabMaterialSchema = named(
  Type.Object(
    {
      id: Id,
      kind: Type.Literal("lab-material"),
      lab: Type.String(),
      source: Type.Union([Type.Literal("read"), Type.Literal("chosen")]),
      /** read: the spec as returned. chosen: the exact saved message, spec included. */
      text: Type.String(),
    },
    { $id: "LabMaterial" }
  )
);
/** What a reading/discovery tool returned to the tutor, exactly as saved: local files,
 * PDF reader deliveries, web search leads or fetched pages.
 * Generic source tools require success; PDF failure deliveries remain explicitly inspectable. */
export const SourceReadSchema = named(
  Type.Object(
    {
      id: Id,
      kind: Type.Literal("source-read"),
      /** Path/pattern, search query, or fetched page URL. */
      target: Type.String(),
      text: Type.String(),
      /** Fetched page title; host fallback when untitled. */
      title: Type.Optional(Type.String()),
      tool: Type.Union([
        Type.Literal("read"),
        Type.Literal("ls"),
        Type.Literal("find"),
        Type.Literal("grep"),
        Type.Literal("pdf"),
        Type.Literal("web_search"),
        Type.Literal("web_fetch"),
        Type.Literal("archive_list"),
        Type.Literal("archive_read"),
        Type.Literal("archive_pdf"),
      ]),
    },
    { $id: "SourceRead" }
  )
);
export const PracticeProblemSchema = named(
  Type.Object(
    {
      id: Id,
      kind: Type.Literal("practice-problem"),
      statement: Type.String(),
    },
    { $id: "PracticeProblem" }
  )
);
export const PracticeConclusionSchema = named(
  Type.Object(
    {
      id: Id,
      kind: Type.Literal("practice-conclusion"),
      missClass: Type.Unsafe<string | null>({ type: ["null", "string"] }),
      mode: Type.String(),
      outcome: Type.String(),
      problemId: Id,
      retest: Type.Boolean(),
      rung: Type.Unsafe<string | null>({ type: ["null", "string"] }),
      solution: Type.String(),
      targets: Type.Array(Type.String()),
      verdict: Type.String(),
    },
    { $id: "PracticeConclusion" }
  )
);

export const HistoryItemSchema = named(
  Type.Union(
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
      ref(PlanMapSchema),
      ref(LabMaterialSchema),
      ref(SourceReadSchema),
      ref(PracticeProblemSchema),
      ref(PracticeConclusionSchema),
      Type.Object({
        id: Id,
        kind: Type.Literal("figure"),
        notes: Type.String(),
        svg: Type.String(),
      }),
    ],
    { $id: "HistoryItem" }
  )
);
export const RecoverySchema = named(
  Type.Union(
    [
      Type.Object({ kind: Type.Literal("none") }),
      Type.Object({ kind: Type.Literal("continue-required"), turnId: Id }),
      Type.Object({ kind: Type.Literal("reply-failed"), turnId: Id }),
      Type.Object({ kind: Type.Literal("reply-aborted"), turnId: Id }),
      Type.Object({ kind: Type.Literal("reply-missing"), turnId: Id }),
      Type.Object({ kind: Type.Literal("reply-stalled"), turnId: Id }),
      /** The probe concluded but the teacher never started (stopped between settlement and the
       * automatic handoff). Continue starts it. */
      Type.Object({ conclusionId: Id, kind: Type.Literal("teacher-pending") }),
    ],
    { $id: "Recovery" }
  )
);
const PhaseSchema = Type.Union([
  Type.Literal("probe"),
  Type.Literal("plan"),
  Type.Literal("teach"),
  Type.Literal("practice"),
]);
/** Present once a map is saved. position is the latest tagged teacher call's node in the current
 * map (any outcome, as LearnHarness derives it); it marks where the lesson stands, never mastery. */
const PlanPositionSchema = named(
  Type.Object(
    {
      current: Id,
      position: Type.Unsafe<string | null>({ type: ["null", "string"] }),
      visited: Type.Array(Type.String()),
    },
    { $id: "PlanPosition" }
  )
);
const QueuedSteerSchema = named(
  Type.Object({ id: Id, text: Type.String() }, { $id: "QueuedSteer" })
);
export const SnapshotSchema = named(
  Type.Object(
    {
      /** Learning continues to planning and teaching after the probe. */
      continuation: Type.Literal("teacher"),
      history: Type.Array(ref(HistoryItemSchema)),
      id: Id,
      lab: Type.Optional(Type.String()),
      lesson: Type.Optional(
        Type.Object({
          course: Type.String(),
          goal: Type.String(),
          lesson: Type.String(),
          number: Type.String(),
          title: Type.String(),
        })
      ),
      phase: PhaseSchema,
      plan: Type.Optional(ref(PlanPositionSchema)),
      queuedSteers: Type.Optional(Type.Array(ref(QueuedSteerSchema))),
      recovery: ref(RecoverySchema),
      revision: Type.Integer({ minimum: 0 }),
      title: Type.Optional(Type.String()),
    },
    { $id: "Snapshot" }
  )
);

const MechanicsSchema = Type.Union([
  Type.Literal("choice"),
  Type.Literal("recall"),
]);
export const SavedLearningSessionSchema = named(
  Type.Object(
    // biome-ignore assist/source/useSortedKeys: preserve the original catalog response and required-field order.
    {
      createdAt: Type.Number(),
      id: Id,
      mechanics: MechanicsSchema,
      phase: PhaseSchema,
      revision: Type.Integer({ minimum: 0 }),
      updatedAt: Type.Number(),
      title: Type.String(),
      waiting: Type.Optional(
        Type.Union([
          Type.Literal("answer"),
          Type.Literal("reply"),
          Type.Literal("retry"),
        ])
      ),
    },
    { $id: "SavedLearningSession" }
  )
);
export const LabsSchema = named(
  Type.Object(
    {
      config: Type.Object({
        mechanics: MechanicsSchema,
        storeId: Type.String({ pattern: "^[a-f0-9]{64}$" }),
      }),
      labs: Type.Array(
        Type.Object({
          goal: Type.String(),
          id: Type.String(),
          name: Type.String(),
        })
      ),
      learningSessions: Type.Array(ref(SavedLearningSessionSchema)),
      unavailableLearningSessions: Type.Integer({ minimum: 0 }),
    },
    { $id: "Labs" }
  )
);
export type LabsWire = Static<typeof LabsSchema>;

export const CreateLearningSchema = named(
  Type.Object(
    {
      createId: CommandId,
      mechanics: MechanicsSchema,
      practiceFrom: Type.Optional(
        Type.String({ pattern: "^learning_[0-9a-f]{32}$" })
      ),
    },
    { $id: "CreateLearningSession", additionalProperties: false }
  )
);
export type CreateLearningWire = Static<typeof CreateLearningSchema>;

export const CreatedSchema = named(
  Type.Object({ id: Id }, { $id: "CreatedSession" })
);
export const CommandSchema = named(
  Type.Object(
    {
      action: Type.Union([
        Type.Object(
          {
            kind: Type.Literal("message"),
            text: Type.String({ minLength: 1 }),
          },
          { additionalProperties: false }
        ),
        Type.Object(
          {
            answer: ref(AnswerInputSchema),
            kind: Type.Literal("answer"),
            question: Id,
          },
          { additionalProperties: false }
        ),
        Type.Object(
          { kind: Type.Literal("continue") },
          { additionalProperties: false }
        ),
        /** The learner's explicit Use this lab choice; at most one lab per learning session. */
        Type.Object(
          {
            kind: Type.Literal("use-lab"),
            lab: Type.String({
              maxLength: 200,
              pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$",
            }),
          },
          { additionalProperties: false }
        ),
        Type.Object(
          { kind: Type.Literal("dismiss-steer"), steer: Id },
          { additionalProperties: false }
        ),
      ]),
      id: CommandId,
    },
    { $id: "Command", additionalProperties: false }
  )
);
export const ReceiptSchema = named(
  Type.Object(
    {
      id: Id,
      revision: Type.Integer(),
      turn: Type.Unsafe<string | null>({ ...Id, type: ["null", "string"] }),
    },
    { $id: "Receipt" }
  )
);
export const ProblemSchema = named(
  Type.Object(
    {
      code: Type.Union([
        Type.Literal("invalid"),
        Type.Literal("missing"),
        Type.Literal("busy"),
        Type.Literal("stale-attempt"),
        Type.Literal("stale-build"),
        Type.Literal("stale-course"),
        Type.Literal("stale-confirmation"),
        Type.Literal("course-busy"),
        Type.Literal("course-layout"),
        Type.Literal("course-referenced"),
        Type.Literal("course-recovery"),
        Type.Literal("claim-not-available"),
        Type.Literal("finished-attempt"),
        Type.Literal("pending-question"),
        Type.Literal("already-answered"),
        Type.Literal("cannot-continue"),
        Type.Literal("id-reused"),
        Type.Literal("lab-already-associated"),
        Type.Literal("practice-material-fixed"),
        Type.Literal("steer-not-queued"),
        Type.Literal("store-unavailable"),
        Type.Literal("unsupported-record"),
        Type.Literal("corrupt-record"),
        Type.Literal("internal"),
        Type.Literal("unauthorized"),
      ]),
      message: Type.String(),
    },
    { $id: "Problem" }
  )
);
const ErrorEvent = named(
  Type.Object(
    {
      message: Type.String(),
      retryable: Type.Boolean(),
      type: Type.Literal("error"),
    },
    { $id: "ErrorEvent" }
  )
);
const SnapshotEvent = named(
  Type.Object(
    { snapshot: ref(SnapshotSchema), type: Type.Literal("snapshot") },
    { $id: "SnapshotEvent" }
  )
);
const AgentStartEvent = named(
  Type.Object(
    { turnId: Id, type: Type.Literal("agent_start") },
    { $id: "AgentStartEvent" }
  )
);
const AgentEndEvent = named(
  Type.Object(
    {
      /** Authoritative after the run; a tagged call can move the phase without saving a card. */
      phase: PhaseSchema,
      plan: Type.Optional(ref(PlanPositionSchema)),
      recovery: ref(RecoverySchema),
      revision: Type.Integer(),
      type: Type.Literal("agent_end"),
    },
    { $id: "AgentEndEvent" }
  )
);
const TextEvent = named(
  Type.Object(
    {
      messageId: Id,
      mode: Type.Union([Type.Literal("append"), Type.Literal("replace")]),
      text: Type.String(),
      turnId: Id,
      type: Type.Literal("text_delta"),
    },
    { $id: "TextEvent" }
  )
);
const ToolStartEvent = named(
  Type.Object(
    {
      name: Type.String(),
      occurrence: Id,
      turnId: Id,
      type: Type.Literal("tool_call_start"),
    },
    { $id: "ToolStartEvent" }
  )
);
const ToolEndEvent = named(
  Type.Object(
    {
      failed: Type.Boolean(),
      /** Result identity for delivery deduplication; failed unexecuted streams use their saved assistant id. */
      messageId: Id,
      occurrence: Id,
      turnId: Id,
      type: Type.Literal("tool_call_end"),
    },
    { $id: "ToolEndEvent" }
  )
);
const MessageEndEvent = named(
  Type.Object(
    {
      item: ref(HistoryItemSchema),
      revision: Type.Integer(),
      type: Type.Literal("message_end"),
    },
    { $id: "MessageEndEvent" }
  )
);
const QuestionEvent = named(
  Type.Object(
    { question: ref(QuestionSchema), type: Type.Literal("question") },
    { $id: "QuestionEvent" }
  )
);
const QueuedSteersEvent = named(
  Type.Object(
    {
      revision: Type.Integer(),
      steers: Type.Array(ref(QueuedSteerSchema)),
      type: Type.Literal("queued_steers"),
    },
    { $id: "QueuedSteersEvent" }
  )
);
const SessionDeletedEvent = named(
  Type.Object(
    { type: Type.Literal("session_deleted") },
    { $id: "SessionDeletedEvent" }
  )
);
const eventSchemas = {
  agent_end: AgentEndEvent,
  agent_start: AgentStartEvent,
  error: ErrorEvent,
  message_end: MessageEndEvent,
  question: QuestionEvent,
  queued_steers: QueuedSteersEvent,
  session_deleted: SessionDeletedEvent,
  snapshot: SnapshotEvent,
  text_delta: TextEvent,
  tool_call_end: ToolEndEvent,
  tool_call_start: ToolStartEvent,
} as const;
export type StreamEvent = Static<
  (typeof eventSchemas)[keyof typeof eventSchemas]
>;
export const StreamEventSchema = named(
  Type.Unsafe<StreamEvent>({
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
  })
);

export function schemas(): readonly TSchema[] {
  return [...registered];
}

/** The learner's app-wide allowed folders. Always restricted: none means no file access.
 * available: readable; unavailable: missing or unreadable now; protected: a sensitive
 * location the tools refuse regardless. problem: the saved list cannot be read, so access is
 * blocked until a valid list replaces it. */
export const AllowedFoldersSchema = named(
  Type.Object(
    {
      folders: Type.Array(
        Type.Object({
          path: Type.String(),
          status: Type.Union([
            Type.Literal("available"),
            Type.Literal("unavailable"),
            Type.Literal("protected"),
          ]),
        })
      ),
      problem: Type.Optional(Type.String()),
    },
    { $id: "AllowedFolders" }
  )
);
/** Replaces the whole list. Paths are absolute; duplicates are dropped. */
export const AllowedFoldersUpdateSchema = named(
  Type.Object(
    {
      folders: Type.Array(Type.String({ minLength: 1 }), { maxItems: 100 }),
    },
    { $id: "AllowedFoldersUpdate", additionalProperties: false }
  )
);
const ModelSelectionSchema = named(
  Type.Object(
    {
      id: Type.String({ minLength: 1 }),
      provider: Type.String({ minLength: 1 }),
      thinking: Type.String({ minLength: 1 }),
    },
    { $id: "ModelSelection", additionalProperties: false }
  )
);
export const ModelChoicesSchema = named(
  Type.Object(
    {
      checker: Type.Optional(ref(ModelSelectionSchema)),
      reading: Type.Optional(ref(ModelSelectionSchema)),
      tutor: ref(ModelSelectionSchema),
    },
    { $id: "ModelChoices", additionalProperties: false }
  )
);
export const ModelsSettingsSchema = named(
  Type.Object(
    {
      choices: ref(ModelChoicesSchema),
      defaults: ref(ModelChoicesSchema),
      models: Type.Array(
        Type.Object({
          defaultThinking: Type.String(),
          id: Type.String(),
          image: Type.Boolean(),
          name: Type.String(),
          // Unknown prices are absent: Swift OpenAPI Generator 1.14.3 skips standalone
          // null unions (CommonTranslations/translateSchema.swift); optional objects are supported.
          price: Type.Optional(
            Type.Object({ input: Type.Number(), output: Type.Number() })
          ),
          provider: Type.String(),
          recommended: Type.Boolean(),
          thinking: Type.Array(Type.String()),
        })
      ),
      problem: Type.Optional(Type.String()),
      providers: Type.Array(
        Type.Object({
          available: Type.Boolean(),
          billing: Type.String({ enum: ["plan", "per-use", "cli"] }),
          id: Type.String(),
          name: Type.String(),
          reason: Type.Optional(Type.String()),
        })
      ),
    },
    { $id: "ModelsSettings" }
  )
);
export const ModelCatalogRefreshRequestSchema = named(
  Type.Object(
    { force: Type.Boolean() },
    {
      $id: "ModelCatalogRefreshRequest",
      additionalProperties: false,
    }
  )
);
export const ModelCatalogRefreshResultSchema = named(
  Type.Object(
    {
      providers: Type.Array(
        Type.Object({
          added: Type.Integer({ minimum: 0 }),
          provider: Type.String({ enum: ["openai", "mistral"] }),
          status: Type.String({
            enum: ["fresh", "unchanged", "updated", "failed"],
          }),
        })
      ),
    },
    { $id: "ModelCatalogRefreshResult" }
  )
);
export const MistralKeySchema = named(
  Type.Object(
    {
      key: Type.String({ minLength: 1 }),
    },
    { $id: "MistralKey", additionalProperties: false }
  )
);
export const PdfModelSchema = named(
  Type.Object(
    {
      error: Type.Optional(Type.String()),
      model: Type.Object({
        estimatedBytes: Type.Integer(),
        name: Type.String(),
        repo: Type.String(),
        revision: Type.String(),
        sha256: Type.String(),
      }),
      operationId: Type.Optional(Type.String()),
      state: Type.Union([
        Type.Literal("missing"),
        Type.Literal("verifying"),
        Type.Literal("downloading"),
        Type.Literal("ready"),
        Type.Literal("failed"),
        Type.Literal("cancelled"),
      ]),
    },
    { $id: "PdfModel" }
  )
);
export const PdfModelStartSchema = named(
  Type.Object(
    {
      id: CommandId,
      revision: Type.String(),
      sha256: Type.String(),
    },
    { $id: "PdfModelStart", additionalProperties: false }
  )
);
export const PdfModelCancelSchema = named(
  Type.Object(
    {
      id: CommandId,
    },
    { $id: "PdfModelCancel", additionalProperties: false }
  )
);
export type PdfModelWire = Static<typeof PdfModelSchema>;

export const HealthSchema = named(
  Type.Object({ ready: Type.Boolean() }, { $id: "Health" })
);
export const AbortedSchema = named(
  Type.Object({ accepted: Type.Literal(true) }, { $id: "Aborted" })
);
export const SessionParamsSchema = named(
  Type.Object(
    { id: Type.String({ pattern: "^learning_[0-9a-f]{32}$" }) },
    { $id: "SessionParams", additionalProperties: false }
  )
);

/** A built course in the learning folder. */
const CourseId = Type.String({
  description:
    "The builder's course folder id: lowercase words, a dash, then eight hex characters.",
  maxLength: 200,
  minLength: 1,
});
const CourseLessonId = Type.String({
  description: "A course lesson id: c<chapter>-l<number>.",
  maxLength: 200,
  minLength: 1,
});
const CourseOrigin = Type.Union([
  Type.Literal("source"),
  Type.Literal("builder"),
]);
const CourseTerminalState = Type.Union([
  Type.Literal("done"),
  Type.Literal("finished-with-gaps"),
]);
const CourseState = Type.Union([
  Type.Literal("not-started"),
  Type.Literal("in-progress"),
  ...CourseTerminalState.anyOf,
  Type.Literal("claimed"),
  Type.Literal("needs-review"),
]);
const CourseLessonAction = Type.Union([
  Type.Literal("start"),
  Type.Literal("carry-on"),
  Type.Literal("take-again"),
]);
const CourseLessonStanding = Type.Unsafe<
  "done" | "finished-with-gaps" | "needs-review" | null
>({
  description: "Current demonstrated standing, independent of an open attempt.",
  enum: ["done", "finished-with-gaps", "needs-review", null],
  type: ["null", "string"],
});
const CourseBuildToken = Type.String({
  description:
    "Opaque identity of the published course. Echo it unchanged for claim mutations.",
  pattern: "^[0-9a-f]{64}$",
});
const CourseVersion = Type.String({
  description:
    "Opaque identity of this course owner, publication and reset generation. Echo it unchanged for course commands.",
  pattern: "^[0-9a-f]{64}$",
});
const CourseAttemptSummarySchema = named(
  Type.Object(
    {
      attempt: Type.Integer({ minimum: 1 }),
      finishedAt: Type.Number(),
      session: Id,
      state: CourseTerminalState,
    },
    { $id: "CourseAttemptSummary", additionalProperties: false }
  )
);
export type CourseAttemptSummaryWire = Static<
  typeof CourseAttemptSummarySchema
>;
const CourseAttributedSchema = named(
  Type.Object(
    { origin: CourseOrigin, text: Type.String() },
    { $id: "CourseAttributed", additionalProperties: false }
  )
);
const CourseSummarySchema = named(
  Type.Object(
    {
      goal: Type.String(),
      id: CourseId,
      inProgress: Type.Integer({ minimum: 0 }),
      lessons: Type.Integer({ minimum: 0 }),
    },
    { $id: "CourseSummary", additionalProperties: false }
  )
);
export const CourseListSchema = named(
  Type.Object(
    {
      courses: Type.Array(ref(CourseSummarySchema)),
      unavailable: Type.Integer({ minimum: 0 }),
    },
    { $id: "CourseList", additionalProperties: false }
  )
);
const CoursePartSchema = named(
  Type.Object(
    { id: Id, name: Type.String() },
    { $id: "CoursePart", additionalProperties: false }
  )
);
const LessonCount = Type.Integer({ minimum: 0 });
const CourseMilestoneCountsSchema = named(
  Type.Object(
    {
      claimed: LessonCount,
      done: LessonCount,
      finishedWithGaps: LessonCount,
      inProgress: Type.Integer({
        description:
          "Open attempts, including retakes also counted in a standing bucket.",
        minimum: 0,
      }),
      needsReview: LessonCount,
      total: LessonCount,
    },
    { $id: "CourseMilestoneCounts", additionalProperties: false }
  )
);
const CourseMilestoneSchema = named(
  Type.Object(
    {
      counts: ref(CourseMilestoneCountsSchema),
      id: Id,
      lessons: Type.Array(CourseLessonId),
      name: Type.String(),
      reached: Type.Boolean(),
      sentences: Type.Array(Type.String()),
    },
    { $id: "CourseMilestone", additionalProperties: false }
  )
);
const CourseLessonSummarySchema = named(
  Type.Object(
    {
      action: CourseLessonAction,
      failedCheck: Type.Boolean(),
      hasLab: Type.Boolean(),
      id: CourseLessonId,
      milestone: Id,
      number: Type.String(),
      part: Id,
      session: Type.Optional(Id),
      standing: CourseLessonStanding,
      state: CourseState,
      title: Type.String(),
    },
    { $id: "CourseLessonSummary", additionalProperties: false }
  )
);
const CourseFailedSchema = named(
  Type.Object(
    { lesson: CourseLessonId, reason: Type.String() },
    { $id: "CourseFailedLesson", additionalProperties: false }
  )
);
const CourseCheckSchema = named(
  Type.Object(
    {
      check: Type.String(),
      lesson: Type.Unsafe<string | null>({
        ...CourseLessonId,
        type: ["null", "string"],
      }),
      reason: Type.String(),
    },
    { $id: "CourseCheck", additionalProperties: false }
  )
);
const CourseLeftOutSchema = named(
  Type.Object(
    { reason: Type.String(), units: Type.Array(Type.String()) },
    { $id: "CourseLeftOut", additionalProperties: false }
  )
);
const CourseNotBuiltSchema = named(
  Type.Object(
    {
      chapter: Type.Integer({ minimum: 1 }),
      reason: Type.String(),
      title: Type.String(),
    },
    { $id: "CourseNotBuilt", additionalProperties: false }
  )
);
const CourseMoveSchema = named(
  Type.Object(
    {
      after: CourseLessonId,
      lesson: CourseLessonId,
      reason: Type.String(),
    },
    { $id: "CourseMove", additionalProperties: false }
  )
);
const CourseReportSchema = named(
  Type.Object(
    {
      checks: Type.Array(ref(CourseCheckSchema)),
      dollars: Type.Number(),
      dollarsPartial: Type.Boolean(),
      failed: Type.Array(ref(CourseFailedSchema)),
      gaps: Type.Array(Type.String()),
      leftOut: Type.Array(ref(CourseLeftOutSchema)),
      moved: Type.Array(ref(CourseMoveSchema)),
      notBuilt: Type.Array(ref(CourseNotBuiltSchema)),
      sources: Type.Integer({ minimum: 0 }),
    },
    { $id: "CourseReport", additionalProperties: false }
  )
);
export const CoursePageSchema = named(
  Type.Object(
    {
      builtAt: Type.String(),
      claimsAvailable: Type.Boolean(),
      courseVersion: CourseVersion,
      goal: Type.String(),
      id: CourseId,
      lessons: Type.Array(ref(CourseLessonSummarySchema)),
      milestones: Type.Array(ref(CourseMilestoneSchema)),
      needsLook: Type.Array(CourseLessonId),
      parts: Type.Array(ref(CoursePartSchema)),
      progressAvailable: Type.Boolean(),
      recommended: Type.Unsafe<string | null>({
        ...CourseLessonId,
        type: ["null", "string"],
      }),
      report: ref(CourseReportSchema),
    },
    { $id: "CoursePage", additionalProperties: false }
  )
);
const CourseLessonLinkSchema = named(
  Type.Object(
    {
      lesson: CourseLessonId,
      number: Type.String(),
      title: Type.String(),
    },
    { $id: "CourseLessonLink", additionalProperties: false }
  )
);
const CourseLessonLinkOrNullSchema = named(
  Type.Unsafe<Static<typeof CourseLessonLinkSchema> | null>({
    ...CourseLessonLinkSchema,
    $id: "CourseLessonLinkOrNull",
    type: ["null", "object"],
  })
);
const CourseGoodPerformanceSchema = named(
  Type.Unsafe<{ sentence: string; text: string } | null>({
    $id: "CourseGoodPerformance",
    additionalProperties: false,
    properties: {
      sentence: Type.String(),
      text: Type.String(),
    },
    required: ["sentence", "text"],
    type: ["null", "object"],
  })
);
const CourseLabSchema = named(
  Type.Object(
    {
      build: Type.String(),
      continues: ref(CourseLessonLinkOrNullSchema),
      from: Type.String(),
      measure: Type.String(),
      origin: CourseOrigin,
      shows: Type.Array(Type.Integer({ minimum: 1 })),
      type: Type.Literal("lab"),
    },
    { $id: "CourseLab", additionalProperties: false }
  )
);
const CourseNoLabSchema = named(
  Type.Object(
    { reason: Type.String(), type: Type.Literal("none") },
    { $id: "CourseNoLab", additionalProperties: false }
  )
);
const CourseLessonLabSchema = named(
  Type.Union([ref(CourseLabSchema), ref(CourseNoLabSchema)], {
    $id: "CourseLessonLab",
  })
);
const CourseLessonMilestoneSchema = named(
  Type.Object(
    { id: Id, name: Type.String(), origin: CourseOrigin },
    { $id: "CourseLessonMilestone", additionalProperties: false }
  )
);
const CourseLessonMovedSchema = named(
  Type.Object(
    { after: CourseLessonId, reason: Type.String() },
    { $id: "CourseLessonMoved", additionalProperties: false }
  )
);
const CourseLessonMovedOrNullSchema = named(
  Type.Unsafe<Static<typeof CourseLessonMovedSchema> | null>({
    ...CourseLessonMovedSchema,
    $id: "CourseLessonMovedOrNull",
    type: ["null", "object"],
  })
);
export const CourseLessonDetailSchema = named(
  Type.Object(
    {
      action: CourseLessonAction,
      build: CourseBuildToken,
      buildsOn: Type.Array(ref(CourseLessonLinkSchema)),
      claimAvailable: Type.Boolean(),
      courseVersion: CourseVersion,
      failedCheck: Type.Unsafe<string | null>({ type: ["null", "string"] }),
      goal: ref(CourseAttributedSchema),
      goodPerformance: ref(CourseGoodPerformanceSchema),
      id: CourseLessonId,
      lab: ref(CourseLessonLabSchema),
      milestone: ref(CourseLessonMilestoneSchema),
      moved: ref(CourseLessonMovedOrNullSchema),
      number: Type.String(),
      outcomes: Type.Array(ref(CourseAttributedSchema)),
      part: ref(CoursePartSchema),
      progressAvailable: Type.Boolean(),
      references: Type.Array(Type.String()),
      results: Type.Optional(Type.Array(ref(CourseAttemptSummarySchema))),
      revision: Type.Optional(Type.Integer({ minimum: 1 })),
      session: Type.Optional(Id),
      standing: CourseLessonStanding,
      state: CourseState,
      title: ref(CourseAttributedSchema),
    },
    { $id: "CourseLessonDetail", additionalProperties: false }
  )
);
/** Course and lesson ids are checked in the handler, not here, so a malformed id
 * answers 404 instead of a validation 400. */
const CourseParam = Type.String({
  description:
    "The builder's course folder id: lowercase words, a dash, then eight hex characters.",
});
const CourseLessonParam = Type.String({
  description: "A course lesson id: c<chapter>-l<number>.",
});
export const CourseParamsSchema = named(
  Type.Object(
    { course: CourseParam },
    { $id: "CourseParams", additionalProperties: false }
  )
);
export const CourseLessonParamsSchema = named(
  Type.Object(
    { course: CourseParam, lesson: CourseLessonParam },
    { $id: "CourseLessonParams", additionalProperties: false }
  )
);
export const CourseAttemptParamsSchema = named(
  Type.Object(
    { ...CourseLessonParamsSchema.properties, session: Type.String() },
    { $id: "CourseAttemptParams", additionalProperties: false }
  )
);
const CourseAttemptSession = SessionParamsSchema.properties.id;
export const CourseFinishSchema = named(
  Type.Object(
    {
      expectedRevision: Type.Integer({
        maximum: Number.MAX_SAFE_INTEGER,
        minimum: 1,
      }),
      session: CourseAttemptSession,
    },
    { $id: "CourseFinish", additionalProperties: false }
  )
);
export const CourseClaimSchema = named(
  Type.Object(
    {
      build: CourseBuildToken,
      claimed: Type.Boolean(),
      courseVersion: CourseVersion,
    },
    { $id: "CourseClaim", additionalProperties: false }
  )
);
export const CourseStartSchema = named(
  Type.Object(
    { courseVersion: CourseVersion },
    { $id: "CourseStart", additionalProperties: false }
  )
);
const CourseRemovalAction = named(
  Type.Union([Type.Literal("reset"), Type.Literal("delete")], {
    $id: "CourseRemovalAction",
  })
);
const Confirmation = Type.String({
  description:
    "Short-lived, single-use confirmation issued by this backend for this action and course snapshot.",
  pattern: "^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$",
});
export const PrepareCourseRemovalSchema = named(
  Type.Object(
    { action: ref(CourseRemovalAction), courseVersion: CourseVersion },
    { $id: "PrepareCourseRemoval", additionalProperties: false }
  )
);
export const CourseRemovalConfirmationSchema = named(
  Type.Object(
    { confirmation: Confirmation },
    { $id: "CourseRemovalConfirmation", additionalProperties: false }
  )
);
export const RemoveCourseSchema = named(
  Type.Object(
    { action: ref(CourseRemovalAction), confirmation: Confirmation },
    { $id: "RemoveCourse", additionalProperties: false }
  )
);
const CourseResetResultSchema = named(
  Type.Object(
    { action: Type.Literal("reset"), courseVersion: CourseVersion },
    { $id: "CourseResetResult", additionalProperties: false }
  )
);
const CourseDeleteResultSchema = named(
  Type.Object(
    { action: Type.Literal("delete") },
    { $id: "CourseDeleteResult", additionalProperties: false }
  )
);
export const CourseRemovalResultSchema = named(
  Type.Union([ref(CourseResetResultSchema), ref(CourseDeleteResultSchema)], {
    $id: "CourseRemovalResult",
  })
);
export const CourseRetakeSchema = named(
  Type.Object(
    { session: CourseAttemptSession },
    { $id: "CourseRetake", additionalProperties: false }
  )
);

const CourseEvidenceAnswerRefSchema = named(
  Type.Object(
    {
      answeredAt: Type.Number(),
      answerRef: Id,
      questionId: Id,
      session: Type.Optional(Id),
    },
    { $id: "CourseEvidenceAnswerRef", additionalProperties: false }
  )
);
const CourseEvidenceExclusion = Type.Union([
  Type.Literal("skipped"),
  Type.Literal("dont-know-policy"),
  Type.Literal("unsupported-response"),
  Type.Literal("prediction"),
  Type.Literal("not-an-outcome-check"),
  Type.Literal("unbound-diagnostic"),
  Type.Literal("superseded-brief"),
  Type.Literal("unsourced-diagnostic"),
  Type.Literal("judgment-missing"),
  Type.Literal("below-standard"),
  Type.Literal("hinted"),
  Type.Literal("eligibility-uncertain"),
  Type.Literal("partial-credit-policy"),
  Type.Literal("grade-uncertain"),
]);
const CourseEvidenceExcludedSchema = named(
  Type.Object(
    {
      ...CourseEvidenceAnswerRefSchema.properties,
      reason: CourseEvidenceExclusion,
    },
    { $id: "CourseEvidenceExcluded", additionalProperties: false }
  )
);
const CourseEvidenceAnswerSchema = named(
  Type.Object(
    {
      ...CourseEvidenceAnswerRefSchema.properties,
      correct: Type.Boolean(),
      format: Type.Union([Type.Literal("choice"), Type.Literal("own-words")]),
      phase: Type.Union([Type.Literal("probe"), Type.Literal("teach")]),
      question: Type.String(),
      questionDetails: Type.Optional(Type.String()),
      response: Type.Array(Type.String()),
    },
    { $id: "CourseEvidenceAnswer", additionalProperties: false }
  )
);
const CourseEvidenceOutcomeSchema = named(
  Type.Object(
    {
      excluded: Type.Array(ref(CourseEvidenceExcludedSchema)),
      outcome: Type.Integer({ minimum: 1 }),
      reason: Type.Union([
        Type.Literal("shown"),
        Type.Literal("no-eligible-evidence"),
        Type.Literal("below-pass-mark"),
        Type.Literal("needs-own-words"),
        Type.Literal("own-words-window-policy"),
        Type.Literal("unresolved-evidence"),
      ]),
      score: Type.Unsafe<number | null>({ type: ["number", "null"] }),
      status: Type.Union([
        Type.Literal("shown"),
        Type.Literal("not-shown"),
        Type.Literal("unresolved"),
      ]),
      text: Type.String(),
      window: Type.Array(ref(CourseEvidenceAnswerSchema)),
    },
    { $id: "CourseEvidenceOutcome", additionalProperties: false }
  )
);
export const CourseEvidenceSchema = named(
  Type.Object(
    {
      kind: Type.Literal("formative"),
      outcomes: Type.Array(ref(CourseEvidenceOutcomeSchema)),
      passMark: Type.Literal(0.9),
      revision: Type.Integer({ minimum: 1 }),
      session: Id,
      status: Type.Union([
        Type.Literal("observed"),
        Type.Literal("unscored-legacy"),
      ]),
      unattributed: Type.Array(ref(CourseEvidenceExcludedSchema)),
    },
    { $id: "CourseEvidence", additionalProperties: false }
  )
);
export type CourseEvidenceWire = Static<typeof CourseEvidenceSchema>;

const CourseResultNoteSchema = named(
  Type.Object(
    { entryRef: Id, text: Type.String() },
    { $id: "CourseResultNote", additionalProperties: false }
  )
);
const CourseResultNoteOrNullSchema = named(
  Type.Unsafe<Static<typeof CourseResultNoteSchema> | null>({
    ...CourseResultNoteSchema,
    $id: "CourseResultNoteOrNull",
    type: ["null", "object"],
  })
);
// Inline allowed fields here so the durable result can validate without an OpenAPI registry.
const CourseResultOutcome = Type.Object(
  {
    ...CourseEvidenceOutcomeSchema.properties,
    excluded: Type.Array(
      Type.Object(CourseEvidenceExcludedSchema.properties, {
        additionalProperties: false,
      })
    ),
    window: Type.Array(
      Type.Object(CourseEvidenceAnswerSchema.properties, {
        additionalProperties: false,
      })
    ),
  },
  { additionalProperties: false }
);
export const CourseAttemptResultSchema = named(
  Type.Object(
    {
      ...CourseAttemptSummarySchema.properties,
      kind: Type.Literal("result"),
      misunderstandings: Type.Array(ref(CourseResultNoteSchema)),
      outcomes: Type.Array(ref(CourseEvidenceOutcomeSchema)),
      passMark: CourseEvidenceSchema.properties.passMark,
      status: CourseEvidenceSchema.properties.status,
      taught: Type.Array(ref(CourseResultNoteSchema)),
      tutorSummary: ref(CourseResultNoteOrNullSchema),
      unattributed: CourseEvidenceSchema.properties.unattributed,
    },
    { $id: "CourseAttemptResult", additionalProperties: false }
  )
);
const CourseResultNote = Type.Object(CourseResultNoteSchema.properties, {
  additionalProperties: false,
});
export const StoredCourseAttemptResultSchema = Type.Object(
  {
    ...CourseAttemptResultSchema.properties,
    misunderstandings: Type.Array(CourseResultNote),
    outcomes: Type.Array(CourseResultOutcome),
    taught: Type.Array(CourseResultNote),
    tutorSummary: Type.Union([Type.Null(), CourseResultNote]),
    unattributed: Type.Array(
      Type.Object(CourseEvidenceExcludedSchema.properties, {
        additionalProperties: false,
      })
    ),
  },
  { additionalProperties: false }
);
export type CourseAttemptResultWire = Static<typeof CourseAttemptResultSchema>;

export type CourseListWire = Static<typeof CourseListSchema>;
export type CoursePageWire = Static<typeof CoursePageSchema>;
export type CourseLessonWire = Static<typeof CourseLessonDetailSchema>;

export type CommandWire = Static<typeof CommandSchema>;
export type SnapshotWire = Static<typeof SnapshotSchema>;
export type HistoryItemWire = Static<typeof HistoryItemSchema>;
export type AllowedFoldersWire = Static<typeof AllowedFoldersSchema>;
export type ReceiptWire = Static<typeof ReceiptSchema>;
