import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { RecordFileError } from "./index.ts";

const claimFileSchema = Type.Object(
  {
    build: Type.String({ pattern: "^[0-9a-f]{64}$" }),
    course: Type.String(),
    lessons: Type.Array(Type.String({ pattern: "^c[0-9]+-l[0-9]+$" })),
    version: Type.Literal(1),
  },
  { additionalProperties: false }
);

export type CourseClaims = Static<typeof claimFileSchema>;

export function decodeCourseClaims(course: string, text: string): CourseClaims {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new RecordFileError("The course claims file is not JSON.", {
      cause: error,
    });
  }
  return checkedCourseClaims(course, raw);
}

export function checkedCourseClaims(
  course: string,
  raw: unknown
): CourseClaims {
  if (
    !Value.Check(claimFileSchema, raw) ||
    raw.course !== course ||
    new Set(raw.lessons).size !== raw.lessons.length
  ) {
    throw new RecordFileError("The course claims file is inconsistent.");
  }
  return raw;
}
