/**
 * One outcome's course-evidence score.
 *
 * Port of the arithmetic in DeepTutor `60fb3bd` `deeptutor/learning/mastery.py`
 * (Apache-2.0, Copyright 2025 Data Intelligence Lab, The University of Hong
 * Kong): the recency weights, the low-evidence caps and the weighted
 * correctness ratio. This app applies that score to every outcome and adds the
 * own-words condition from ticket 13, so `passesScore` alone does not mean the
 * outcome is shown.
 *
 * Boundary: `evidence` is one outcome's answers in canonical chronological
 * order, already filtered for eligibility and attribution, deduplicated and
 * reduced to binary correctness. Hint, at-standard and prediction filtering,
 * ordering, attempt attribution and the decision about an own-words answer
 * older than the window belong to the caller. This module does not read a
 * record, call a model or decide UI policy.
 *
 * The pinned weights are stored as hundredths so the window sum and the pass
 * comparison use integers. The pass test compares the exact capped rational
 * with 9/10 before any display rounding: 7/8 is below the mark even though it
 * prints as 0.90 at one decimal. `score` is the unrounded capped value.
 */

/** One already-eligible, deduplicated, binary answer for one outcome. */
export interface CourseOutcomeAnswer {
  /** Saved binary correctness; a partial answer is not represented. */
  readonly correct: boolean;
  /** Stable evidence ID assigned by the caller. */
  readonly id: string;
  /** True only for a correct answer graded as the learner's own words. */
  readonly ownWords: boolean;
}

/** Arithmetic result only; the caller owns the shown/needs-own-words policy. */
export interface CourseOutcomeScore {
  /** A correct own-words answer is older than the window. */
  readonly ownWordsBeforeWindow: boolean;
  /** A correct own-words answer is in the window. */
  readonly ownWordsInWindow: boolean;
  /** Whether the capped score meets the 9/10 mark; ignores own words. */
  readonly passesScore: boolean;
  /** Unrounded capped score in 0..1. */
  readonly score: number;
  /** IDs in the five-answer window, oldest first. */
  readonly windowIds: readonly string[];
}

/** Pinned weights 0.5, 0.7, 0.85, 0.95 and 1.0 in hundredths, oldest to newest. */
const RECENCY_WEIGHTS = [50, 70, 85, 95, 100] as const;

export const COURSE_SCORE_WINDOW_SIZE = RECENCY_WEIGHTS.length;

const PASS_NUMERATOR = 9;
const PASS_DENOMINATOR = 10;

const FULL_CAP = { denominator: 1, numerator: 1 } as const;

/** Confidence ceilings by eligible-answer count; zero answers is handled before division. */
const CAPS = [
  { denominator: 1, numerator: 0 },
  { denominator: 2, numerator: 1 },
  { denominator: 5, numerator: 4 },
] as const;

/**
 * Score one outcome from its eligible answers in chronological order.
 *
 * The window is the last five answers, weighted right-aligned so one answer
 * uses 1.0 and two use 0.95, 1.0. A one-answer window is capped at 1/2 and a
 * two-answer window at 4/5. The pass mark is 9/10 on the exact capped value.
 * With no eligible answers the score is 0.
 *
 * `passesScore` is the score condition only. Read `ownWordsInWindow` and
 * `ownWordsBeforeWindow` beside it; this function deliberately does not turn
 * an aged-out own-words answer into a shown result.
 */
export function scoreCourseOutcome(
  evidence: readonly CourseOutcomeAnswer[]
): CourseOutcomeScore {
  const windowStart = Math.max(0, evidence.length - COURSE_SCORE_WINDOW_SIZE);
  const window = evidence.slice(windowStart);

  if (window.length === 0) {
    return {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: false,
      passesScore: false,
      score: 0,
      windowIds: [],
    };
  }

  const weights = RECENCY_WEIGHTS.slice(
    COURSE_SCORE_WINDOW_SIZE - window.length
  );
  let correctWeight = 0;
  let weightSum = 0;
  for (const [index, answer] of window.entries()) {
    const weight = weights[index] ?? 0;
    weightSum += weight;
    if (answer.correct) {
      correctWeight += weight;
    }
  }

  let ownWordsBeforeWindow = false;
  for (let index = 0; index < windowStart; index += 1) {
    const answer = evidence[index];
    if (answer?.correct && answer.ownWords) {
      ownWordsBeforeWindow = true;
      break;
    }
  }

  const cap = CAPS[window.length] ?? FULL_CAP;
  return {
    ownWordsBeforeWindow,
    ownWordsInWindow: window.some(
      (answer) => answer.correct && answer.ownWords
    ),
    // Both the raw ratio and the cap must reach the mark, compared exactly.
    passesScore:
      correctWeight * PASS_DENOMINATOR >= weightSum * PASS_NUMERATOR &&
      cap.numerator * PASS_DENOMINATOR >= cap.denominator * PASS_NUMERATOR,
    score: Math.min(correctWeight / weightSum, cap.numerator / cap.denominator),
    windowIds: window.map((answer) => answer.id),
  };
}
