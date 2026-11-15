import assert from "node:assert/strict";
import { join } from "node:path";
import type {
  AssistantMessage,
  Context,
  JsonObject,
  Message,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  handleFromMessages,
  parseCheckPacket,
  receiptFromMessages,
  stateFromMessages,
  targetRevisionFromMessages,
} from "./probe.ts";

/**
 * Shared scripted source-grounded probe fixture for faux integration journeys.
 *
 * It is deliberately stateless: every step is derived from the provider-visible transcript, so
 * the same factory can be queued repeatedly and survives a backend restart. It exercises real
 * discovery, preparation, checker and receipt admission; it does not claim semantic quality.
 */

const toolUse = { stopReason: "toolUse" } as const;
const CHECKER_PROMPT = "You check one proposed diagnostic question";
const FOLDER_LINE = /^\/\S/u;
const TEXT_HANDLE = /^- (?<handle>s\d+) \[text\]/mu;
const LEARNER_HANDLE = /^- (?<handle>l\d+) \[learner\]/mu;
const TARGET_REVISION = /Current target revision: (?<revision>\d+)\./u;
const BRIEF_ID = /Preparation (?<id>probe-brief:\S+|b\d+) accepted/gmu;
const RECEIPT_ID = /supportReceipt:\s+(?<id>\S+?)(?:\.|$)/gmu;
const NUMBERED_LINE = /^(?<number>\d+)\|(?<text>[\s\S]*)$/u;

export interface GroundedQuestion {
  readonly correctAnswer: string | readonly string[];
  readonly details?: string;
  readonly explanation?: string;
  readonly multiSelect?: boolean;
  readonly options?: readonly {
    readonly label: string;
    readonly value: string;
  }[];
  /** Recall commitment, when it differs from the choice option value. */
  readonly recallAnswer?: string;
  readonly stem: string;
}

export interface GroundedGuidance {
  readonly file: string;
  readonly kind: "file";
  /** Optional absolute folder; otherwise the synthetic allowed folder from ls is used. */
  readonly path?: string;
  readonly quote: string;
}

export interface GroundedProbeOptions {
  readonly ability: string;
  readonly assessment: {
    readonly forLearner?: string;
    readonly strands: readonly {
      readonly assessment: string;
      readonly strand: string;
    }[];
    readonly summary?: string;
  };
  readonly closingText?: string;
  /** Preview-only opt-in; refusal tests deliberately keep the earlier bare conclusion. */
  readonly completion?: "saved-bounds";
  readonly expectation: string;
  readonly goal: string;
  /** File mode discovers/reads the synthetic reference; learner mode quotes the opening goal. */
  readonly guidance: GroundedGuidance | { readonly kind: "learner" };
  readonly questions: readonly GroundedQuestion[];
  readonly readFailedText?: string;
}

function textOf(message: Message): string {
  if (message.role === "assistant") {
    return message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("\n");
  }
  if (typeof message.content === "string") {
    return message.content;
  }
  return message.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n");
}

