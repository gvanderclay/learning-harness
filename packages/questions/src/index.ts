import type {
  AgentTool,
  AgentToolResult,
  FinishTurn,
} from "@earendil-works/pi-agent-core";
import type { ToolCall } from "@earendil-works/pi-ai";
import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import {
  askInputSchema,
  explainInputBase,
  explainInputObject,
  quizInputBase,
  quizInputObject,
} from "./authoring.ts";
import { descriptions } from "./descriptions.ts";
import {
  coerceCorrectAnswer,
  healEncodedArguments,
  prepareQuestionArguments,
} from "./heal.ts";
import { finishChoiceInputSchema } from "./probe-finish-choice.ts";
import { sourceGapInputSchema } from "./probe-source-gap.ts";

import {
  probeWithReceiptSchema,
  recallWithReceiptSchema,
} from "./probe-support.ts";
import { shuffleOptions } from "./shuffle.ts";

// biome-ignore lint/performance/noBarrelFile: questions is a root-only public package boundary.
export { healEncodedArguments } from "./heal.ts";
export {
  completionInputSchema,
  FINISH_OPTIONS,
  finishChoiceInputSchema,
} from "./probe-finish-choice.ts";
export {
  GAP_OPTIONS,
  GAP_VALUES,
  gapQuestionText,
  generalPracticeConsent,
  PROBE_SOURCE_GAP,
  sourceGapInputSchema,
  sourceGapQuestion,
} from "./probe-source-gap.ts";
export {
  approvedToolFor,
  candidateFingerprint,
  candidateOf,
  probeWithReceiptSchema,
  recallWithReceiptSchema,
  supportReceiptOf,
} from "./probe-support.ts";

export type Mechanics = "choice" | "recall";
export type QuestionToolName =
  | "probe"
  | "recall"
  | "quiz"
  | "explain"
  | "ask_user_question"
  | "probe_source_gap"
  | "probe_finish_choice";
export interface TeachingTag {
  readonly nodeId: string;
  readonly type: "predict" | "check";
}
export type QuestionId = string & { readonly questionId: unique symbol };
export interface CallRef {
  readonly assistantId: string;
  readonly ordinal: number;
}

export interface GradedOption {
  readonly label: string;
  readonly value: string;
}
export interface AskOption extends GradedOption {
  readonly description?: string;
}

export type QuestionFace = Partial<TeachingTag> &
  (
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
      }
  );

export type AnswerKey =
  | {
      readonly kind: "probe";
      readonly correctValues: readonly string[];
      readonly explanation: string;
    }
  | { readonly kind: "recall"; readonly committedAnswer: string }
  | { readonly kind: "ask" };

export type QuestionEntry = {
  readonly askedAt: number;
  readonly id: QuestionId;
  readonly source: CallRef;
} & {
  [Kind in QuestionFace["kind"]]: {
    readonly face: Extract<QuestionFace, { kind: Kind }>;
    readonly key: Extract<AnswerKey, { kind: Kind }>;
  };
}[QuestionFace["kind"]];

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
  readonly dontKnow: boolean;
  readonly other?: string;
  readonly text?: string;
  readonly thinking?: string;
  readonly thinkingWhileReading?: string;
}
export type LearnerAnswer =
  | {
      readonly kind: "skipped";
      readonly questionKind: QuestionFace["kind"];
      readonly answeredAt: number;
    }
  | (AnswerBase & {
      readonly kind: "probe";
      readonly values: readonly string[];
      readonly answers: readonly {
        readonly index: number;
        readonly label: string;
      }[];
      readonly confidence?: number;
      readonly correct: boolean;
    })
  | (AnswerBase & { readonly kind: "recall"; readonly text: string })
  | (AnswerBase & {
      readonly kind: "ask";
      readonly values: readonly string[];
      readonly answers: readonly {
        readonly index: number;
        readonly label: string;
      }[];
    });

export type Reveal =
  | {
      readonly kind: "probe";
      readonly correctValues: readonly string[];
      readonly explanation: string;
    }
  | { readonly kind: "recall"; readonly committedAnswer: string }
  | { readonly kind: "none" };

