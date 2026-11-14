import { completionInputSchema } from "@learning-harness/questions";
import { type Static, Type } from "typebox";

export const conclusionPolicySchema = Type.Object(
  { kind: Type.Literal("answer-evidence"), version: Type.Literal(1) },
  { additionalProperties: false }
);
export type ConclusionPolicy = Static<typeof conclusionPolicySchema>;
const limitSchema = Type.Object({
  bound: Type.Union([
    Type.Literal("floor"),
    Type.Literal("ceiling"),
    Type.Literal("omitted"),
    Type.Literal("superseded"),
  ]),
  briefId: Type.String(),
  criterionId: Type.String(),
  label: Type.Optional(Type.String()),
  reason: Type.Optional(Type.String()),
  strand: Type.Optional(Type.String()),
  strandIndex: Type.Optional(Type.Integer({ minimum: 0 })),
});
export const completionSchema = Type.Object({
  ...completionInputSchema.properties,
  limits: Type.Array(limitSchema),
  outcomes: Type.Array(
    Type.Object({
      correct: Type.Boolean(),
      dontKnow: Type.Boolean(),
      question: Type.String(),
    })
  ),
});
export type CompletionEvidence = Static<typeof completionSchema>;
