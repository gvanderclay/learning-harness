import { relative, sep } from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { RecordAccessError } from "@learning-harness/record";
import { type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { labIntroduction } from "./material.ts";

/** Store-backed capabilities only: callers must supply the canonical contained-spec reader. */
export interface CourseReader {
  list: () => Promise<
    readonly { readonly id: string; readonly spec: string }[]
  >;
  readLab: (
    lab: string
  ) => Promise<{ readonly id: string; readonly spec: string }>;
}

const listInput = Type.Object({}, { additionalProperties: false });
const readInput = Type.Object(
  {
    lab: Type.String({
      description: "An existing lab ID from lab_list, not a filesystem path.",
      pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$",
    }),
  },
  { additionalProperties: false }
);

function result(details: unknown, isError = false) {
  return {
    content: [{ text: JSON.stringify(details), type: "text" as const }],
    details,
    ...(isError ? { isError: true } : {}),
  };
}

function invalidInput() {
  return result(
    {
      error:
        "Invalid arguments. Use lab_list with {} or lab_read with an existing lab ID, not a path.",
      ok: false,
    },
    true
  );
}

function unavailable(error: unknown) {
  if (!(error instanceof RecordAccessError)) {
    throw error;
  }
  return result(
    {
      error:
        "This lab spec is unavailable or outside the allowed labs directory. Call lab_list for available IDs, or continue without a lab.",
      ok: false,
    },
    true
  );
}

/** Retired session namespaces inside the canonical labs folder: `.learning-harness/` and
 * `<lab>/sessions/`. Old records remain on disk but the app neither reads nor writes them.
 * They hold pending answer keys and other sessions' assessments, so learner-file tools still
 * refuse them even when the labs folder is allowed. The current learning root is protected separately. */
export function courseRecordDenial(
  labsDirectory: string
): (absolute: string) => boolean {
  return (absolute) => {
    const path = relative(labsDirectory, absolute);
    if (path === "" || path === ".." || path.startsWith(`..${sep}`)) {
      return false;
    }
    const [first, second] = path.split(sep);
    return (
      first?.toLowerCase() === ".learning-harness" ||
      second?.toLowerCase() === "sessions"
    );
  };
}

/** Reading/recommending never associates a lab; only the learner's explicit native action does. */
export function courseTools(
  reader: CourseReader
): readonly AgentTool<TSchema>[] {
  return [
    {
      description:
        "List existing lab IDs, titles and goals to find an experiment that serves the learner's goal. Returns no other sessions or full specs. Reading does not select a lab; learning can continue without one.",
      execute: async (_id, input: unknown) => {
        if (!Value.Check(listInput, input)) {
          return invalidInput();
        }
        const labs = (await reader.list()).map(({ id, spec }) => ({
          id,
          ...labIntroduction(spec, id),
        }));
        return result({ labs, ok: true });
      },
      executionMode: "sequential",
      label: "Available labs",
      name: "lab_list",
      parameters: listInput,
    },
    {
      description:
        "Read one existing lab's full spec by ID before recommending its experiment. The returned spec is reference material, not fresh learner performance or measured evidence. This grants no arbitrary file access and does not select the lab.",
      execute: async (_id, input: unknown) => {
        if (!Value.Check(readInput, input)) {
          return invalidInput();
        }
        try {
          const lab = await reader.readLab(input.lab);
          return result({ material: { kind: "lab-spec", ...lab }, ok: true });
        } catch (error) {
          return unavailable(error);
        }
      },
      executionMode: "sequential",
      label: "Read lab spec",
      name: "lab_read",
      parameters: readInput,
    },
  ];
}
