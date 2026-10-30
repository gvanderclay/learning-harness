// biome-ignore-all assist/source/useSortedKeys: LearnHarness's field order is the authoring order (type first, explanation before correctAnswer); models emit arguments in schema order.
import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { type Static, Type } from "typebox";

// The teach-phase quiz, copied from LearnHarness (AGPL-3.0, commit dc4c398):
// schema and descriptions from src/core/question-core.ts (quizInputObject),
// tool description from src/agent/tools.ts (quizDescription), validation,
// shuffling, grading and the model-visible answer from question-core.ts,
// the placeholder result from src/agent/tool-execute.ts (questionResult),
// and the stop rule from src/agent/teacher-agent.ts (makeQuestionStopper).
// Differences are listed in docs/spike-results.md, section 05.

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

export const quizParameters = Type.Object({
  type: predictCheckType,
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
export type QuizInput = Static<typeof quizParameters>;

const quizExampleBody = {
  question:
    "A signal is $y=\\sin(2x)$ and $\\frac{dx}{dt}=3$. What is $\\frac{dy}{dt}$?",
  options: [
    { label: "$6\\cos(2x)$", value: "a" },
    { label: "$2\\cos(2x)$", value: "b" },
    { label: "$3\\cos(2x)$", value: "c" },
  ],
  explanation:
    "The phase changes twice as fast as $x$; multiply by the sine's slope:\n$$\n\\frac{dy}{dt}=\\cos(2x)\\cdot2\\cdot3=6\\cos(2x)\n$$",
  correctAnswer: "a",
};

// quizDescription({ name: "quiz", nodeId: false, types: true }); LearnHarness's
// teach quiz also sets nodeId, which the spike drops (no plan map).
const quizDescription =
  "Ask the learner a GRADED question with a known correct answer, then instantly grade and give feedback. " +
  "Unlike ask_user_question (which collects preferences/decisions with no right answer), quiz always has a " +
  "correct answer supplied by you, marks the learner's selection right/wrong, reveals the correct answer, and " +
  "can show an explanation. Options-only: single-select or multi-select, plus an automatic 'I don't know' " +
  "choice so the learner can signal a genuine gap instead of guessing. An always-present optional thinking " +
  "field lets the learner attach his reasoning to ANY answer; it reaches you only when non-empty. " +
  "No free-text answers — for non-graded questions use ask_user_question instead. " +
  "Every call declares `type` — the question's role in the teaching cycle; the field's own description says when each kind fires. " +
  "ONE question per turn: call a single quiz, then end your turn — his answer determines the next." +
  "\nExample arguments — copy the escaping exactly: inside JSON strings a LaTeX backslash is \\\\ and a newline is \\n.\n```json\n" +
  JSON.stringify({ type: "check", ...quizExampleBody }, null, 2) +
  "\n```";

export interface QuizOption {
  label: string;
  value: string;
}

/**
 * GLM wobble guard (parseOptionsIfString): models sometimes send `options` as
 * a JSON-encoded string. Pi persists the call's raw arguments, so execution
 * (prepareArguments) and reading the record (normalizeOptions) both coerce.
 * Anything that isn't a parseable array is returned untouched.
 */
export function parseOptionsIfString(options: unknown): unknown {
  if (typeof options !== "string") {
    return options;
  }
  try {
    const parsed: unknown = JSON.parse(options);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // not JSON
  }
  return options;
}

/** The call's arguments with options coerced; the shared seam for execution and the record. */
export function coerceQuizInput(raw: unknown): QuizInput {
  const args = raw as Record<string, unknown>;
  const options = parseOptionsIfString(args.options);
  return (options === args.options ? args : { ...args, options }) as QuizInput;
}

/** Options with values defaulted to labels, trimmed (normalizeOptions). */
export function normalizeOptions(options: unknown): QuizOption[] {
  const coerced = parseOptionsIfString(options);
  const list = Array.isArray(coerced)
    ? (coerced as { label: string; value?: string | undefined }[])
    : [];
  return list
    .map((option) => ({
      label: option.label.trim(),
      value: option.value?.trim() || option.label.trim(),
    }))
    .filter((option) => option.label.length > 0);
}

function coerceCorrectAnswer(
  correctAnswer: string | string[],
  values: readonly string[]
): string[] {
  if (Array.isArray(correctAnswer)) {
    return correctAnswer.map((value) => value.trim());
  }
  const trimmed = correctAnswer.trim();
  if (values.includes(trimmed)) {
    return [trimmed];
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((value) => String(value).trim());
      }
    } catch {
      // a literal value
    }
  }
  return [trimmed];
}

/** quizInputProblems: option sanity plus a gradeable correctAnswer. */
export function quizInputProblems(input: QuizInput): string[] {
  const problems: string[] = [];
  const keys: string[] = [];
  input.options.forEach((option, i) => {
    const label = option.label.trim();
    if (label.length === 0) {
      problems.push(
        `options[${i}].label is empty — every option needs a label.`
      );
      return;
    }
    const key = option.value?.trim() || label;
    if (keys.includes(key)) {
      problems.push(
        `Two options resolve to the same value "${key}" — options must be distinct.`
      );
    }
    keys.push(key);
  });
  const unique = [...new Set(coerceCorrectAnswer(input.correctAnswer, keys))];
  if (unique.length === 0 || unique.some((value) => value.length === 0)) {
    problems.push(
      "correctAnswer is required — provide the value (or label) of the correct option(s)."
    );
    return problems;
  }
  for (const value of unique) {
    if (!keys.includes(value)) {
      problems.push(
        `correctAnswer "${value}" does not match any option value. Valid values: ${keys.map((k) => `"${k}"`).join(", ")}. ` +
          "Copy the exact value (or label) of the intended option — never a paraphrase or slug."
      );
    }
  }
  if (unique.length > 1 && input.multiSelect !== true) {
    problems.push(
      `correctAnswer lists ${unique.length} values but multiSelect is not true — a single-select question with several ` +
        "correct answers can never be answered correctly. Set multiSelect: true, or make exactly one option correct."
    );
  }
  return problems;
}

