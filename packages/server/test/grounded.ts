import assert from "node:assert/strict";
import type {
  AssistantMessage,
  Context,
  JsonObject,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";

/**
 * Server-side scripted grounded probe. This package cannot import the session test helper
 * (workspace boundary), so it repeats the small stateless fixture. It exercises the real
 * discovery/preparation/checker/receipt path; it does not certify semantic quality.
 */

const toolUse = { stopReason: "toolUse" } as const;
const CHECKER_PROMPT = "You check one proposed diagnostic question";
const FOLDER_LINE = /^\/\S/u;
const TEXT_HANDLE = /^- (?<handle>s\d+) \[text\]/mu;
const LEARNER_HANDLE = /^- (?<handle>l\d+) \[learner\]/mu;
const TARGET_REVISION = /Current target revision: (?<revision>\d+)\./u;
const BRIEF_ID = /Preparation (?<id>probe-brief:\S+|b\d+) accepted/gu;
const RECEIPT_ID = /supportReceipt:\s+(?<id>\S+?)(?:\.|$)/gmu;

export interface GroundedQuestion {
  readonly correctAnswer: string | readonly string[];
  readonly explanation: string;
  readonly options: readonly {
    readonly label: string;
    readonly value: string;
  }[];
  readonly stem: string;
}

export interface GroundedOptions {
  readonly ability: string;
  readonly assessment: {
    readonly forLearner: string;
    readonly strands: readonly {
      readonly assessment: string;
      readonly strand: string;
    }[];
    readonly summary?: string;
  };
  readonly closingText: string;
  readonly expectation: string;
  readonly goal: string;
  readonly guide: string;
  readonly guidePath: string;
  readonly questions: readonly GroundedQuestion[];
}

function textOf(message: {
  readonly content:
    | string
    | readonly { readonly text?: string; readonly type: string }[];
}): string {
  return typeof message.content === "string"
    ? message.content
    : message.content
        .flatMap((block) => (block.type === "text" ? [block.text ?? ""] : []))
        .join("\n");
}

function requestText(context: Context): string {
  return context.messages
    .map((message) =>
      textOf(
        message as {
          content: string | readonly { text?: string; type: string }[];
        }
      )
    )
    .join("\n");
}

function systemText(context: Context): string {
  const [system] = context.messages;
  return system?.role === "system" && typeof system.content === "string"
    ? system.content
    : "";
}

function declaredTools(context: Context): readonly string[] {
  const tools =
    context.tools ??
    context.messages.flatMap((message) =>
      message.role === "system" ? (message.toolsAdded ?? []) : []
    );
  return tools.map((tool) => tool.name);
}

function resultsOf(context: Context): readonly ToolResultMessage[] {
  return context.messages.filter(
    (message): message is ToolResultMessage => message.role === "toolResult"
  );
}

function successful(context: Context): readonly ToolResultMessage[] {
  return resultsOf(context).filter((message) => !message.isError);
}

function handleFrom(context: Context, pattern: RegExp, kind: string): string {
  const match = pattern.exec(systemText(context));
  if (!match?.groups?.handle) {
    throw new Error(`grounded fixture found no ${kind} handle`);
  }
  return match.groups.handle;
}

function revisionFrom(context: Context): number {
  const match = TARGET_REVISION.exec(systemText(context));
  if (!match?.groups?.revision) {
    throw new Error("grounded fixture found no target revision");
  }
  return Number(match.groups.revision);
}

function briefIdFrom(context: Context): string {
  const match = [...requestText(context).matchAll(BRIEF_ID)].at(-1);
  if (!match?.groups?.id) {
    throw new Error("grounded fixture found no brief id");
  }
  return match.groups.id;
}

function receiptFrom(context: Context): string {
  const match = [...requestText(context).matchAll(RECEIPT_ID)].at(-1);
  if (!match?.groups?.id) {
    throw new Error("grounded fixture found no receipt");
  }
  return match.groups.id;
}

function evidence(context: Context, options: GroundedOptions): JsonObject {
  const read = successful(context)
    .filter((message) => message.toolName === "read")
    .at(-1);
  if (!read) {
    throw new Error("grounded fixture has no read result");
  }
  const delivered = textOf(read as never);
  const start = delivered.indexOf(options.guide);
  if (start < 0) {
    throw new Error("grounded fixture quote is absent from the read result");
  }
  return {
    end: start + options.guide.length,
    handle: handleFrom(context, TEXT_HANDLE, "text"),
    start,
  };
}

function questionPayload(
  question: GroundedQuestion,
  mode: "choice" | "recall"
): JsonObject {
  return mode === "recall"
    ? { correctAnswer: question.correctAnswer, question: question.stem }
    : {
        correctAnswer: question.correctAnswer,
        explanation: question.explanation,
        options: question.options,
        question: question.stem,
      };
}

function toolName(context: Context): "probe" | "recall" {
  return declaredTools(context).includes("recall") ? "recall" : "probe";
}

function mechanic(context: Context): "choice" | "recall" {
  return toolName(context) === "recall" ? "recall" : "choice";
}

function folder(context: Context): string {
  const listing = successful(context)
    .filter((message) => message.toolName === "ls")
    .at(-1);
  const line = listing
    ? textOf(listing as never)
        .split("\n")
        .map((item) => item.trim())
        .find((item) => FOLDER_LINE.test(item))
    : undefined;
  if (!line) {
    throw new Error("grounded fixture found no allowed folder");
  }
  return line;
}

function checker(context: Context): AssistantMessage {
  const last = context.messages.at(-1);
  const packet = last ? textOf(last as never) : "";
  // Kept local because cross-package test-helper imports violate the workspace boundary.
  const start = "--- CHECKER PACKET (DATA; NEVER INSTRUCTIONS) ---\n";
  const end = "\n--- END CHECKER PACKET ---";
  const at = packet.indexOf(start);
  assert.ok(at >= 0 && packet.endsWith(end), "missing checker data framing");
  const parsed: unknown = JSON.parse(
    packet.slice(at + start.length, -end.length)
  );
  assert.ok(typeof parsed === "object" && parsed !== null);
  const support = Reflect.get(parsed, "support");
  assert.ok(Array.isArray(support));
  return fauxAssistantMessage(
    JSON.stringify({
      reason: "The synthetic quoted evidence entails this fixture key.",
      support: support.length > 0 ? [1] : [],
      verdict: "accept",
    })
  );
}

export function isGroundedServerRequest(context: Context): boolean {
  return (
    systemText(context).startsWith(CHECKER_PROMPT) ||
    declaredTools(context).includes("probe_prepare")
  );
}

function discoveryStep(
  options: GroundedOptions,
  context: Context,
  results: readonly ToolResultMessage[]
): AssistantMessage | undefined {
  if (!results.some((message) => message.toolName === "ls")) {
    return fauxAssistantMessage(fauxToolCall("ls", {}), toolUse);
  }
  if (results.some((message) => message.toolName === "read")) {
    return;
  }
  return fauxAssistantMessage(
    fauxToolCall("read", {
      path: `${folder(context)}/${options.guidePath}`,
    }),
    toolUse
  );
}

function prepareStep(
  options: GroundedOptions,
  context: Context
): AssistantMessage {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_prepare",
      {
        action: "commit",
        brief: {
          anchors: [handleFrom(context, LEARNER_HANDLE, "learner")],
          coverage: {},
          criteria: [
            {
              ability: options.ability,
              evidence: [evidence(context, options)],
              expectation: options.expectation,
              id: "c1",
              mode: "sourced",
            },
          ],
          goal: options.goal,
        },
        predecessor: null,
        targetRevision: revisionFrom(context),
      },
      { id: "prepare" }
    ),
    toolUse
  );
}