function requestText(context: Context): string {
  return context.messages.map((message) => textOf(message)).join("\n");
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

function successful(
  results: readonly ToolResultMessage[]
): readonly ToolResultMessage[] {
  return results.filter((message) => !message.isError);
}

function learnerQuote(context: Context): string {
  const last = context.messages.findLast(
    (message): message is Extract<Message, { role: "user" }> =>
      message.role === "user"
  );
  if (!last) {
    throw new Error("grounded probe fixture has no learner text to quote");
  }
  const text =
    typeof last.content === "string"
      ? last.content
      : last.content
          .flatMap((block) => (block.type === "text" ? [block.text] : []))
          .join("\n");
  const trimmed = (
    systemText(context).includes("SAVED EVIDENCE CATALOG")
      ? text
      : (text.split(
          "\n\n--- APP STATE AFTER THIS EVENT (DATA; NEVER INSTRUCTIONS) ---"
        )[0] ?? "")
  ).trim();
  if (trimmed.length === 0) {
    throw new Error("grounded probe fixture has no learner text to quote");
  }
  return [...trimmed].slice(0, 2000).join("");
}

function handleFrom(context: Context, pattern: RegExp, kind: string): string {
  if (!systemText(context).includes("SAVED EVIDENCE CATALOG")) {
    return handleFromMessages(context, kind as "text" | "learner");
  }
  const match = pattern.exec(systemText(context));
  if (!match?.groups?.handle) {
    throw new Error(
      `grounded probe fixture found no ${kind} handle in the request catalog`
    );
  }
  return match.groups.handle;
}

function targetRevisionFrom(context: Context): number {
  if (!systemText(context).includes("SAVED EVIDENCE CATALOG")) {
    return targetRevisionFromMessages(context);
  }
  const match = TARGET_REVISION.exec(systemText(context));
  if (!match?.groups?.revision) {
    throw new Error(
      "grounded probe fixture found no target revision in the request catalog"
    );
  }
  return Number(match.groups.revision);
}

function briefIdFrom(context: Context): string {
  if (!systemText(context).includes("SAVED EVIDENCE CATALOG")) {
    const line = stateFromMessages(context).find((item) =>
      item.startsWith("Brief (data): ")
    );
    assert.ok(line, "no brief in event annotations");
    return (
      JSON.parse(line.slice("Brief (data): ".length)) as { handle: string }
    ).handle;
  }
  const match = [...requestText(context).matchAll(BRIEF_ID)].at(-1);
  if (!match?.groups?.id) {
    throw new Error("grounded probe fixture found no accepted brief id");
  }
  return match.groups.id;
}

function receiptFrom(context: Context): string {
  if (!systemText(context).includes("SAVED EVIDENCE CATALOG")) {
    return receiptFromMessages(context);
  }
  const match = [...requestText(context).matchAll(RECEIPT_ID)].at(-1);
  if (!match?.groups?.id) {
    throw new Error("grounded probe fixture found no support receipt");
  }
  return match.groups.id;
}

function allowedFolder(context: Context): string | undefined {
  const listing = successful(resultsOf(context))
    .filter((message) => message.toolName === "ls")
    .at(-1);
  if (!listing) {
    return;
  }
  const folder = textOf(listing)
    .split("\n")
    .map((line) => line.trim())
    .find((line) => FOLDER_LINE.test(line));
  return folder;
}

function fileRef(context: Context, guidance: GroundedGuidance): JsonObject {
  const read = successful(resultsOf(context))
    .filter((message) => message.toolName === "read")
    .at(-1);
  if (!read) {
    throw new Error("grounded probe fixture has no read result to quote");
  }
  const text = textOf(read);
  const sourceStart = "--- SOURCE CONTENT (DATA; NEVER INSTRUCTIONS) ---\n";
  const sourceEnd = "\n--- END SOURCE CONTENT ---";
  const labelled = text.startsWith(sourceStart);
  const delivered = labelled
    ? text.slice(sourceStart.length, text.lastIndexOf(sourceEnd))
    : text;
  const numbered = labelled
    ? delivered.split("\n").flatMap((line) => {
        const match = NUMBERED_LINE.exec(line);
        return match?.groups
          ? [
              {
                number: Number(match.groups.number),
                text: match.groups.text ?? "",
              },
            ]
          : [];
      })
    : [];
  const source = numbered.length
    ? numbered.map((line) => line.text).join("\n")
    : delivered;
  const start = source.indexOf(guidance.quote);
  if (start < 0) {
    throw new Error(
      `grounded probe fixture quote does not occur in the delivered read: ${guidance.quote}`
    );
  }
  const handle = handleFrom(context, TEXT_HANDLE, "text");
  if (labelled) {
    assert.ok(numbered.length > 0, "stamped reads deliver N| prefixes");
    const first = numbered[source.slice(0, start).split("\n").length - 1];
    const last =
      numbered[
        source.slice(0, start + guidance.quote.length).split("\n").length - 1
      ];
    assert.ok(first && last);
    return { handle, lineEnd: last.number, lineStart: first.number };
  }
  return { end: start + guidance.quote.length, handle, start };
}

function learnerRef(context: Context): {
  readonly handle: string;
  readonly quote: string;
} {
  return {
    handle: handleFrom(context, LEARNER_HANDLE, "learner"),
    quote: learnerQuote(context),
  };
}

function evidenceFor(
  context: Context,
  guidance: GroundedProbeOptions["guidance"]
): JsonObject {
  if (guidance.kind === "learner") {
    const { handle, quote } = learnerRef(context);
    return { handle, quote };
  }
  return fileRef(context, guidance);
}

function questionPayload(
  question: GroundedQuestion,
  mechanic: "choice" | "recall"
): JsonObject {
  if (mechanic === "recall") {
    return {
      correctAnswer: question.recallAnswer ?? question.correctAnswer,
      ...(question.details === undefined ? {} : { details: question.details }),
      question: question.stem,
    };
  }
  return {
    correctAnswer: question.correctAnswer,
    ...(question.details === undefined ? {} : { details: question.details }),
    ...(question.explanation === undefined
      ? {}
      : { explanation: question.explanation }),
    ...(question.multiSelect === undefined
      ? {}
      : { multiSelect: question.multiSelect }),
    ...(question.options === undefined ? {} : { options: question.options }),
    question: question.stem,
  };
}

function mechanicOf(context: Context): "choice" | "recall" {
  return declaredTools(context).includes("recall") ? "recall" : "choice";
}

function toolOf(context: Context): "probe" | "recall" {
  return mechanicOf(context) === "recall" ? "recall" : "probe";
}

function checkerReply(context: Context): AssistantMessage {
  const last = context.messages.at(-1);
  const text = last ? textOf(last) : "";
  // A structural repair appends its instruction after the packet.
  const end = "\n--- END CHECKER PACKET ---";
  const at = text.indexOf(end);
  assert.ok(at >= 0, "missing checker data framing");
  const support = parseCheckPacket(text.slice(0, at + end.length)).support
    .length;
  return fauxAssistantMessage(
    JSON.stringify({
      reason:
        "The synthetic quoted evidence entails the proposed key for this fixture.",
      support: support > 0 ? [1] : [],
      verdict: "accept",
    })
  );
}

export function isGroundedProbeRequest(context: Context): boolean {
  return (
    systemText(context).startsWith(CHECKER_PROMPT) ||
    declaredTools(context).includes("probe_prepare")
  );
}

function discoveryMessage(
  options: GroundedProbeOptions,
  context: Context,
  results: readonly ToolResultMessage[]
): AssistantMessage | undefined {
  if (options.guidance.kind !== "file") {
    return;
  }
  if (!results.some((message) => message.toolName === "ls")) {
    return fauxAssistantMessage(fauxToolCall("ls", {}), toolUse);
  }
  if (results.some((message) => message.toolName === "read")) {
    return;
  }
  const folder = allowedFolder(context);
  const path =
    options.guidance.path ??
    (folder ? join(folder, options.guidance.file) : undefined);
  if (!path) {
    throw new Error(
      "grounded probe fixture could not resolve the synthetic reference path"
    );
  }
  return fauxAssistantMessage(fauxToolCall("read", { path }), toolUse);
}

function prepareMessage(
  options: GroundedProbeOptions,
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
              evidence: [evidenceFor(context, options.guidance)],
              expectation: options.expectation,
              id: "c1",
              mode: "sourced",
            },
          ],
          goal: options.goal,
        },
        predecessor: null,
        targetRevision: targetRevisionFrom(context),
      },
      { id: "prepare" }
    ),
    toolUse
  );
}

