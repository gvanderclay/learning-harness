import { type Static, Type } from "typebox";
import { JoinedSchema } from "./join-schema.ts";
import { DeliveredRangeSchema, ReferenceSchema } from "./references.ts";

const text = () => Type.String({ minLength: 1, pattern: "\\S" });
const strings = () => Type.Array(text());
const integer = () => Type.Integer({ minimum: 0 });
const object = <T extends Record<string, import("typebox").TSchema>>(
  fields: T
) => Type.Object(fields, { additionalProperties: false });
export const SizeSchema = object({
  bytes: integer(),
  tokens: integer(),
  words: integer(),
});
export const HeadingSchema = object({
  depth: integer(),
  end: Type.Integer({ minimum: 1 }),
  start: Type.Integer({ minimum: 1 }),
  title: text(),
});
export const FileSchema = object({
  archivePath: text(),
  hash: Type.String({ pattern: "^[a-f0-9]{64}$" }),
  headings: Type.Array(HeadingSchema),
  kind: Type.Union([
    Type.Literal("text"),
    Type.Literal("pdf"),
    Type.Literal("binary"),
  ]),
  lines: integer(),
  path: text(),
  size: SizeSchema,
});
export const SourceSchema = object({
  copied: integer(),
  copiedAt: text(),
  files: Type.Array(FileSchema),
  id: Type.String({ pattern: "^s-[a-f0-9]{20}$" }),
  original: text(),
  pdfReused: integer(),
  reused: integer(),
  skipped: Type.Array(object({ path: text(), reason: text() })),
  version: Type.Literal(1),
});
export const UnitSchema = object({
  end: Type.Integer({ minimum: 1 }),
  headings: Type.Array(HeadingSchema),
  id: text(),
  kind: Type.Union([Type.Literal("text"), Type.Literal("pdf")]),
  path: text(),
  size: SizeSchema,
  source: text(),
  start: Type.Integer({ minimum: 1 }),
  title: text(),
});
// A sentence without references is deliberately retained as the builder's own judgement.
export const SentenceSchema = object({
  references: Type.Array(ReferenceSchema),
  text: text(),
});
export const PlanSchema = object({
  backbone: object({ path: text(), reason: text(), source: text() }),
  chapters: Type.Array(object({ title: text(), units: strings() }), {
    minItems: 1,
  }),
  gaps: Type.Array(
    object({ found: text(), searched: strings(), topic: text() })
  ),
  leftOut: Type.Array(object({ reason: text(), unit: text() })),
  level: object({
    descriptionSource: text(),
    differences: Type.Array(SentenceSchema),
    milestones: Type.Array(
      object({
        id: text(),
        name: text(),
        sentences: Type.Array(SentenceSchema),
      }),
      { minItems: 1 }
    ),
    missing: strings(),
    searched: strings(),
    sentences: Type.Array(SentenceSchema, { minItems: 1 }),
    target: Type.String(),
  }),
  pagesToFetch: Type.Array(object({ reason: text(), url: text() })),
  reaches: object({ explanation: text(), milestone: text() }),
  revisionChanges: Type.Array(object({ section: text(), summary: text() })),
  scope: Type.Array(
    object({
      inScope: Type.Boolean(),
      part: text(),
      reason: text(),
      source: text(),
      units: strings(),
    }),
    { minItems: 1 }
  ),
});
export const SelectionSchema = object({
  id: text(),
  provider: text(),
  thinking: text(),
});
export const PricedModelSchema = object({
  images: Type.Optional(Type.Boolean()),
  input: Type.Number({ minimum: 0 }),
  output: Type.Number({ minimum: 0 }),
  planBilling: Type.Boolean(),
  priceAvailable: Type.Optional(Type.Boolean()),
  selection: SelectionSchema,
});
const cost = object({
  cacheRead: Type.Number(),
  cacheWrite: Type.Number(),
  input: Type.Number(),
  output: Type.Number(),
  total: Type.Number(),
  totalFromProvider: Type.Optional(Type.Boolean()),
});
const usage = object({
  cacheRead: Type.Number(),
  cacheWrite: Type.Number(),
  cacheWrite1h: Type.Optional(Type.Number()),
  cost,
  input: Type.Number(),
  output: Type.Number(),
  reasoning: Type.Optional(Type.Number()),
  totalTokens: Type.Number(),
});
export const CallSchema = object({
  at: text(),
  elapsedMs: Type.Optional(Type.Number({ minimum: 0 })),
  listPrice: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  model: SelectionSchema,
  run: text(),
  usage,
});
export const EstimateSchema = object({
  allowances: strings(),
  chapterCalls: Type.Optional(integer()),
  chapterMs: Type.Optional(integer()),
  dollars: Type.Number(),
  rows: Type.Array(
    object({
      dollars: Type.Number(),
      inputTokens: integer(),
      model: PricedModelSchema,
      outputTokens: integer(),
      role: text(),
    })
  ),
  tokens: integer(),
});
export const BuildSchema = object({
  approvedPlan: Type.Optional(PlanSchema),
  calls: Type.Array(CallSchema),
  chapters: Type.Optional(
    Type.Array(object({ chapter: Type.Integer({ minimum: 1 }), run: text() }))
  ),
  checkerImageNotice: Type.Optional(text()),
  course: text(),
  createdAt: text(),
  ended: Type.Optional(Type.Boolean()),
  estimate: Type.Optional(EstimateSchema),
  goal: text(),
  joined: Type.Optional(JoinedSchema),
  match: text(),
  models: object({
    chapters: PricedModelSchema,
    checker: PricedModelSchema,
    planning: PricedModelSchema,
  }),
  opened: Type.Array(text()),
  originals: strings(),
  plan: Type.Optional(PlanSchema),
  reads: Type.Array(DeliveredRangeSchema),
  round: integer(),
  searches: strings(),
  skippedChapters: Type.Optional(
    Type.Array(
      object({ chapter: Type.Integer({ minimum: 1 }), reason: text() })
    )
  ),
  sources: Type.Array(SourceSchema),
  stage: Type.Union([
    Type.Literal("copied"),
    Type.Literal("outlining"),
    Type.Literal("stopped"),
    Type.Literal("approved"),
  ]),
  stopText: Type.Optional(Type.String()),
  units: Type.Array(UnitSchema),
  version: Type.Literal(1),
});
export type Source = Static<typeof SourceSchema>;
export type ArchiveFile = Static<typeof FileSchema>;
export type Unit = Static<typeof UnitSchema>;
export type Plan = Static<typeof PlanSchema>;
export type Sentence = Static<typeof SentenceSchema>;
export type Build = Static<typeof BuildSchema>;
export type PricedModel = Static<typeof PricedModelSchema>;
export type Estimate = Static<typeof EstimateSchema>;