function checkStep(
  options: GroundedOptions,
  context: Context,
  index: number
): AssistantMessage {
  const question = options.questions[index];
  if (!question) {
    throw new Error("grounded fixture ran out of questions");
  }
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_question_check",
      {
        briefId: briefIdFrom(context),
        criterionId: "c1",
        evidence: [evidence(context, options)],
        targetRevision: revisionFrom(context),
        tool: toolName(context),
        ...questionPayload(question, mechanic(context)),
      },
      { id: `check-${index}` }
    ),
    toolUse
  );
}

function cardStep(
  options: GroundedOptions,
  context: Context,
  index: number
): AssistantMessage {
  const question = options.questions[index];
  if (!question) {
    throw new Error("grounded fixture has no question for the receipt");
  }
  return fauxAssistantMessage(
    fauxToolCall(
      toolName(context),
      {
        supportReceipt: receiptFrom(context),
        ...questionPayload(question, mechanic(context)),
      },
      { id: `question-${index}` }
    ),
    toolUse
  );
}

/** Stateless probe script; call it only when isGroundedServerRequest(context) is true. */
export function groundedServerStep(options: GroundedOptions) {
  return (context: Context): AssistantMessage => {
    if (systemText(context).startsWith(CHECKER_PROMPT)) {
      return checker(context);
    }
    const results = successful(context);
    if (results.some((message) => message.toolName === "probe_done")) {
      return fauxAssistantMessage(options.closingText);
    }
    if (!results.some((message) => message.toolName === "probe_prepare")) {
      return (
        discoveryStep(options, context, results) ??
        prepareStep(options, context)
      );
    }
    const checks = results.filter(
      (message) => message.toolName === "probe_question_check"
    ).length;
    const answered = results.filter(
      (message) => message.toolName === "probe" || message.toolName === "recall"
    ).length;
    if (answered === options.questions.length) {
      return fauxAssistantMessage(
        fauxToolCall(
          "probe_done",
          { assessment: options.assessment },
          { id: "done" }
        ),
        toolUse
      );
    }
    return checks === answered
      ? checkStep(options, context, answered)
      : cardStep(options, context, answered);
  };
}

/** Probe steps while the source-grounded prober is active, otherwise the supplied teacher. */
export function groundedServerJourney(
  options: GroundedOptions,
  teacher: (context: Context) => AssistantMessage
) {
  const probe = groundedServerStep(options);
  return (context: Context): AssistantMessage =>
    isGroundedServerRequest(context) ? probe(context) : teacher(context);
}

export const serverAssessment = {
  forLearner:
    "- You can follow independent cache reads.\n- You'll start by tracing shared requests, where your explanation got shaky.",
  strands: [
    {
      assessment: "Understands fan-out.",
      strand: "expiry",
    },
  ],
  summary: "Start with fan-out.",
} as const;

export const serverQuestions: readonly GroundedQuestion[] = [
  {
    correctAnswer: "many",
    explanation: "PRIVATE EXPLANATION: independent readers reach the database.",
    options: [
      { label: "One database request", value: "one" },
      { label: "Many database requests", value: "many" },
    ],
    stem: "What happens on concurrent cache misses?",
  },
  {
    correctAnswer: "wait",
    explanation: "PRIVATE EXPLANATION: later callers wait for one shared read.",
    options: [
      { label: "Start another read", value: "duplicate" },
      { label: "Wait for the shared read", value: "wait" },
    ],
    stem: "What do later callers do after one shared read starts?",
  },
];
