import { type Static, Type } from "typebox";
import { ReferenceSchema } from "./references.ts";
import { SelectionSchema } from "./schema.ts";

const text = () => Type.String({ minLength: 1, pattern: "\\S" });
const object = <T extends Record<string, import("typebox").TSchema>>(
  fields: T
) => Type.Object(fields, { additionalProperties: false });
const origin = Type.Union([Type.Literal("source"), Type.Literal("builder")]);
const attributed = () => object({ origin, text: text() });
const index = () => Type.Integer({ minimum: 1 });
export const LessonSchema = object({
  goal: attributed(),
  goodPerformance: Type.Union([
    Type.Null(),
    object({ sentence: index(), text: text() }),
  ]),
  lab: Type.Union([
    object({ reason: text(), type: Type.Literal("none") }),
    object({
      build: text(),
      continues: Type.Union([Type.Null(), index()]),
      from: text(),
      measure: text(),
      origin,
      outcomes: Type.Array(index(), { minItems: 1, uniqueItems: true }),
      type: Type.Literal("lab"),
    }),
  ]),
  milestone: object({ id: text(), origin }),
  outcomes: Type.Array(attributed(), { minItems: 1 }),
  references: Type.Array(ReferenceSchema, { minItems: 1 }),
  title: attributed(),
});
export const ChapterDraftSchema = object({
  leftOut: Type.Array(object({ reason: text(), unit: text() })),
  lessons: Type.Array(LessonSchema),
});
export const ReplacementsSchema = object({
  replacements: Type.Array(object({ lesson: LessonSchema, number: index() }), {
    minItems: 1,
  }),
});
export const ImageCoverageSchema = object({
  dpi: index(),
  maxBytes: index(),
  maxPerRequest: index(),
  pages: Type.Array(
    object({
      bytes: Type.Integer({ minimum: 0 }),
      checker: text(),
      page: index(),
      path: text(),
      source: text(),
      writer: text(),
    })
  ),
});
export const VerdictSchema = object({
  lab: object({ reason: text(), showsOutcomes: Type.Boolean() }),
  outcomes: Type.Array(object({ reason: text(), taught: Type.Boolean() })),
});
const AttemptSchema = object({ lesson: LessonSchema, verdict: VerdictSchema });
export const ChapterSchema = object({
  builtAt: text(),
  calls: Type.Array(text()),
  chapter: index(),
  checker: SelectionSchema,
  elapsedMs: Type.Number({ minimum: 0 }),
  images: Type.Optional(ImageCoverageSchema),
  leftOut: ChapterDraftSchema.properties.leftOut,
  lessons: Type.Array(
    object({
      attempts: Type.Array(AttemptSchema, { minItems: 1 }),
      failedCheck: Type.Union([Type.Null(), text()]),
      lesson: LessonSchema,
    })
  ),
  model: SelectionSchema,
  run: text(),
  title: text(),
  version: Type.Literal(1),
});
export type Lesson = Static<typeof LessonSchema>;
export type ChapterDraft = Static<typeof ChapterDraftSchema>;
export type Verdict = Static<typeof VerdictSchema>;
export type Chapter = Static<typeof ChapterSchema>;
