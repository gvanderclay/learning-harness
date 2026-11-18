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
  ordinal: number,
  namespace?: string
): string {
  const owner =
    namespace === undefined ? course : `${course}:epoch:${namespace}`;
  return `course:${owner}:lesson:${lesson}:attempt:${ordinal}`;
}

const namespacePattern = /^[0-9a-f]{64}$/u;

export function courseAttemptNamespace(createId: string): string | undefined {
  const [, , , value] = createId.split(":");
  return value && namespacePattern.test(value) ? value : undefined;
}

function attemptOrdinal(
  createId: string,
  packet: LessonPacket
): number | undefined {
  const number = Number(createId.split(":").at(-1));
  return Number.isSafeInteger(number) &&
    number > 0 &&
    createId ===
      attemptCreateId(
        packet.course,
        packet.lesson,
        number,
        courseAttemptNamespace(createId)
      )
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
interface CourseAttemptPosition {
  readonly build?: string;
  /** The first storage ordinal in this build's chain. */
  readonly chainStart: number;
  /** Contiguous across builds; used for storage identity and dated history. */
  readonly ordinal: number;
}

export interface CourseAttempt extends CourseAttemptPosition {
  /** Display number, relative to the start of the build's chain. */
  readonly number: number;
  readonly seal?: SealedCourseAttempt;
}

export function followsCourseAttempt(
  current: CourseAttemptPosition,
  previous: CourseAttemptPosition | undefined
): boolean {
  if (!previous) {
    return current.ordinal === 1 && current.chainStart === 1;
  }
  return (
    current.ordinal === previous.ordinal + 1 &&
    (current.chainStart === previous.chainStart
      ? // A pre-build-stamp attempt 1 may be the first predecessor in an existing chain.
        previous.build === undefined || current.build === previous.build
      : current.chainStart === current.ordinal &&
        current.build !== previous.build)
  );
}

export function courseAttempt(
  file: SessionFile,
  packet: LessonPacket
): CourseAttempt | undefined {
  const ordinal = attemptOrdinal(file.createId, packet);
  const chainStart = file.courseChainStart ?? 1;
  if (
    !ordinal ||
    chainStart > ordinal ||
    !Number.isSafeInteger(chainStart) ||
    (ordinal > 1 && !(file.courseBuild && file.courseEvidencePolicy))
  ) {
    return;
  }
  return {
    ...(file.courseBuild === undefined ? {} : { build: file.courseBuild }),
    ...(file.courseSeal ? { seal: file.courseSeal } : {}),
    chainStart,
    number: ordinal - chainStart + 1,
    ordinal,
  };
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
    return seal || file.courseBuild || file.courseChainStart !== undefined
      ? "attempt data requires a course lesson"
      : undefined;
  }
  const attempt = courseAttempt(file, packet);
  if (!attempt) {
    return "invalid course attempt identity";
  }
  return seal &&
    (file.turn.kind === "unfinished" ||
      file.revision !== seal.expectedRevision + 1 ||
      !matchesSeal(file, packet, attempt.number, seal.result))
    ? "invalid sealed course attempt"
    : undefined;
}