const schemas = {
  ask_user_question: askInputSchema,
  explain: explainInputObject,
  probe: quizInputBase,
  probe_finish_choice: finishChoiceInputSchema,
  probe_source_gap: sourceGapInputSchema,
  quiz: quizInputObject,
  recall: explainInputBase,
};

export function authoringSchema(name: QuestionToolName): TSchema {
  return schemas[name];
}

export function isQuestionTool(name: string): name is QuestionToolName {
  return Object.hasOwn(schemas, name);
}

function prepare(
  name: QuestionToolName,
  args: unknown,
  preserveEscapedNewlines = false
): unknown {
  return healEncodedArguments(
    prepareQuestionArguments(args, preserveEscapedNewlines),
    schemas[name]
  );
}

function optionProblems(
  options: readonly { label: string; value?: string }[]
): string[] {
  const problems: string[] = [];
  const keys = new Set<string>();
  for (const [i, option] of options.entries()) {
    const label = option.label.trim();
    if (label.length === 0) {
      problems.push(
        `options[${i}].label is empty. Every option needs a label.`
      );
      continue;
    }
    const key = option.value?.trim() || label;
    if (keys.has(key)) {
      problems.push(
        `Two options resolve to the same value "${key}". Options must be distinct.`
      );
    }
    keys.add(key);
  }
  return problems;
}

function normalizeOptions(
  options: readonly { label: string; value?: string; description?: string }[]
): AskOption[] {
  return options.map((option) => ({
    label: option.label.trim(),
    value: option.value?.trim() || option.label.trim(),
    ...(option.description?.trim()
      ? { description: option.description.trim() }
      : {}),
  }));
}

const identitySchema = Type.Tuple([
  Type.String(),
  Type.Integer({ minimum: 0 }),
]);

function isQuestionId(value: string): value is QuestionId {
  return Value.Check(identitySchema, JSON.parse(value));
}

export function questionIdentity(source: CallRef): QuestionId {
  const id = JSON.stringify([source.assistantId, source.ordinal]);
  if (!isQuestionId(id)) {
    throw new Error(
      "Question source must have a non-negative integer ordinal."
    );
  }
  return id;
}

export function questionFromCall(
  call: ToolCall,
  source: CallRef,
  askedAt: number,
  context?: {
    readonly nodeIds?: readonly string[];
    readonly preserveEscapedNewlines?: boolean;
  }
):
  | { readonly kind: "valid"; readonly entry: QuestionEntry }
  | { readonly kind: "invalid"; readonly problems: readonly string[] } {
  const built = fromArguments(
    call.name,
    call.arguments,
    source,
    askedAt,
    context?.preserveEscapedNewlines
  );
  if (
    built.kind === "valid" &&
    (call.name === "quiz" || call.name === "explain") &&
    context?.nodeIds &&
    !context.nodeIds.includes(built.entry.face.nodeId ?? "")
  ) {
    return {
      kind: "invalid",
      problems: [nodeIdProblem(built.entry.face.nodeId ?? "", context.nodeIds)],
    };
  }
  return built;
}

function probeInputProblems(
  input: Static<typeof quizInputBase>,
  keys: readonly string[],
  correctValues: readonly string[]
): string[] {
  const problems = optionProblems(input.options);
  if (
    correctValues.length === 0 ||
    correctValues.some((value) => value.length === 0)
  ) {
    problems.push(
      "correctAnswer is required. Provide the value or label of the correct options."
    );
  } else {
    for (const value of correctValues) {
      if (!keys.includes(value)) {
        problems.push(
          `correctAnswer "${value}" does not match any option value. Valid values: ${keys.map((key) => JSON.stringify(key)).join(", ")}. Copy the exact value or label, never a paraphrase or slug.`
        );
      }
    }
    if (correctValues.length > 1 && input.multiSelect !== true) {
      problems.push(
        "correctAnswer lists several values but multiSelect is not true."
      );
    }
  }

  return problems;
}

function faceText(input: { question: string; details?: string }): {
  text: string;
  details?: string;
} {
  return {
    text: input.question,
    ...(input.details === undefined ? {} : { details: input.details }),
  };
}

