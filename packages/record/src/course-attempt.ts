import {
  type CourseAttemptResultWire,
  StoredCourseAttemptResultSchema,
} from "@learning-harness/contract";
import { type Static, Type } from "typebox";
import type { SessionFile } from "./file.ts";
import type { LessonPacket } from "./lesson.ts";

export function attemptCreateId(
  course: string,
  lesson: string,
  attempt: number
): string {
  return `course:${course}:lesson:${lesson}:attempt:${attempt}`;
}

export function attemptNumber(
  createId: string,
  packet: LessonPacket
): number | undefined {
  const number = Number(createId.split(":").at(-1));
  return Number.isSafeInteger(number) &&
    number > 0 &&
    createId === attemptCreateId(packet.course, packet.lesson, number)
    ? number
    : undefined;
}

export const courseSealSchema = Type.Object(
  {
    expectedRevision: Type.Integer({ minimum: 1 }),
    result: StoredCourseAttemptResultSchema,
    version: Type.Literal(1),
  },
  { additionalProperties: false }
);
export type SealedCourseAttempt = Static<typeof courseSealSchema>;
export interface CourseAttempt {
  readonly build?: string;
  readonly number: number;
  readonly seal?: SealedCourseAttempt;
}

function matchesSeal(
  file: SessionFile,
  packet: LessonPacket,
  number: number,
  result: CourseAttemptResultWire
): boolean {
  return (
    result.session === file.id &&
    result.attempt === number &&
    result.finishedAt === file.updatedAt &&
    result.finishedAt >= file.createdAt &&
    result.status ===
      (file.courseEvidencePolicy ? "observed" : "unscored-legacy") &&
    result.outcomes.length === packet.outcomes.length &&
    result.outcomes.every(
      (outcome, index) =>
        outcome.outcome === index + 1 && outcome.text === packet.outcomes[index]
    ) &&
    result.state ===
      (result.outcomes.length > 0 &&
      result.outcomes.every((outcome) => outcome.status === "shown")
        ? "done"
        : "finished-with-gaps")
  );
}

export function courseAttemptProblem(
  file: SessionFile,
  packet: LessonPacket | undefined
): string | undefined {
  const seal = file.courseSeal;
  if (!packet) {
    return seal || file.courseBuild
      ? "attempt data requires a course lesson"
      : undefined;
  }
  const number = attemptNumber(file.createId, packet);
  if (
    !number ||
    (number > 1 && !(file.courseBuild && file.courseEvidencePolicy))
  ) {
    return "invalid course attempt identity";
  }
  return seal &&
    (file.turn.kind === "unfinished" ||
      file.revision !== seal.expectedRevision + 1 ||
      !matchesSeal(file, packet, number, seal.result))
    ? "invalid sealed course attempt"
    : undefined;
}
