import type {
  AgentTool,
  AgentToolResult,
  FinishTurn,
} from "@earendil-works/pi-agent-core";
import type { ToolCall } from "@earendil-works/pi-ai";
import type { TSchema } from "typebox";

export type Mechanics = "choice" | "recall";
export type QuestionToolName = "probe" | "recall" | "ask_user_question";
export type QuestionId = string & { readonly questionId: unique symbol };
export interface CallRef {
  readonly assistantId: string;
  readonly ordinal: number;
}
/** Graded options carry no description (LearnHarness question-core.ts graded schema); ask options may. */
export interface GradedOption {
  readonly label: string;
  readonly value: string;
}
export interface AskOption extends GradedOption {
  readonly description?: string;
}

/**
 * What the learner may see before answering. The wire projection takes only this half,
 * so leaking a solution needs a visible `.key` read (graft from candidate 1).
 */
export type QuestionFace =
  | {
      readonly kind: "probe";
      readonly text: string;
      readonly details?: string;
      readonly options: readonly GradedOption[];
      readonly multiSelect: boolean;
    }
  | {
      readonly kind: "recall";
      readonly text: string;
      readonly details?: string;
    }
  | {
      readonly kind: "ask";
      readonly text: string;
      readonly details?: string;
      readonly options: readonly AskOption[];
      readonly multiSelect: boolean;
    };
/** The hidden half. Revealed only through reveal() after a saved non-skipped answer. */
export type AnswerKey =
  | {
      readonly kind: "probe";
      readonly correctValues: readonly string[];
      readonly explanation: string;
    }
  | { readonly kind: "recall"; readonly committedAnswer: string }
  | { readonly kind: "ask" };

/** Separate entry, owned by its assistant envelope. Never a global mutable index. face.kind === key.kind. */
export interface QuestionEntry {
  readonly askedAt: number;
  readonly face: QuestionFace;
  readonly id: QuestionId;
  readonly key: AnswerKey;
  readonly source: CallRef;
}

/** A lenient submission is not a verdict. Confidence is validated as a finite number at ingress. */
export type AnswerInput =
  | { readonly kind: "skip" }
  | {
      readonly kind: "submit";
      readonly values?: readonly string[];
      readonly dontKnow?: boolean;
      readonly text?: string;
      readonly other?: string;
      readonly confidence?: number;
      readonly thinking?: string;
      readonly thinkingWhileReading?: string;
    };
interface AnswerBase {
  readonly answeredAt: number;
  readonly thinking?: string;
  readonly thinkingWhileReading?: string;
}
export type LearnerAnswer =
  | { readonly kind: "skipped"; readonly answeredAt: number }
  | (AnswerBase & {
      readonly kind: "probe";
      readonly values: readonly string[];
      readonly dontKnow: boolean;
      readonly confidence?: number;
      readonly correct: boolean;
    })
  | (AnswerBase & { readonly kind: "recall"; readonly text: string })
  | (AnswerBase & {
      readonly kind: "ask";
      readonly values: readonly string[];
      readonly text?: string;
      readonly other?: string;
    });

export type Reveal =
  | {
      readonly kind: "probe";
      readonly correctValues: readonly string[];
      readonly explanation: string;
    }
  | { readonly kind: "recall"; readonly committedAnswer: string }
  | { readonly kind: "none" };

/** These three schemas copy LearnHarness question-core.ts. Probe has no nodeId/type. */
export function authoringSchema(name: QuestionToolName): TSchema {
  throw new Error("not implemented");
}
export function isQuestionTool(name: string): name is QuestionToolName {
  throw new Error("not implemented");
}

/**
 * One pipeline for Agent prepareArguments, message_end entries and recovery:
 * prepareQuestionArguments -> healEncodedArguments -> schema validation ->
 * cross-field refinements -> normalize -> value-key exact match before debris stripping ->
 * seeded shuffle. Never strip free-text punctuation.
 * Invalid/unknown calls return problems, not a partially usable card.
 */
export function questionFromCall(
  call: ToolCall,
  source: CallRef,
  askedAt: number
):
  | { readonly kind: "valid"; readonly entry: QuestionEntry }
  | { readonly kind: "invalid"; readonly problems: readonly string[] } {
  throw new Error("not implemented");
}

/** Unknown values ignored, recognized values retained with don't-know, missing confidence accepted.
 * Don't-know grades wrong and drops confidence; otherwise clamp+round confidence to 0...100.
 * Preserve LearnHarness duplicate-selection behavior; do not silently add new dedup rules.
 */
export function answer(
  entry: QuestionEntry,
  input: AnswerInput,
  now: number
): LearnerAnswer {
  throw new Error("not implemented");
}
export function reveal(entry: QuestionEntry, answer: LearnerAnswer): Reveal {
  throw new Error("not implemented");
}
/** Only learner-added information. Recall commitment remains in the preceding call. */
export function compactForModel(answer: LearnerAnswer): string {
  throw new Error("not implemented");
}

/** Placeholder is a loop device, never a durable answer. */
export interface QuestionPlaceholder {
  readonly kind: "question-placeholder";
}
export function placeholder(): AgentToolResult<QuestionPlaceholder> {
  throw new Error("not implemented");
}
/** Arm one graded mechanic plus ask. Copy descriptions and example from LearnHarness tools.ts. */
export function questionTools(
  mechanics: Mechanics
): readonly AgentTool<TSchema, QuestionPlaceholder>[] {
  throw new Error("not implemented");
}
/** End iff batch contains question(s) and none of its question results is an error. */
export function questionStopper(): FinishTurn {
  throw new Error("not implemented");
}