function fromArguments(
  name: string,
  rawArguments: unknown,
  source: CallRef,
  askedAt: number,
  preserveEscapedNewlines = false
): ReturnType<typeof questionFromCall> {
  if (!isQuestionTool(name)) {
    return {
      kind: "invalid",
      problems: [`Unknown question tool "${name}".`],
    };
  }
  const args = prepare(name, rawArguments, preserveEscapedNewlines);
  if (!Value.Check(schemas[name], args)) {
    return {
      kind: "invalid",
      problems: Value.Errors(schemas[name], args).map((error) => error.message),
    };
  }
  const tag =
    (name === "quiz" || name === "explain") &&
    Value.Check(
      quizInputObject.properties.nodeId,
      Reflect.get(args as object, "nodeId")
    )
      ? {
          nodeId: Reflect.get(args as object, "nodeId") as string,
          type: Reflect.get(args as object, "type") as TeachingTag["type"],
        }
      : {};
  const base = {
    askedAt,
    id: questionIdentity(source),
    source: { ...source },
  };
  switch (name) {
    case "quiz":
    case "probe": {
      if (!Value.Check(quizInputBase, args)) {
        return {
          kind: "invalid",
          problems: Value.Errors(quizInputBase, args).map(
            (error) => error.message
          ),
        };
      }
      const options = normalizeOptions(args.options).map(
        ({ label, value }) => ({ label, value })
      );
      const keys = options.map((option) => option.value);
      const correctValues = [
        ...new Set(coerceCorrectAnswer(args.correctAnswer, keys)),
      ];
      const problems = probeInputProblems(args, keys, correctValues);
      if (problems.length > 0) {
        return { kind: "invalid", problems };
      }
      return {
        entry: {
          ...base,
          face: {
            kind: "probe",
            ...tag,
            ...faceText(args),
            multiSelect: args.multiSelect === true,
            options: shuffleOptions(options, base.id),
          },
          key: { correctValues, explanation: args.explanation, kind: "probe" },
        },
        kind: "valid",
      };
    }
    case "explain":
    case "recall": {
      if (!Value.Check(explainInputBase, args)) {
        return {
          kind: "invalid",
          problems: Value.Errors(explainInputBase, args).map(
            (error) => error.message
          ),
        };
      }
      if (args.correctAnswer.trim().length === 0) {
        return {
          kind: "invalid",
          problems: [
            "correctAnswer is required. Commit to the full correct answer BEFORE posing the question.",
          ],
        };
      }
      return {
        entry: {
          ...base,
          face: {
            kind: "recall",
            ...tag,
            ...faceText(args),
          },
          key: { committedAnswer: args.correctAnswer, kind: "recall" },
        },
        kind: "valid",
      };
    }
    case "probe_finish_choice":
    case "probe_source_gap": {
      return {
        kind: "invalid",
        problems: [
          "probe_source_gap must name a saved gap; the server builds its card.",
        ],
      };
    }
    case "ask_user_question": {
      if (!Value.Check(askInputSchema, args)) {
        return {
          kind: "invalid",
          problems: Value.Errors(askInputSchema, args).map(
            (error) => error.message
          ),
        };
      }
      const problems = optionProblems(args.options ?? []);
      if (problems.length > 0) {
        return { kind: "invalid", problems };
      }
      return {
        entry: {
          ...base,
          face: {
            kind: "ask",
            ...faceText(args),
            multiSelect: args.multiSelect === true,
            options: normalizeOptions(args.options ?? []),
          },
          key: { kind: "ask" },
        },
        kind: "valid",
      };
    }
    default: {
      const exhaustive: never = name;
      return exhaustive;
    }
  }
}

