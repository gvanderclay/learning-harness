import { Type } from "typebox";

const quizOptionProps = {
  label: Type.String({
    description:
      "Display label for the answer option — a bare claim, no reasoning",
  }),
  value: Type.Optional(
    Type.String({
      description:
        "Optional machine-readable value returned for the option. Defaults to the label.",
    })
  ),
};

const askOptionProps = {
  ...quizOptionProps,
  description: Type.Optional(
    Type.String({ description: "Optional extra detail shown below the option" })
  ),
};

export const quizInputBase = Type.Object({
  question: Type.String({
    description:
      "The single quiz question to ask. ONE question per turn: ask, then end your turn — the answer determines the next question.",
  }),
  options: Type.Array(Type.Object(quizOptionProps), {
    minItems: 2,
    description:
      "REQUIRED. The answer options (2 or more) as a JSON ARRAY of option objects — never a " +
      "JSON-encoded string. Options only — there is no free-text mode. " +
      "Give each option a stable `value`; you reference the correct one by that value in correctAnswer. " +
      "Never add your own 'I don't know' option — that choice is added for you.",
  }),
  multiSelect: Type.Optional(
    Type.Boolean({
      description:
        "Set to true when more than one option is correct and the learner must select all of them.",
    })
  ),
  explanation: Type.String({
    description:
      "REQUIRED. Explanation revealed AFTER the learner answers (shown whether they got it right or wrong). " +
      "Use it to reinforce why the correct answer is correct. It is written BEFORE correctAnswer by design: " +
      "reason it out first, then commit the answer the reasoning supports.",
  }),
  correctAnswer: Type.Union([Type.String(), Type.Array(Type.String())], {
    description:
      "REQUIRED. The correct answer as the option value(s) — the `value` field of the option you intend. " +
      'Single-select: a single string (e.g. "mercury"). Multi-select: an array of strings (e.g. ["belize", "niue"]); ' +
      "the learner is only correct if their selection matches this set exactly. " +
      "Always pass the value, not a position number — this is self-checking and prevents miscounting. " +
      "A value that matches no option fails validation and the call is returned to you to fix.",
  }),
  details: Type.Optional(
    Type.String({
      description:
        "Optional extra context or instructions shown under the question.",
    })
  ),
});

export const explainInputBase = Type.Object({
  question: Type.String({
    description:
      "The single question to ask. ONE question per turn: ask, then end your turn — the answer determines the next.",
  }),
  correctAnswer: Type.String({
    description:
      "REQUIRED. The full correct answer in your own words, reasoning included — COMMITTED before the learner " +
      "ever sees the question. The commitment is immutable: when his answer returns, grade it strictly against this " +
      "text — never revise the commitment after seeing his words, and never mark a wrong answer right to be kind. " +
      "It is shown to him on submit; your next reply grades the nuance of what he wrote.",
  }),
  details: Type.Optional(
    Type.String({
      description:
        "Optional extra context or instructions shown under the question.",
    })
  ),
});

// Teacher schema copied from LearnHarness src/core/question-core.ts at
// 713377f366771e3e4730e6acd1bc290e0ebc6d6e (AGPL-3.0).
const predictCheckType = Type.Union(
  [Type.Literal("predict"), Type.Literal("check")],
  {
    description:
      "REQUIRED — the question's role in the teaching cycle, as a bare word (no quotes): predict = posed BEFORE " +
      "you teach the step (its own turn; the learner answers, then your teaching resolves it — arrives open, never " +
      "collapsed); check = posed AFTER the step's teaching is complete (arrives collapsed behind the Check your " +
      "understanding reveal). ONE question per turn either way.",
  }
);

export const quizInputObject = Type.Object({
  type: predictCheckType,
  nodeId: Type.String({
    description:
      "REQUIRED plan-tree node id this question is about — must EXACTLY match one of this session's " +
      "plan_init node slugs (validated at call time; a mismatched id is rejected back to you). " +
      "The lesson's position on the map derives from these tags (the node the latest tagged question is about is " +
      "where the map stands; earlier ones count as visited). A node takes as many questions as it deserves: stay on " +
      "one node for as many turns as the understanding needs — one reasoning step at a time, never rush forward. " +
      "For off-map checks use ask_user_question.",
  }),
  ...quizInputBase.properties,
});

export const explainInputObject = Type.Object({
  type: predictCheckType,
  nodeId: quizInputObject.properties.nodeId,
  ...explainInputBase.properties,
});

export const askInputSchema = Type.Object({
  question: Type.String({
    description:
      "The single question to ask the learner. ONE question per turn: ask, then end your turn — the answer determines the next question.",
  }),
  details: Type.Optional(
    Type.String({
      description:
        "Optional extra context or instructions shown under the question.",
    })
  ),
  options: Type.Optional(
    Type.Array(Type.Object(askOptionProps), {
      minItems: 2,
      description:
        "Optional multiple-choice options. Omit for free-form text input. " +
        "The learner can always choose 'Other' and type a custom answer when options are provided.",
    })
  ),
  multiSelect: Type.Optional(
    Type.Boolean({
      description:
        "Set to true to allow multiple answers to the same question.",
    })
  ),
});