/** mulberry32 seeded by a string (seededRandom). */
function seededRandom(seed: string): () => number {
  let h = 2_166_136_261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16_777_619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Fisher–Yates seeded by the tool call id, so the order is stable across reloads (shuffleOptions). */
export function shuffleOptions(
  options: QuizOption[],
  seed: string
): QuizOption[] {
  const rand = seededRandom(seed);
  const out = [...options];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const a = out[i] as QuizOption;
    out[i] = out[j] as QuizOption;
    out[j] = a;
  }
  return out;
}

export function correctValues(input: QuizInput): string[] {
  const keys = normalizeOptions(input.options).map((option) => option.value);
  return [...new Set(coerceCorrectAnswer(input.correctAnswer, keys))];
}

/**
 * Text of the in-memory placeholder; never persisted (LearnHarness's
 * questionResult). Unlike LearnHarness it sets no `terminate`: finishTurn
 * alone ends the run, so one mechanism covers every batch shape.
 */
export const QUESTION_POSED =
  "Question posed — the turn ends here; the learner's graded answer arrives as this call's result.";

export const quizTool: AgentTool<typeof quizParameters> = {
  description: quizDescription,
  execute: (_toolCallId, input) => {
    const problems = quizInputProblems(input);
    if (problems.length > 0) {
      const result: AgentToolResult<{ problems: string[]; tool: string }> = {
        content: [
          {
            text: `Invalid tool input for tool "quiz":\n${problems.map((p) => `- ${p}`).join("\n")}`,
            type: "text",
          },
        ],
        details: { problems, tool: "quiz" },
        isError: true,
      };
      return Promise.resolve(result);
    }
    return Promise.resolve({
      content: [{ text: QUESTION_POSED, type: "text" }],
      details: null,
    });
  },
  executionMode: "sequential",
  label: "quiz",
  name: "quiz",
  parameters: quizParameters,
  prepareArguments: coerceQuizInput,
};

export const QUESTION_TOOLS: readonly string[] = ["quiz"];

/** makeQuestionStopper: end the run when every question call in the turn resolved without error. */
export function questionPosedThisTurn(turn: {
  message: { content: { type: string; id?: string; name?: string }[] };
  toolResults: { toolCallId: string; isError?: boolean }[];
}): boolean {
  const called = new Set(
    turn.message.content
      .filter(
        (c) =>
          c.type === "toolCall" &&
          c.name !== undefined &&
          QUESTION_TOOLS.includes(c.name)
      )
      .map((c) => c.id)
  );
  if (called.size === 0) {
    return false;
  }
  for (const result of turn.toolResults) {
    if (called.has(result.toolCallId) && result.isError) {
      return false;
    }
  }
  return true;
}

export interface AnswerInput {
  confidence?: number | undefined;
  dontKnow: boolean;
  thinking?: string | undefined;
  values: string[];
}

export interface GradedAnswer {
  answeredAt: string;
  confidence?: number;
  correct: boolean;
  dontKnow: boolean;
  thinking?: string;
  values: string[];
}

/** Validates an answer against the displayed options; returns an error string or the graded answer (buildAnswer). */
export function gradeAnswer(
  options: QuizOption[],
  correct: string[],
  multiSelect: boolean,
  answer: AnswerInput
): GradedAnswer | string {
  const known = new Set(options.map((option) => option.value));
  const values = [...new Set(answer.values)];
  if (answer.dontKnow) {
    if (values.length > 0 || answer.confidence !== undefined) {
      return 'an "I don\'t know" answer carries no options and no confidence';
    }
  } else {
    if (values.length === 0) {
      return 'pick an option or "I don\'t know"';
    }
    if (!multiSelect && values.length > 1) {
      return "this question takes one option";
    }
    if (values.some((value) => !known.has(value))) {
      return "unknown option value";
    }
    if (answer.confidence === undefined) {
      return "confidence is required with an answer";
    }
  }
  const thinking = answer.thinking?.trim();
  const isCorrect =
    !answer.dontKnow &&
    values.length === correct.length &&
    values.every((value) => correct.includes(value));
  return {
    answeredAt: new Date().toISOString(),
    correct: isCorrect,
    dontKnow: answer.dontKnow,
    values,
    ...(answer.confidence === undefined
      ? {}
      : {
          confidence: Math.max(0, Math.min(100, Math.round(answer.confidence))),
        }),
    ...(thinking ? { thinking } : {}),
  };
}

/** compactAnswerForModel: only what the learner added; the call already carries the rest. */
export function answerForModel(
  options: QuizOption[],
  answer: GradedAnswer
): Record<string, unknown> {
  const out: Record<string, unknown> = { kind: "quiz" };
  if (answer.dontKnow) {
    out.dontKnow = true;
  }
  const answers = options.flatMap((option, i) =>
    answer.values.includes(option.value)
      ? [{ index: i + 1, label: option.label }]
      : []
  );
  if (answers.length > 0) {
    out.answers = answers;
  }
  if (!answer.dontKnow) {
    out.correct = answer.correct;
  }
  if (answer.confidence !== undefined) {
    out.confidence = answer.confidence;
  }
  if (answer.thinking) {
    out.thinking = answer.thinking;
  }
  return out;
}
