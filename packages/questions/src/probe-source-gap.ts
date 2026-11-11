import { Type } from "typebox";
import type { CallRef, QuestionEntry } from "./index.ts";
import { questionIdentity } from "./index.ts";

/** Internal source-gap question (execution plan §4/§7): fixed single-select ask face. */
export const PROBE_SOURCE_GAP = "probe_source_gap";

/**
 * Server-only gap presentation revision (repair plan §2c/§2d). A saved report without it keeps
 * the legacy face byte-for-byte; 2 selects the prepared-support copy. Any other value is
 * refused instead of falling back to a known face.
 */
export const GAP_PRESENTATION_REVISION = 2 as const;
export type GapPresentationRevision = typeof GAP_PRESENTATION_REVISION;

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

const GAP_LABELS = {
  generalPractice:
    "Use general practice for this scope, without source support",
  legacyLookAgain: "I've added material — look again",
  narrow: "Narrow or change the goal",
  preparedLookAgain: "Look again for supporting material",
  stop: "Stop here",
} as const;

function gapOptionsFor(revision: GapPresentationRevision | undefined) {
  const lookAgain =
    revision === GAP_PRESENTATION_REVISION
      ? GAP_LABELS.preparedLookAgain
      : GAP_LABELS.legacyLookAgain;
  return [
    { label: lookAgain, value: GAP_VALUES.lookAgain },
    {
      label: GAP_LABELS.generalPractice,
      value: GAP_VALUES.generalPractice,
    },
    { label: GAP_LABELS.narrow, value: GAP_VALUES.narrow },
    { label: GAP_LABELS.stop, value: GAP_VALUES.stop },
  ] as const;
}

/** The legacy face's options, unchanged for saved records and unversioned callers. */
export const GAP_OPTIONS = gapOptionsFor(undefined);

function checkedRevision(
  presentationRevision: number | undefined
): GapPresentationRevision | undefined {
  if (presentationRevision === undefined) {
    return undefined;
  }
  if (presentationRevision === GAP_PRESENTATION_REVISION) {
    return GAP_PRESENTATION_REVISION;
  }
  throw new Error(
    `Unknown source-gap presentation revision ${JSON.stringify(presentationRevision)}; no legacy or latest face is substituted.`
  );
}

function gapOptions(presentationRevision?: number) {
  return gapOptionsFor(checkedRevision(presentationRevision));
}

export function gapQuestionText(
  scope: string,
  presentationRevision?: number
): string {
  return checkedRevision(presentationRevision) === undefined
    ? `I found no usable material for: ${scope}. How should I proceed?`
    : `I haven't prepared source support for: ${scope}. How should I proceed?`;
}

/** Server-authored card: the model supplies only the saved gap identity. */
export function sourceGapQuestion(
  scope: string,
  source: CallRef,
  askedAt: number,
  presentationRevision?: number
): QuestionEntry {
  return {
    askedAt,
    face: {
      kind: "ask",
      multiSelect: false,
      options: gapOptions(presentationRevision).map((option) => ({
        ...option,
      })),
      text: gapQuestionText(scope, presentationRevision),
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