export function answer(
  entry: QuestionEntry,
  input: AnswerInput,
  now: number
): LearnerAnswer {
  if (input.kind === "skip") {
    return { answeredAt: now, kind: "skipped", questionKind: entry.face.kind };
  }
  const base = {
    answeredAt: now,
    dontKnow: input.dontKnow === true,
    ...(input.text?.trim() ? { text: input.text.trim() } : {}),
    ...(input.other?.trim() ? { other: input.other.trim() } : {}),
    ...(input.thinking?.trim() ? { thinking: input.thinking.trim() } : {}),
    ...(input.thinkingWhileReading?.trim()
      ? { thinkingWhileReading: input.thinkingWhileReading.trim() }
      : {}),
  };
  if (entry.face.kind === "recall") {
    return { ...base, kind: "recall", text: input.text?.trim() ?? "" };
  }
  const byValue = new Map(
    entry.face.options.map((option, index) => [
      option.value,
      { index: index + 1, label: option.label, value: option.value },
    ])
  );
  const selections = (input.values ?? [])
    .flatMap((value) => {
      const selected = byValue.get(value);
      return selected ? [selected] : [];
    })
    .sort((left, right) => left.index - right.index);
  const values = selections.map((selection) => selection.value);
  const answers = selections.map(({ index, label }) => ({ index, label }));
  if (entry.key.kind === "probe") {
    const dontKnow = input.dontKnow === true;
    const selected = [...values].sort();
    const correct = [...entry.key.correctValues].sort();
    return {
      ...base,
      answers,
      correct:
        !dontKnow &&
        selected.length === correct.length &&
        selected.every((value, index) => value === correct[index]),
      dontKnow,
      kind: "probe",
      values,
      ...(!dontKnow && input.confidence !== undefined
        ? {
            confidence: Math.max(
              0,
              Math.min(100, Math.round(input.confidence))
            ),
          }
        : {}),
    };
  }
  return {
    ...base,
    answers,
    kind: "ask",
    values,
  };
}

export function reveal(
  entry: QuestionEntry,
  learnerAnswer: LearnerAnswer
): Reveal {
  if (learnerAnswer.kind === "skipped" || entry.key.kind === "ask") {
    return { kind: "none" };
  }
  return { ...entry.key };
}

const modelKinds = { ask: "ask", probe: "quiz", recall: "explain" };

export function compactForModel(learnerAnswer: LearnerAnswer): string {
  if (learnerAnswer.kind === "skipped") {
    return JSON.stringify({
      dismissed: true,
      kind: modelKinds[learnerAnswer.questionKind],
    });
  }
  const out = {
    kind: modelKinds[learnerAnswer.kind],
    ...(learnerAnswer.dontKnow ? { dontKnow: true } : {}),
    ...(learnerAnswer.kind !== "recall" && learnerAnswer.answers.length > 0
      ? { answers: learnerAnswer.answers }
      : {}),
    ...(learnerAnswer.text ? { text: learnerAnswer.text } : {}),
    ...(learnerAnswer.other ? { other: learnerAnswer.other } : {}),
    ...(learnerAnswer.kind === "probe"
      ? {
          ...(learnerAnswer.dontKnow ? {} : { correct: learnerAnswer.correct }),
          ...(learnerAnswer.confidence === undefined
            ? {}
            : { confidence: learnerAnswer.confidence }),
        }
      : {}),
    ...(learnerAnswer.thinking ? { thinking: learnerAnswer.thinking } : {}),
    ...(learnerAnswer.thinkingWhileReading
      ? { thinkingWhileReading: learnerAnswer.thinkingWhileReading }
      : {}),
  };
  return JSON.stringify(out);
}

/** From LearnHarness tools.ts nodeIdProblem at 713377f; lookup injected to avoid a record dependency. */
export function nodeIdProblem(
  nodeId: string,
  known: readonly string[]
): string {
  return (
    `nodeId "${nodeId}" matches no node in this session's plan map. ` +
    (known.length > 0
      ? `Copy one of your plan_init slugs exactly (${known.slice(0, 5).join(", ")}${known.length > 5 ? ", …" : ""}).`
      : "No plan map exists yet — call plan_init before posing quizzes.")
  );
}

export interface QuestionPlaceholder {
  readonly kind: "question-placeholder";
}

