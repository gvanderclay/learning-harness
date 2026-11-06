import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentTool, FinishTurn } from "@earendil-works/pi-agent-core";
import type { Message } from "@earendil-works/pi-ai";
import {
  type CallRef,
  type Mechanics,
  questionStopper,
  questionTools,
} from "@learning-harness/questions";
import type {
  ProbeAssessment,
  ProbeConcluded,
  ProbeRefusalDetails,
  ProbeSuccessDetails,
  RecordView,
} from "@learning-harness/record";
import { type TSchema, Type } from "typebox";
import { Value } from "typebox/value";

export type SlicePhase =
  | { readonly kind: "probe" }
  | {
      readonly kind: "plan";
      readonly agent: "teacher";
      readonly conclusion: ProbeConcluded;
    };

export function phase(view: RecordView): SlicePhase {
  return view.phaseEvents.reduce<SlicePhase>(
    (current, conclusion) =>
      current.kind === "probe"
        ? { agent: "teacher", conclusion, kind: "plan" }
        : current,
    { kind: "probe" }
  );
}

export interface PromptParts {
  readonly base: string;
  readonly numberedPhase: readonly {
    readonly name: string;
    readonly text: string;
  }[];
  readonly numberedShared: readonly {
    readonly name: string;
    readonly text: string;
  }[];
}

const FRAGMENT = /^\d+-[\w.-]+\.md$/u;
const REQUIRED_PHASE = ["10-probe-doctrine.md"];
const REQUIRED_SHARED = [
  "10-voice.md",
  "15-accuracy.md",
  "16-mental-model.md",
  "20-question-tools.md",
  "25-confidence.md",
  "30-learner-files.md",
  "40-formatting.md",
];

export function compose(parts: PromptParts): string {
  const ordered = (fragments: PromptParts["numberedPhase"]) =>
    fragments
      .filter(({ name }) => FRAGMENT.test(name))
      .toSorted((left, right) => {
        if (left.name === right.name) {
          return 0;
        }
        return left.name < right.name ? -1 : 1;
      })
      .map(({ text }) => text);
  return [
    parts.base,
    ...ordered(parts.numberedPhase),
    ...ordered(parts.numberedShared),
  ]
    .map((text) => text.trim())
    .filter(Boolean)
    .join("\n\n---\n\n");
}

async function readFragments(
  directory: string,
  required: readonly string[]
): Promise<PromptParts["numberedPhase"]> {
  const names = await readdir(directory);
  for (const name of required) {
    if (!names.includes(name)) {
      throw new Error(
        `Missing required prompt fragment: ${join(directory, name)}`
      );
    }
  }
  return await Promise.all(
    names
      .filter((name) => FRAGMENT.test(name))
      .map(async (name) => ({
        name,
        text: await readFile(join(directory, name), "utf8"),
      }))
  );
}

export async function loadProbePrompt(directory: string): Promise<string> {
  const [base, numberedPhase, numberedShared] = await Promise.all([
    readFile(join(directory, "system-prompt.md"), "utf8"),
    readFragments(join(directory, "prober"), REQUIRED_PHASE),
    readFragments(join(directory, "shared"), REQUIRED_SHARED),
  ]);
  return compose({ base, numberedPhase, numberedShared });
}

/** New learning retains the same base/doctrine appendix, replacing only bounded material access. */
export async function loadLearningProbePrompt(
  directory: string
): Promise<string> {
  const [base, numberedPhase, shared, material] = await Promise.all([
    readFile(join(directory, "system-prompt.md"), "utf8"),
    readFragments(join(directory, "learning-prober"), REQUIRED_PHASE),
    readFragments(join(directory, "shared"), REQUIRED_SHARED),
    readFile(join(directory, "learning-shared", "30-learner-files.md"), "utf8"),
  ]);
  const numberedShared = shared.map((fragment) =>
    fragment.name === "30-learner-files.md"
      ? { ...fragment, text: material }
      : fragment
  );
  return compose({ base, numberedPhase, numberedShared });
}

export interface ProbeGate {
  readonly conclusion: ProbeConcluded | null;
  readonly pendingQuestions: number;
  readonly source: CallRef;
}

const probeDoneInputSchema = Type.Object({
  assessment: Type.Object(
    {
      strands: Type.Array(
        Type.Object({
          strand: Type.String({
            description:
              "The dependency strand (e.g. 'the derivative as a limit') — a name the plan can hang a node on.",
          }),
          assessment: Type.String({
            description:
              "Where his edge sits on this strand: the floor (what he reliably gets right), the ceiling (where it runs out), " +
              "misconceptions found, and what the lesson should build from.",
          }),
        }),
        {
          minItems: 1,
          description:
            "Every strand the planned lesson will depend on, each with your read of his edge on it.",
        }
      ),
      summary: Type.Optional(
        Type.String({
          description:
            "Optional overall synthesis: his apparent goal and where the teaching should enter.",
        })
      ),
    },
    { description: "The learner assessment — the probe's distilled output." }
  ),
});

