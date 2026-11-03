import type {
  AgentContext,
  AgentMessage,
  PrepareRequestContext,
} from "@earendil-works/pi-agent-core";
import {
  type AssistantMessage,
  createInitialSystemMessage,
  type Message,
  type ToolCall,
  type ToolResultMessage,
  toToolDeclaration,
} from "@earendil-works/pi-ai";
import {
  type ProbeGate,
  type ProbeTurn,
  phase,
  projectHistory,
} from "@learning-harness/phases";
import { questionFromCall } from "@learning-harness/questions";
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

function completed(message: AssistantMessage): boolean {
  return message.stopReason !== "error" && message.stopReason !== "aborted";
}

const runsTools = completed;

/** Agent.continue refuses a transcript that ends at an assistant message. */
const continuableHistory = (message: Message): boolean =>
  message.role !== "assistant" || completed(message);

function callIds(message: AssistantMessage): string[] {
  return message.content.flatMap((block) =>
    block.type === "toolCall" ? [block.id] : []
  );
}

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

/** The saved card, not Pi's own argument check, decides whether a question is posed. Returns the
 * error the model gets when the record saved no card for this call. */
export function unsavedQuestion(
  view: RecordView,
  assistantId: string | undefined,
  call: ToolCall
): string | undefined {
  const batch = view.entries.find(
    (entry) => entry.kind === "assistant" && entry.id === assistantId
  );
  if (batch?.kind !== "assistant") {
    throw new Error(
      `Tool call ${call.id} belongs to no saved assistant message.`
    );
  }
  const source = {
    assistantId: batch.id,
    ordinal: callIds(batch.message).indexOf(call.id),
  };
  if (
    batch.questions.some(
      (question) => question.source.ordinal === source.ordinal
    )
  ) {
    return;
  }
  const built = questionFromCall(call, source, 0);
  const problems =
    built.kind === "invalid"
      ? built.problems
      : ["The question has no saved card."];
  return `Invalid tool input for tool "${call.name}":\n${problems.map((problem) => `- ${problem}`).join("\n")}`;
}

export function agentMessages(plan: ProbeTurn, view: RecordView): Message[] {
  const system = createInitialSystemMessage(
    plan.systemPrompt,
    plan.tools.map(toToolDeclaration)
  );
  const saved = projectHistory(view).filter(continuableHistory);
  return [...(system ? [system] : []), ...structuredClone(saved)];
}

interface Result {
  readonly message: AgentMessage | undefined;
  readonly ordinal: number;
}

/** Question placeholders are never saved, so rebuilding drops the valid half of a mixed batch. */
function unsavedPlaceholders(input: {
  readonly live: readonly AgentMessage[];
  readonly calls: readonly string[];
  readonly saved: readonly Result[];
}): Result[] {
  return input.live.flatMap((message) => {
    const ordinal = isPlaceholder(message)
      ? input.calls.indexOf(message.toolCallId)
      : -1;
    return ordinal === -1 ||
      input.saved.some((result) => result.ordinal === ordinal)
      ? []
      : [{ message, ordinal }];
  });
}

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
  const saved = results.map((entry, index) => ({
    message: messages[messages.length - results.length + index],
    ordinal: entry.source.ordinal,
  }));
  const restored = unsavedPlaceholders({
    calls: callIds(batch.message),
    live: live.slice(at + 1),
    saved,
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
