import { Type } from "typebox";

/** Private authoring only; no public QuestionFace or assessment extension. */
const reference = Type.String({
  maxLength: 1000,
  minLength: 1,
  pattern: "\\S",
});
export const completionInputSchema = Type.Object({
  briefId: reference,
  kind: Type.Union([Type.Literal("complete"), Type.Literal("partial")]),
  omittedCriteria: Type.Array(
    Type.Object({
      criterionId: Type.String({ maxLength: 64, minLength: 1, pattern: "\\S" }),
      reason: Type.String({ maxLength: 500, minLength: 1, pattern: "\\S" }),
    }),
    {
      description:
        "Only current criteria that appear in no strand row, each with a reason.",
      maxItems: 8,
    }
  ),
  partialChoice: Type.Optional(
    Type.String({
      description:
        "Omit it; the server resolves the latest saved fixed finish choice.",
      maxLength: 1000,
      minLength: 1,
      pattern: "\\S",
    })
  ),
  strands: Type.Array(
    Type.Object({
      ceiling: Type.Array(reference, {
        description:
          "qN handles of questions answered wrong or don't-know; [] is allowed for an unmeasured side when kind is partial.",
        maxItems: 24,
      }),
      criterionId: Type.String({ maxLength: 64, minLength: 1, pattern: "\\S" }),
      floor: Type.Array(reference, {
        description:
          "qN handles of questions answered correctly, not don't-know; [] is allowed for an unmeasured side when kind is partial.",
        maxItems: 24,
      }),
      strandIndex: Type.Integer({ minimum: 0 }),
    }),
    {
      description:
        "One row per assessment strand, each mapped to its current criterion.",
      maxItems: 24,
      minItems: 1,
    }
  ),
  targetRevision: Type.Integer({ minimum: 1 }),
  version: Type.Literal(1),
});
export const finishChoiceInputSchema = Type.Object({
  assessment: Type.Object({
    forLearner: Type.String(),
    strands: Type.Array(
      Type.Object({ assessment: Type.String(), strand: Type.String() }),
      { maxItems: 24, minItems: 1 }
    ),
    summary: Type.Optional(Type.String()),
  }),
  completion: completionInputSchema,
});
export const FINISH_OPTIONS = [
  { label: "Continue diagnosis", value: "continue" },
  { label: "Begin teaching with these limits", value: "begin-teaching" },
  { label: "Pause here", value: "pause" },
] as const;
