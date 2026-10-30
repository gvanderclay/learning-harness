import type { AgentMessage } from "@earendil-works/pi-agent-core";
import {
  type AssistantMessage,
  type ToolCall,
  type ToolResultMessage,
  validateToolArguments,
} from "@earendil-works/pi-ai";
import {
  correctValues,
  normalizeOptions,
  QUESTION_TOOLS,
  type QuizInput,
  quizInputProblems,
  quizTool,
  shuffleOptions,
} from "./quiz.ts";
import type { QuestionRecord, SessionRecord } from "./store.ts";

// Ticket 06: repair a record a crash left half-written, on its first load.
// Spec §6.6: "Tool calls left hanging by a crash are closed with an
// 'interrupted' result on the next load." LearnHarness never persists such a
// result: its convertToLlm (src/core/native-messages.ts, toLlmMessages)
// synthesizes INTERRUPTED_TEXT on the wire for every unanswered call of a
// completed generation, and derives the pending question from the dangling
// call itself. The spike persists the result instead, as the spec says.

/** The model-visible text of an interrupted call. */
export const INTERRUPTED_TEXT =
  "The tool call was interrupted: the backend stopped before it returned a result, so whether it ran, fully or partly, is unknown. " +
  "Before calling a tool with side effects again, inspect the current state to see what it already did.";

export interface Recovery {
  /** Calls closed with an interrupted result. */
  closed: string[];
  /** Quiz calls saved without their question entry, posed again. */
  reposed: string[];
}

/**
 * The question entry for a quiz call, or undefined when execution would have
 * rejected it. Runs the same steps as pi-agent-core's prepareToolCall
 * (dist/agent-loop.js): the tool's prepareArguments, then pi-ai's
 * validateToolArguments against its schema, then quiz.execute's
 * quizInputProblems. Used by Session.questionFor and by recovery.
 */
export function questionFromCall(call: ToolCall): QuestionRecord | undefined {
  let input: QuizInput;
  try {
    const prepared = quizTool.prepareArguments
      ? quizTool.prepareArguments(call.arguments)
      : call.arguments;
    input = validateToolArguments(quizTool, {
      ...call,
      arguments: prepared as ToolCall["arguments"],
    }) as QuizInput;
    if (quizInputProblems(input).length > 0) {
      return;
    }
  } catch {
    return;
  }
  return {
    askedAt: new Date().toISOString(),
    correctValues: correctValues(input),
    explanation: input.explanation,
    multiSelect: input.multiSelect === true,
    options: shuffleOptions(normalizeOptions(input.options), call.id),
    question: input.question,
    questionType: input.type,
    tool: "quiz",
    toolCallId: call.id,
    ...(input.details === undefined ? {} : { details: input.details }),
  };
}

/**
 * Closes every tool call that has no result in its own message's result
 * batch (the toolResult messages right after it) and is not the open
 * question at the record's end. Results are matched per batch, not by a
 * global id set, so a reused call id cannot borrow an older call's result.
 *
 * - Assistant messages that ended in error or abort are skipped: pi-ai's
 *   transformMessages (dist/api/transform-messages.js) drops them from the
 *   wire, so a result for one of their calls would be an orphan.
 * - A quiz call whose question entry was never saved (a crash between the
 *   call's message_end and the placeholder's) is posed again when execution
 *   would have accepted it; never from a "length" stop, whose calls
 *   pi-agent-core fails as possibly truncated.
 *
 * Mutates the record; idempotent.
 */
export function recoverRecord(record: SessionRecord): Recovery {
  const recovery: Recovery = { closed: [], reposed: [] };
  const open = new Set(
    record.questions.filter((q) => !q.answer).map((q) => q.toolCallId)
  );
  for (let i = 0; i < record.messages.length; i += 1) {
    const message = record.messages[i] as AgentMessage;
    if (
      message.role !== "assistant" ||
      message.stopReason === "error" ||
      message.stopReason === "aborted"
    ) {
      continue;
    }
    let end = i + 1;
    const batch = new Set<string>();
    for (
      let m = record.messages[end];
      m?.role === "toolResult";
      m = record.messages[end]
    ) {
      batch.add(m.toolCallId);
      end += 1;
    }
    const atRecordEnd = end === record.messages.length;
    const inserted: ToolResultMessage[] = [];
    for (const block of message.content) {
      if (block.type !== "toolCall" || batch.has(block.id)) {
        continue;
      }
      // The open question: the record ends at its unanswered call.
      if (atRecordEnd && open.has(block.id)) {
        continue;
      }
      if (repose(record, message, block, atRecordEnd)) {
        open.add(block.id);
        recovery.reposed.push(block.id);
        continue;
      }
      inserted.push({
        content: [{ text: INTERRUPTED_TEXT, type: "text" }],
        details: { interrupted: true },
        isError: true,
        role: "toolResult",
        timestamp: Date.now(),
        toolCallId: block.id,
        toolName: block.name,
      });
      batch.add(block.id);
      recovery.closed.push(block.id);
    }
    record.messages.splice(end, 0, ...inserted);
    i = end + inserted.length - 1;
  }
  return recovery;
}

function repose(
  record: SessionRecord,
  message: AssistantMessage,
  call: ToolCall,
  atRecordEnd: boolean
): boolean {
  if (
    !(atRecordEnd && QUESTION_TOOLS.includes(call.name)) ||
    message.stopReason === "length" ||
    record.questions.some((q) => q.toolCallId === call.id)
  ) {
    return false;
  }
  const question = questionFromCall(call);
  if (!question) {
    return false;
  }
  record.questions.push(question);
  return true;
}