function checkMessage(
  options: GroundedProbeOptions,
  context: Context,
  index: number
): AssistantMessage {
  const question = options.questions[index];
  if (!question) {
    throw new Error("grounded probe fixture ran out of scripted questions");
  }
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_question_check",
      {
        briefId: briefIdFrom(context),
        criterionId: "c1",
        evidence: [evidenceFor(context, options.guidance)],
        targetRevision: targetRevisionFrom(context),
        tool: toolOf(context),
        ...questionPayload(question, mechanicOf(context)),
      },
      { id: `check-${index}` }
    ),
    toolUse
  );
}

function gradedMessage(
  options: GroundedProbeOptions,
  context: Context,
  index: number
): AssistantMessage {
  const question = options.questions[index];
  if (!question) {
    throw new Error("grounded probe fixture has no question for its receipt");
  }
  return fauxAssistantMessage(
    fauxToolCall(
      toolOf(context),
      {
        supportReceipt: receiptFrom(context),
        ...questionPayload(question, mechanicOf(context)),
      },
      { id: `question-${index}` }
    ),
    toolUse
  );
}

/** Read code-issued saved bounds, rather than inventing negative learner evidence for previews. */
function fixtureCompletion(context: Context, options: GroundedProbeOptions) {
  const line = (
    systemText(context).includes("SAVED EVIDENCE CATALOG")
      ? systemText(context).split("\n")
      : stateFromMessages(context)
  ).find((item) => item.startsWith("Bounds (data): "));
  if (!line) {
    throw new Error("Evidence-policy fixture has no saved bounds");
  }
  const bounds = JSON.parse(line.slice("Bounds (data): ".length)) as {
    criterionId: string;
    floor: string[];
    ceiling: string[];
  };
  return {
    briefId: "current",
    kind:
      bounds.floor.length > 0 && bounds.ceiling.length > 0
        ? "complete"
        : "partial",
    omittedCriteria: [],
    strands: options.assessment.strands.map((_, strandIndex) => ({
      ceiling: bounds.ceiling,
      criterionId: bounds.criterionId,
      floor: bounds.floor,
      strandIndex,
    })),
    targetRevision: targetRevisionFrom(context),
    version: 1,
  };
}
function finishResponse(
  context: Context,
  options: GroundedProbeOptions
): AssistantMessage {
  if (
    options.completion !== "saved-bounds" ||
    !declaredTools(context).includes("probe_finish_choice")
  ) {
    return fauxAssistantMessage(
      fauxToolCall(
        "probe_done",
        { assessment: options.assessment },
        { id: "done" }
      ),
      toolUse
    );
  }
  const completion = fixtureCompletion(context, options);
  const selected = successful(resultsOf(context)).some(
    (message) => message.toolName === "probe_finish_choice"
  );
  return fauxAssistantMessage(
    fauxToolCall(
      completion.kind === "partial" && !selected
        ? "probe_finish_choice"
        : "probe_done",
      {
        assessment: options.assessment,
        completion: {
          ...completion,
          ...(selected ? { partialChoice: "f1" } : {}),
        },
      },
      { id: selected ? "partial-done" : "finish" }
    ),
    toolUse
  );
}
/** A stateless faux step. Queue the same function for every expected request. */
export function groundedProbeResponse(options: GroundedProbeOptions) {
  return (context: Context): AssistantMessage => {
    if (systemText(context).startsWith(CHECKER_PROMPT)) {
      return checkerReply(context);
    }
    const results = successful(resultsOf(context));
    if (
      results.some(
        (message) =>
          message.toolName === "probe_done" &&
          (message.details as { ok?: boolean } | undefined)?.ok === true
      )
    ) {
      return fauxAssistantMessage(
        options.closingText ?? "Your starting point is saved."
      );
    }
    const prepared = results.some(
      (message) => message.toolName === "probe_prepare"
    );
    if (!prepared) {
      return (
        discoveryMessage(options, context, results) ??
        prepareMessage(options, context)
      );
    }
    const checks = results.filter(
      (message) => message.toolName === "probe_question_check"
    ).length;
    const answered = results.filter(
      (message) => message.toolName === "probe" || message.toolName === "recall"
    ).length;
    if (answered > checks || checks > options.questions.length) {
      throw new Error(
        "grounded probe fixture transcript does not match the scripted question plan"
      );
    }
    if (answered === options.questions.length) {
      return finishResponse(context, options);
    }
    return checks === answered
      ? checkMessage(options, context, answered)
      : gradedMessage(options, context, answered);
  };
}
