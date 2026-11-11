import { Type } from "typebox";
import type { CallRef, QuestionEntry } from "./index.ts";
import { questionIdentity } from "./index.ts";

/** Internal source-gap question (execution plan §4/§7): fixed single-select ask face. */
export const PROBE_SOURCE_GAP = "probe_source_gap";

export const sourceGapInputSchema = Type.Object({
  gapId: Type.String({ minLength: 1 }),
  targetRevision: Type.Integer({ minimum: 1 }),
});

export const GAP_VALUES = {
  generalPractice: "general-practice",
  lookAgain: "look-again",
  narrow: "narrow-or-stop",
  stop: "stop",
} as const;

export const GAP_OPTIONS = [
  { label: "I've added material — look again", value: GAP_VALUES.lookAgain },
  {
    label: "Use general practice for this scope, without source support",
    value: GAP_VALUES.generalPractice,
  },
  { label: "Narrow or change the goal", value: GAP_VALUES.narrow },
  { label: "Stop here", value: GAP_VALUES.stop },
] as const;

export function gapQuestionText(scope: string): string {
  return `I found no usable material for: ${scope}. How should I proceed?`;
}

/** Server-authored card: the model supplies only the saved gap identity. */
export function sourceGapQuestion(
  scope: string,
  source: CallRef,
  askedAt: number
): QuestionEntry {
  return {
    askedAt,
    face: {
      kind: "ask",
      multiSelect: false,
      options: GAP_OPTIONS.map((option) => ({ ...option })),
      text: gapQuestionText(scope),
    },
    id: questionIdentity(source),
    key: { kind: "ask" },
    source,
  };
}

/** Only an exact saved answer selecting general practice grants consent. */
export function generalPracticeConsent(answer: {
  readonly dontKnow?: boolean;
  readonly kind: string;
  readonly other?: string;
  readonly values?: readonly string[];
}): boolean {
  return (
    answer.kind === "ask" &&
    answer.dontKnow !== true &&
    (answer.other === undefined || answer.other.trim().length === 0) &&
    answer.values?.length === 1 &&
    answer.values[0] === GAP_VALUES.generalPractice
  );
}
