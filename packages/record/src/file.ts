import type { Mechanics } from "@learning-harness/questions";
import { Value } from "typebox/value";
import type {
  CommandReceipt,
  SessionId,
  TranscriptEntry,
  TurnState,
} from "./index.ts";
import { fileProblems } from "./invariants.ts";
import { fileSchema, versioned } from "./schema.ts";

export interface SessionFileV1 {
  readonly commands: readonly {
    readonly receipt: CommandReceipt;
    readonly fingerprint: string;
  }[];
  readonly createdAt: number;
  readonly createId: string;
  readonly entries: readonly TranscriptEntry[];
  readonly id: SessionId;
  readonly lab: string;
  readonly mechanics: Mechanics;
  readonly revision: number;
  readonly turn: TurnState;
  readonly updatedAt: number;
  readonly version: 1;
}

export class RecordFileError extends Error {}

/** Rejects future, malformed and inconsistent files; never substitutes an empty session. */
export function decodeFile(value: unknown): SessionFileV1 {
  if (Value.Check(versioned, value) && value.version !== 1) {
    throw new RecordFileError(
      `Session record version ${JSON.stringify(value.version)} is not supported.`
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
  const problems = fileProblems(value);
  if (problems.length > 0) {
    throw new RecordFileError(
      `Session record is inconsistent: ${problems.join("; ")}`
    );
  }
  return value;
}

export function createdFile(input: {
  readonly content: string;
  readonly createId: string;
  readonly id: SessionId;
  readonly lab: string;
  readonly mechanics: Mechanics;
  readonly now: number;
}): SessionFileV1 {
  return {
    commands: [],
    createdAt: input.now,
    createId: input.createId,
    entries: [
      {
        id: "lab-material",
        kind: "user",
        message: { content: input.content, role: "user", timestamp: input.now },
        origin: "lab-material",
      },
    ],
    id: input.id,
    lab: input.lab,
    mechanics: input.mechanics,
    revision: 1,
    turn: { kind: "none" },
    updatedAt: input.now,
    version: 1,
  };
}
