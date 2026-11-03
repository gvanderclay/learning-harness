import type {
  AgentContext,
  AgentMessage,
  PrepareRequestContext,
} from "@earendil-works/pi-agent-core";
import {
  type AssistantMessage,
  createInitialSystemMessage,
  type Message,
  type ToolResultMessage,
  toToolDeclaration,
} from "@earendil-works/pi-ai";
import {
  type ProbeGate,
  type ProbeTurn,
  phase,
  projectHistory,
} from "@learning-harness/phases";
import type { RecordView, TranscriptEntry } from "@learning-harness/record";
import { Type } from "typebox";
import { Value } from "typebox/value";

type AssistantEntry = Extract<TranscriptEntry, { kind: "assistant" }>;

const placeholderSchema = Type.Object({
  kind: Type.Literal("question-placeholder"),
});

function isPlaceholder(message: AgentMessage): message is ToolResultMessage {
  return (
    message.role === "toolResult" &&
    !message.isError &&
    Value.Check(placeholderSchema, message.details)
  );
}

function runsTools(message: AssistantMessage): boolean {
  return message.stopReason !== "error" && message.stopReason !== "aborted";
}

function callIds(message: AssistantMessage): string[] {
  return message.content.flatMap((block) =>
    block.type === "toolCall" ? [block.id] : []
  );
}

/** Calls execute right after their assistant message is saved, so the executing batch is always
 * the record's last assistant entry. A provider may reuse ids across messages; looking only here
 * never matches an older call. */
function executingBatch(view: RecordView): AssistantEntry {
  const last = view.entries.findLast((entry) => entry.kind === "assistant");
  if (!(last?.kind === "assistant" && runsTools(last.message))) {
    throw new Error("No saved assistant message is running tools.");
  }
  return last;
}

export function readGate(view: RecordView, rawToolCallId: string): ProbeGate {
  const batch = executingBatch(view);
  const ordinal = callIds(batch.message).indexOf(rawToolCallId);
  if (ordinal === -1) {
    throw new Error(
      `Tool call ${rawToolCallId} is not in the executing batch.`
    );
  }
  const current = phase(view);
  return {
    conclusion: current.kind === "plan" ? current.conclusion : null,
    pendingQuestions: view.questions.filter((state) => state.kind === "pending")
      .length,
    source: { assistantId: batch.id, ordinal },
  };
}

/** The model's view of the committed record: one leading system message for the current phase,
 * then the saved transcript. Failed and aborted replies are dropped, as pi-ai drops them from the
 * wire, so the history ends at the input the run answers. Saved views are frozen; the Agent gets
 * its own copy. */
export function agentMessages(plan: ProbeTurn, view: RecordView): Message[] {
  const system = createInitialSystemMessage(
    plan.systemPrompt,
    plan.tools.map(toToolDeclaration)
  );
  const saved = projectHistory(view).filter(
    (message) => message.role !== "assistant" || runsTools(message)
  );
  return [...(system ? [system] : []), ...structuredClone(saved)];
}

/**
 * Before every provider request, rebuild the context from the committed record. Question
 * placeholders are never saved, so a batch that mixed a valid and an invalid question would lose
 * the valid one's result on rebuild. Restore those that follow the run's latest assistant message
 * while the record still has no result for their call; saving the next assistant message closes
 * them as interrupted, and they drop out.
 */
export function preparePersistedRequest(input: {
  readonly plan: ProbeTurn;
  readonly committed: RecordView;
  readonly current: PrepareRequestContext;
  readonly savedIds: WeakMap<AgentMessage, string>;
}): { readonly context: AgentContext } {
  const { committed, current, plan, savedIds } = input;
  const messages: AgentMessage[] = agentMessages(plan, committed);
  const tools = current.context.tools ? { tools: current.context.tools } : {};
  const live = current.context.messages;
  const at = live.findLastIndex((message) => message.role === "assistant");
  const owner = live[at];
  const start = committed.entries.findLastIndex(
    (entry) => entry.kind === "assistant"
  );
  const batch = committed.entries[start];
  const results = committed.entries.slice(start + 1);
  if (
    !(owner && batch?.kind === "assistant") ||
    savedIds.get(owner) !== batch.id ||
    !results.every((entry) => entry.kind === "tool")
  ) {
    return { context: { messages, ...tools } };
  }
  const ids = callIds(batch.message);
  const saved = results.map((entry, index) => ({
    message: messages[messages.length - results.length + index],
    ordinal: entry.source.ordinal,
  }));
  const restored = live.slice(at + 1).flatMap((message) => {
    const ordinal = isPlaceholder(message)
      ? ids.indexOf(message.toolCallId)
      : -1;
    return ordinal === -1 || saved.some((result) => result.ordinal === ordinal)
      ? []
      : [{ message, ordinal }];
  });
  const ordered = [...saved, ...restored]
    .toSorted((left, right) => left.ordinal - right.ordinal)
    .flatMap(({ message }) => (message ? [message] : []));
  return {
    context: {
      messages: [
        ...messages.slice(0, messages.length - results.length),
        ...ordered,
      ],
      ...tools,
    },
  };
}
