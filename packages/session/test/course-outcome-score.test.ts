import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type CourseOutcomeAnswer,
  type CourseOutcomeScore,
  scoreCourseOutcome,
} from "../src/course-outcome-score.ts";

/**
 * Selected Slice 3 S2 golden cases
 * (`.scratch/reports/slice3-score-vectors/golden-vectors.json`, C1-C8,
 * C10, C12-C15), plus the open own-words-outside-window case. C9, C11, C16 and
 * C17 cover eligibility, cross-attempt projection, per-outcome independence and
 * claims, which the caller supplies or projects; here they reduce to the same
 * sequence arithmetic. The fixture is scratch evidence; the committed
 * assertions below are this module's acceptance values.
 */
const answer = (
  id: string,
  correct: boolean,
  ownWords = false
): CourseOutcomeAnswer => ({ correct, id, ownWords });

interface GoldenCase {
  readonly evidence: readonly CourseOutcomeAnswer[];
  readonly expected: CourseOutcomeScore;
  readonly name: string;
}

const goldenCases: readonly GoldenCase[] = [
  {
    evidence: [],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: false,
      passesScore: false,
      score: 0,
      windowIds: [],
    },
    name: "C1: no eligible answers scores zero and has no window",
  },
  {
    evidence: [answer("e1", true)],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: false,
      passesScore: false,
      score: 1 / 2,
      windowIds: ["e1"],
    },
    name: "C2: one correct choice is capped at 1/2",
  },
  {
    evidence: [answer("e1", true, true)],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: true,
      passesScore: false,
      score: 1 / 2,
      windowIds: ["e1"],
    },
    name: "C2: one correct own-words answer also scores 1/2",
  },
  {
    evidence: [answer("e1", true), answer("e2", true, true)],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: true,
      passesScore: false,
      score: 4 / 5,
      windowIds: ["e1", "e2"],
    },
    name: "C3: two correct answers with one in own words are capped at 4/5",
  },
  {
    evidence: [answer("e1", true), answer("e2", true)],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: false,
      passesScore: false,
      score: 4 / 5,
      windowIds: ["e1", "e2"],
    },
    name: "C4: two correct choices keep the same 4/5 score without own words",
  },
  {
    evidence: [answer("e1", true), answer("e2", true), answer("e3", true)],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: false,
      passesScore: true,
      score: 1,
      windowIds: ["e1", "e2", "e3"],
    },
    name: "C5: three correct choices pass the score without own words",
  },
  {
    evidence: [
      answer("e1", true),
      answer("e2", true, true),
      answer("e3", true),
    ],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: true,
      passesScore: true,
      score: 1,
      windowIds: ["e1", "e2", "e3"],
    },
    name: "C6: three correct answers with one in own words pass both conditions",
  },
  {
    evidence: [
      answer("e1", false),
      answer("e2", true, true),
      answer("e3", true),
      answer("e4", true),
      answer("e5", true),
    ],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: true,
      passesScore: false,
      score: 7 / 8,
      windowIds: ["e1", "e2", "e3", "e4", "e5"],
    },
    name: "C7: a miss followed by four right answers is 7/8 before rounding",
  },
  {
    evidence: [
      answer("e1", false),
      answer("e2", true, true),
      answer("e3", true),
      answer("e4", true),
      answer("e5", true),
      answer("e6", true),
    ],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: true,
      passesScore: true,
      score: 1,
      windowIds: ["e2", "e3", "e4", "e5", "e6"],
    },
    name: "C8: a sixth correct answer evicts the miss and passes",
  },
  {
    evidence: [
      answer("e1", true, true),
      answer("e2", true),
      answer("e3", true),
      answer("e4", true),
      answer("e5", true),
      answer("e6", true),
    ],
    expected: {
      ownWordsBeforeWindow: true,
      ownWordsInWindow: false,
      passesScore: true,
      score: 1,
      windowIds: ["e2", "e3", "e4", "e5", "e6"],
    },
    name: "own words older than the window are reported without deciding shown",
  },
  {
    evidence: [
      answer("e1", true),
      answer("e2", true),
      answer("e3", true, true),
      answer("e4", true),
    ],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: true,
      passesScore: true,
      score: 1,
      windowIds: ["e1", "e2", "e3", "e4"],
    },
    name: "C10: four correct answers score 1",
  },
  {
    evidence: [
      answer("e1", true),
      answer("e2", true, true),
      answer("e3", true),
      answer("e4", false),
      answer("e5", false),
    ],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: true,
      passesScore: false,
      score: 41 / 80,
      windowIds: ["e1", "e2", "e3", "e4", "e5"],
    },
    name: "C12: a retake's two misses lower an earlier pass to 41/80",
  },
  {
    evidence: [
      answer("e1", false),
      answer("e2", true, true),
      answer("e3", true),
    ],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: true,
      passesScore: false,
      score: 39 / 56,
      windowIds: ["e1", "e2", "e3"],
    },
    name: "C13: miss then two hits is 39/56; newer answers weigh more",
  },
  {
    evidence: [
      answer("e1", true, true),
      answer("e2", true),
      answer("e3", false),
    ],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: true,
      passesScore: false,
      score: 9 / 14,
      windowIds: ["e1", "e2", "e3"],
    },
    name: "C14: two hits then a miss is 9/14",
  },
  {
    evidence: [answer("e1", true, true), answer("e2", false)],
    expected: {
      ownWordsBeforeWindow: false,
      ownWordsInWindow: true,
      passesScore: false,
      score: 19 / 39,
      windowIds: ["e1", "e2"],
    },
    name: "C15: one right and one wrong of two is 19/39; the cap is a ceiling",
  },
];

for (const { evidence, expected, name } of goldenCases) {
  test(name, () => {
    assert.deepEqual(scoreCourseOutcome(evidence), expected);
  });
}

test("every boolean window of one to five answers passes only when at least three are all correct", () => {
  let highestFailing = 0;
  let lowestPassing = 1;
  for (let length = 1; length <= 5; length += 1) {
    const patterns = 2 ** length;
    for (let pattern = 0; pattern < patterns; pattern += 1) {
      const evidence = Array.from({ length }, (_, index) =>
        answer(`e${index + 1}`, Math.floor(pattern / 2 ** index) % 2 === 1)
      );
      const result = scoreCourseOutcome(evidence);
      assert.equal(
        result.passesScore,
        length >= 3 && pattern === patterns - 1,
        `length ${length}, pattern ${pattern}`
      );
      if (result.passesScore) {
        lowestPassing = Math.min(lowestPassing, result.score);
      } else {
        highestFailing = Math.max(highestFailing, result.score);
      }
    }
  }
  assert.equal(lowestPassing, 1);
  assert.equal(highestFailing, 7 / 8);
});
