import type { AgentTool, FinishTurn } from "@earendil-works/pi-agent-core";
import type { Message } from "@earendil-works/pi-ai";
import type { CallRef, Mechanics } from "@learning-harness/questions";
import type {
  ProbeAssessment,
  ProbeConcluded,
  ProbeRefusalDetails,
  ProbeSuccessDetails,
  RecordView,
} from "@learning-harness/record";
import type { TSchema } from "typebox";

export type SlicePhase =
  | { readonly kind: "probe" }
  | {
      readonly kind: "plan";
      readonly agent: "teacher";
      readonly conclusion: ProbeConcluded;
    };
/** Fold EXPLICIT saved events, not success-looking arbitrary tool results or stored phase columns. */
export function phase(view: RecordView): SlicePhase {
  throw new Error("not implemented");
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
/** Pure order: shared base, sorted numbered phase fragments, sorted shared appendix, --- separators. */
export function compose(parts: PromptParts): string {
  throw new Error("not implemented");
}
/** Read copied source files. Missing required fragment fails startup; never use a smaller fallback prompt. */
export async function loadProbePrompt(directory: string): Promise<string> {
  throw new Error("not implemented");
}

export interface ProbeGate {
  readonly conclusion: ProbeConcluded | null;
  readonly pendingQuestions: number;
  readonly source: CallRef;
}
/** Schema copied from LearnHarness contracts/probe.ts; derive TS input from it, no parallel handwritten schema. */
export function probeDoneSchema(): TSchema {
  throw new Error("not implemented");
}
export interface ProbeDoneInput {
  readonly assessment: ProbeAssessment;
}
/** Pure, deterministic decision. Refusal is non-error ok:false; malformed input is an authoring error earlier. */
export function conclude(
  input: ProbeDoneInput,
  gate: ProbeGate
): ProbeSuccessDetails | ProbeRefusalDetails {
  throw new Error("not implemented");
}
export function probeDoneTool(
  readGate: (rawToolCallId: string) => ProbeGate
): AgentTool<TSchema, ProbeSuccessDetails | ProbeRefusalDetails> {
  throw new Error("not implemented");
}
export interface ProbeTurn {
  readonly finishTurn: FinishTurn;
  readonly kind: "probe";
  readonly systemPrompt: string;
  readonly tools: readonly AgentTool<TSchema>[];
}
/** Owns the actual phase registry, so Session never hand-syncs another name list. */
export function probeTurn(
  prompt: string,
  mechanics: Mechanics,
  readGate: (id: string) => ProbeGate
): ProbeTurn {
  throw new Error("not implemented");
}

/** Drop record envelope metadata; preserve whole non-system transcript.
 * ProbeHandoff becomes a user-role message with its STORED content and saved timestamp.
 * The current HANDOFF_TEXT constant is used only when creating a new marker.
 * No global missing-result synthesis: durable repair owns interruptions.
 */
export function projectHistory(view: RecordView): readonly Message[] {
  throw new Error("not implemented");
}
export interface TeacherHandoff {
  readonly conclusion: ProbeConcluded;
  readonly markerId: string;
  readonly messages: readonly Message[];
  readonly phase: "plan";
  readonly target: "teacher";
}
/** Materialize teacher input only after prober settled/recovered and marker committed. No teacher run yet. */
export function teacherHandoff(view: RecordView): TeacherHandoff | null {
  throw new Error("not implemented");
}
