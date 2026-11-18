import type { Mechanics } from "@learning-harness/questions";
import { Value } from "typebox/value";
import type { Compaction } from "./compaction.ts";
import {
  type CommandReceipt,
  type QueuedSteer,
  RecordFileError,
  type SessionId,
  type TeacherHandoff,
  type TranscriptEntry,
  type TurnState,
} from "./index.ts";
import { fileProblems } from "./invariants.ts";
import { fileSchema, versioned } from "./schema.ts";

export interface SessionFile {
  readonly association?: {
    readonly lab: string;
    readonly spec: string;
    readonly materialEntryId: string;
  };
  readonly commands: readonly {
    readonly receipt: CommandReceipt;
    readonly fingerprint: string;
  }[];
  readonly compactions?: readonly Compaction[];
  /** Stamped at creation; absent means the historical request layout. */
  readonly contextLayout?: {
    readonly kind: "event-anchored";
    readonly version: 1;
  };
  readonly courseBuild?: string;
  readonly courseChainStart?: number;
  readonly courseEvidencePolicy?: import("./course-evidence.ts").CourseEvidencePolicy;
  readonly courseSeal?: import("./course-attempt.ts").SealedCourseAttempt;
  readonly createdAt: number;
  readonly createId: string;
  readonly entries: readonly TranscriptEntry[];
  readonly id: SessionId;
  readonly kind: "learning" | "practice";
  readonly mechanics: Mechanics;
  readonly practice?: import("./practice.ts").PracticeMaterial;
  readonly probeConclusionPolicy?: import("./probe-conclusion-schema.ts").ConclusionPolicy;
  readonly probePolicy?: {
    readonly kind: "source-grounded";
    readonly version: 1;
  };
  readonly queuedSteers?: readonly QueuedSteer[];
  readonly revision: number;
  readonly teacherHandoff?: TeacherHandoff;
  readonly turn: TurnState;
  readonly updatedAt: number;
  readonly version: 2;
}

export function decodeFile(value: unknown): SessionFile {
  return decode(value, false);
}

/** Store-only recognition of an interrupted final card save. Adoption still
 * repairs and strictly decodes the result before writing it. */
export function decodeForRecovery(value: unknown): SessionFile {
  return decode(value, true);
}

function decode(value: unknown, allowMissingFinalCards: boolean): SessionFile {
  if (Value.Check(versioned, value) && value.version !== 2) {
    throw new RecordFileError(
      `Session record version ${JSON.stringify(value.version)} is not supported.`,
      undefined,
      "unsupported-record"
    );
  }
  if (!Value.Check(fileSchema, value)) {
    const problems = Value.Errors(fileSchema, value)
      .slice(0, 3)
      .map((error) => `${error.instancePath || "/"} ${error.message}`);
    throw new RecordFileError(
      `Session record is malformed: ${problems.join("; ")}`
    );
  }
  const problems = fileProblems(
    value,
    allowMissingFinalCards && !value.courseSeal
  );
  if (problems.length > 0) {
    throw new RecordFileError(
      `Session record is inconsistent: ${problems.join("; ")}`
    );
  }
  return value;
}
