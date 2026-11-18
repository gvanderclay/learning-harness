/**
 * LearnHarness a636647 src/core/compaction.ts:50–260, 328–365.
 * Its local Pi coding-agent 1.4.0 cut/estimator port (MIT, Mario Zechner).
 * License and adaptations: docs/compaction-accounting.md.
 */
import type { Message, Usage } from "@earendil-works/pi-ai";
import { projectHistory } from "@learning-harness/phases";
import {
  activeCompaction,
  type RecordView,
  type TranscriptEntry,
} from "@learning-harness/record";
import { wireEntries } from "./stall.ts";

export const KEEP_RECENT_TOKENS = 20_000;
export const COMPACTION_RESERVE_TOKENS = 16_384;
export const DEFAULT_COMPACTION_THRESHOLD_TOKENS = 150_000;
/** LearnHarness a636647 src/core/contracts/chat.ts:273–274. */
export const COMPACTED_HISTORY_HEADER =
  "[SESSION HISTORY COMPACTED] The transcript before this point was summarized to fit the context window; the summary below replaces it. Everything after this message is the verbatim recent transcript.";

export function calculateContextTokens(usage: Usage): number {
  return (
    usage.totalTokens ||
    usage.input + usage.output + usage.cacheRead + usage.cacheWrite
  );
}

function contentChars(content: Message["content"]): number {
  if (typeof content === "string") {
    return content.length;
  }
  return content.reduce((chars, block) => {
    if (block.type === "text") {
      return chars + block.text.length;
    }
    if (block.type === "image") {
      return chars + 4800;
    }
    return chars;
  }, 0);
}

function assistantChars(
  message: Extract<Message, { role: "assistant" }>
): number {
  return message.content.reduce((chars, block) => {
    if (block.type === "text") {
      return chars + block.text.length;
    }
    if (block.type === "thinking") {
      return chars + block.thinking.length;
    }
    if (block.type === "toolCall") {
      return chars + block.name.length + JSON.stringify(block.arguments).length;
    }
    return chars;
  }, 0);
}

/** Content only: record scaffolding and encrypted signatures are not tokenizer input estimates. */
export function estimateMessageTokens(message: Message): number {
  let chars =
    message.role === "assistant"
      ? assistantChars(message)
      : contentChars(message.content);
  if (message.role === "system") {
    for (const section of Object.values(message.sections ?? {})) {
      chars += section?.length ?? 0;
    }
    if (message.toolsAdded) {
      chars += JSON.stringify(message.toolsAdded).length;
    }
  }
  return Math.ceil(chars / 4);
}

export function effectiveThresholdTokens(contextWindow: number): number {
  return Math.min(
    DEFAULT_COMPACTION_THRESHOLD_TOKENS,
    Math.max(contextWindow - COMPACTION_RESERVE_TOKENS, 1)
  );
}

export function keptEntries(view: RecordView): readonly TranscriptEntry[] {
  const checkpoint = activeCompaction(view.compactions);
  const start = checkpoint
    ? view.entries.findIndex(
        (entry) => entry.id === checkpoint.result.firstKeptEntryId
      )
    : 0;
  return wireEntries(view.entries.slice(Math.max(0, start)));
}

export type EntryProjector = (
  entries: readonly TranscriptEntry[]
) => readonly Message[];

const rawProjection: EntryProjector = (entries) => projectHistory({ entries });

/** Provider usage already counted prompt/tools. A checkpoint invalidates all earlier anchors. */
export function projectedContextTokens(
  view: RecordView,
  messages: readonly Message[],
  project: EntryProjector = rawProjection,
  requestTailTokens = 0
): number {
  const checkpoint = activeCompaction(view.compactions);
  const after = checkpoint
    ? view.entries.findIndex((entry) => entry.id === checkpoint.afterEntryId)
    : -1;
  for (let i = view.entries.length - 1; i > after; i -= 1) {
    const entry = view.entries[i];
    if (
      entry?.kind !== "assistant" ||
      entry.message.stopReason === "error" ||
      entry.message.stopReason === "aborted"
    ) {
      continue;
    }
    const tokens = calculateContextTokens(entry.message.usage);
    if (!(tokens > 0)) {
      continue;
    }
    const tail = project(wireEntries(view.entries.slice(i + 1)));
    return (
      tokens +
      // The request-only tail has no saved entry. Count it conservatively even
      // if the previous provider total included a prior copy of the packet.
      requestTailTokens +
      tail.reduce((total, message) => total + estimateMessageTokens(message), 0)
    );
  }
  return messages.reduce(
    (total, message) => total + estimateMessageTokens(message),
    0
  );
}

/** Pi/LearnHarness: backward size walk, then nearest user/assistant cut; never a tool result. */
export function compactionCutIndex(
  entries: readonly TranscriptEntry[],
  keepRecentTokens = KEEP_RECENT_TOKENS,
  project: EntryProjector = rawProjection
): number {
  const messages = project(entries);
  const points = entries.flatMap((entry, index) =>
    entry.kind === "tool" ? [] : [index]
  );
  const [first] = points;
  const last = points.at(-1);
  if (first === undefined || last === undefined) {
    return 0;
  }
  let cut = first;
  let accumulated = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message) {
      continue;
    }
    accumulated += estimateMessageTokens(message);
    if (accumulated >= keepRecentTokens) {
      cut = points.find((candidate) => candidate >= i) ?? last;
      break;
    }
  }
  return cut;
}

/** Thinking is private scratch; tool bodies are capped as in LearnHarness (2,000 characters). */
export function serializeForSummary(
  entries: readonly TranscriptEntry[]
): string {
  return projectHistory({ entries })
    .flatMap((message, index) => {
      if (message.role === "assistant") {
        const blocks = message.content.flatMap((block) => {
          if (block.type === "text") {
            return [block.text];
          }
          if (block.type === "toolCall") {
            return [
              `(tool call ${block.name}: ${JSON.stringify(block.arguments)})`,
            ];
          }
          return [];
        });
        return blocks.length ? [`[TUTOR] ${blocks.join("\n")}`] : [];
      }
      const text =
        typeof message.content === "string"
          ? message.content
          : message.content
              .map((block) =>
                block.type === "text" ? block.text : JSON.stringify(block)
              )
              .join("\n");
      if (message.role === "toolResult") {
        return [
          `[RESULT for ${message.toolName}${message.isError ? " (error)" : ""}] ${text.length > 2000 ? `${text.slice(0, 2000)}…[truncated]` : text}`,
        ];
      }
      const entry = entries[index];
      const label =
        entry?.kind === "user" && entry.origin === "learner"
          ? "LEARNER"
          : "SYSTEM NOTE";
      return [`[${label}] ${text}`];
    })
    .join("\n\n");
}