export function probeDoneSchema(): TSchema {
  return probeDoneInputSchema;
}

export interface ProbeDoneInput {
  readonly assessment: ProbeAssessment;
}

export function conclude(
  input: ProbeDoneInput,
  gate: ProbeGate
): ProbeSuccessDetails | ProbeRefusalDetails {
  if (gate.pendingQuestions > 0) {
    return {
      ok: false,
      error:
        "A question is still open — resolve it (or let him answer) before concluding the probe. " +
        "probe_done only fires with no question outstanding.",
    };
  }
  if (gate.conclusion) {
    return {
      ok: false,
      error: "The probe is already concluded — probe_done fires exactly once.",
    };
  }
  return {
    event: {
      assessment: input.assessment,
      id: JSON.stringify([
        "probe-concluded",
        gate.source.assistantId,
        gate.source.ordinal,
      ]),
      source: gate.source,
      type: "probe-concluded",
    },
    ok: true,
  };
}

const PROBE_DONE_ACK_TEXT =
  "Assessment recorded — it is saved and shown read-only to the learner. Say your closing sentence and end your turn; this probe-only session stops here, without planning or teaching.";

export function probeDoneTool(
  readGate: (rawToolCallId: string) => ProbeGate
): AgentTool<TSchema, ProbeSuccessDetails | ProbeRefusalDetails> {
  return {
    description:
      "Conclude the probing phase with a saved, read-only assessment. Call this ONCE, when the probe is " +
      "complete: every strand the lesson depends on is bracketed (a floor he reliably gets right AND a " +
      "ceiling where it runs out), and his learning goal is concrete. The input IS the learner assessment — " +
      "one strand per dependency the lesson will rest on, with your read of where his edge sits on it " +
      "(floor, ceiling, misconceptions, what to build from). It is saved and shown read-only to the learner " +
      "as the stopping point for this probe-only session, without planning or teaching. Refused while a question is still open, and after " +
      "the probe is already concluded. After it succeeds, say your closing sentence and end your turn.",
    execute: (toolCallId, input: unknown) => {
      if (!Value.Check(probeDoneInputSchema, input)) {
        const error = `Invalid tool input for tool "probe_done":\n${Value.Errors(
          probeDoneInputSchema,
          input
        )
          .map((problem) => `- ${problem.message}`)
          .join("\n")}`;
        return Promise.resolve({
          content: [{ text: error, type: "text" }],
          details: { error, ok: false },
          isError: true,
        });
      }
      const details = conclude(input, readGate(toolCallId));
      return Promise.resolve({
        content: [
          {
            text: details.ok ? PROBE_DONE_ACK_TEXT : JSON.stringify(details),
            type: "text",
          },
        ],
        details,
      });
    },
    executionMode: "sequential",
    label: "probe_done",
    name: "probe_done",
    parameters: probeDoneSchema(),
  };
}

export interface ProbeTurn {
  readonly finishTurn: FinishTurn;
  readonly kind: "probe";
  readonly systemPrompt: string;
  readonly tools: readonly AgentTool<TSchema>[];
}

export function probeTurn(
  prompt: string,
  mechanics: Mechanics,
  readGate: (id: string) => ProbeGate
): ProbeTurn {
  return {
    finishTurn: questionStopper(),
    kind: "probe",
    systemPrompt: prompt,
    tools: [...questionTools(mechanics), probeDoneTool(readGate)],
  };
}

export function projectHistory(view: RecordView): readonly Message[] {
  return view.entries.map((entry): Message => {
    switch (entry.kind) {
      case "user":
      case "assistant":
      case "tool":
        return entry.message;
      case "probe-handoff":
        return {
          content: [{ text: entry.content, type: "text" }],
          role: "user",
          timestamp: entry.timestamp,
        };
      default: {
        const exhaustive: never = entry;
        return exhaustive;
      }
    }
  });
}

export interface TeacherHandoff {
  readonly conclusion: ProbeConcluded;
  readonly markerId: string;
  readonly messages: readonly Message[];
  readonly phase: "plan";
  readonly target: "teacher";
}

export function teacherHandoff(view: RecordView): TeacherHandoff | null {
  const current = phase(view);
  if (current.kind !== "plan" || view.turn.kind === "unfinished") {
    return null;
  }
  const marker = view.entries.find(
    (entry) =>
      entry.kind === "probe-handoff" &&
      entry.conclusionId === current.conclusion.id
  );
  if (!marker) {
    return null;
  }
  return {
    conclusion: current.conclusion,
    markerId: marker.id,
    messages: projectHistory(view),
    phase: "plan",
    target: "teacher",
  };
}