export function placeholder(): AgentToolResult<QuestionPlaceholder> {
  return {
    content: [
      {
        text: "Question posed — the turn ends here; the learner's graded answer arrives as this call's result.",
        type: "text",
      },
    ],
    details: { kind: "question-placeholder" },
    terminate: true,
  };
}

export function questionTools(
  mechanics: Mechanics,
  teacher?: { readonly nodeIds: () => readonly string[] },
  mixedCourse = false
): readonly AgentTool<TSchema, QuestionPlaceholder>[] {
  const graded = teacher
    ? ({ choice: "quiz", recall: "explain" } as const)
    : ({ choice: "probe", recall: "recall" } as const);
  const names: readonly QuestionToolName[] = [
    graded[mechanics],
    ...(mixedCourse && teacher ? ["explain" as const] : []),
    "ask_user_question",
  ];
  return names.map((name) => ({
    description: descriptions[name],
    execute: (toolCallId: string, args: unknown) => {
      const result = fromArguments(
        name,
        args,
        { assistantId: toolCallId, ordinal: 0 },
        0
      );
      const problems = result.kind === "invalid" ? [...result.problems] : [];
      if (result.kind === "valid" && (name === "quiz" || name === "explain")) {
        const { nodeId } = result.entry.face;
        const known = teacher?.nodeIds() ?? [];
        if (!(nodeId && known.includes(nodeId))) {
          problems.push(nodeIdProblem(nodeId ?? "", known));
        }
      }
      if (problems.length > 0) {
        return Promise.resolve({
          content: [
            {
              text: `Invalid tool input for tool "${name}":\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
              type: "text",
            },
          ],
          details: { kind: "question-placeholder" },
          isError: true,
        } satisfies AgentToolResult<QuestionPlaceholder>);
      }
      return Promise.resolve(placeholder());
    },
    executionMode: "sequential",
    label: name,
    name,
    parameters:
      mixedCourse && (name === "quiz" || name === "explain")
        ? Type.Object({
            ...schemas[name].properties,
            courseOutcome: Type.Optional(
              Type.Union([Type.Integer({ minimum: 1 }), Type.Null()], {
                description:
                  "For a check, the 1-based outcome in the saved lesson, or null if it checks only a prerequisite. Omit for a prediction.",
              })
            ),
          })
        : schemas[name],
    prepareArguments: (args: unknown) => prepare(name, args),
  }));
}

/**
 * New-policy graded tools: the same authored payload plus a required receipt reference. Only the
 * schema and declaration change, so historical declarations stay byte-identical.
 */
export function gradedQuestionTools(
  mechanics: Mechanics
): readonly AgentTool<TSchema, QuestionPlaceholder>[] {
  const name: QuestionToolName = mechanics === "choice" ? "probe" : "recall";
  const parameters =
    mechanics === "choice" ? probeWithReceiptSchema : recallWithReceiptSchema;
  return [
    {
      description: descriptions[name],
      execute: (toolCallId: string, args: unknown) => {
        const result = fromArguments(
          name,
          args,
          { assistantId: toolCallId, ordinal: 0 },
          0
        );
        if (result.kind === "invalid") {
          return Promise.resolve({
            content: [
              {
                text: `Invalid tool input for tool "${name}":\n${result.problems
                  .map((problem) => `- ${problem}`)
                  .join("\n")}`,
                type: "text",
              },
            ],
            details: { kind: "question-placeholder" },
            isError: true,
          } satisfies AgentToolResult<QuestionPlaceholder>);
        }
        return Promise.resolve(placeholder());
      },
      executionMode: "sequential",
      label: name,
      name,
      parameters,
      prepareArguments: (args: unknown) =>
        healEncodedArguments(prepareQuestionArguments(args), parameters),
    },
  ];
}

export function questionStopper(): FinishTurn {
  return (turn) => {
    const called = new Set(
      turn.message.content.flatMap((content) =>
        content.type === "toolCall" && isQuestionTool(content.name)
          ? [content.id]
          : []
      )
    );
    if (called.size === 0) {
      return;
    }
    for (const result of turn.toolResults) {
      if (called.has(result.toolCallId) && result.isError) {
        return;
      }
    }
    return { action: "end" };
  };
}
