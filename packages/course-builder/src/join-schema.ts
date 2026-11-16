import { type Static, Type } from "typebox";

const text = () => Type.String({ minLength: 1, pattern: "\\S" });
const object = <T extends Record<string, import("typebox").TSchema>>(
  fields: T
) => Type.Object(fields, { additionalProperties: false });
const ids = () => Type.Array(text(), { uniqueItems: true });
/** Operations, never rewritten lessons: code owns references and outcome wording. */
export const JoinSchema = object({
  attachments: Type.Array(object({ from: text(), reason: text(), to: text() })),
  gaps: Type.Array(text()),
  lessons: Type.Array(
    object({
      buildsOn: ids(),
      continues: Type.Union([Type.Null(), text()]),
      id: text(),
      part: text(),
    })
  ),
  moves: Type.Array(object({ after: text(), lesson: text(), reason: text() })),
  repeats: Type.Array(
    object({
      coverage: Type.Array(
        object({
          keptOutcome: Type.Integer({ minimum: 1 }),
          outcome: Type.Integer({ minimum: 1 }),
        }),
        { minItems: 1 }
      ),
      kept: text(),
      reason: text(),
      removed: text(),
    })
  ),
});
export type Joining = Static<typeof JoinSchema>;
export const JoinedSchema = object({
  at: text(),
  elapsedMs: Type.Number({ minimum: 0 }),
  fingerprint: text(),
  result: JoinSchema,
  run: text(),
  version: Type.Literal(1),
});
export type Joined = Static<typeof JoinedSchema>;
