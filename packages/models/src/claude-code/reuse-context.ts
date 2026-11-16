// Copied from LearnHarness cb25c8e, src/agent/claude-code/reuse-context.ts (AGPL-3.0).
import type {
  Api,
  Message,
  Model,
  TranscriptContext,
} from "@earendil-works/pi-ai";
import {
  getCurrentSystemPrompt,
  getCurrentTools,
} from "@earendil-works/pi-ai/utils/transcript";

/** Compare model-visible history, not app IDs, timestamps, usage, or Pi's added thinkingLevel. */
export function conversationForReuse(messages: Message[]): unknown[] {
  return messages.flatMap((message): unknown[] => {
    switch (message.role) {
      case "user":
        return [{ content: message.content, role: message.role }];
      case "assistant":
        return [{ content: message.content, role: message.role }];
      case "toolResult":
        return [
          {
            content: message.content,
            isError: message.isError,
            role: message.role,
            toolCallId: message.toolCallId,
            toolName: message.toolName,
          },
        ];
      default:
        return [];
    }
  });
}

export function configurationForReuse(
  model: Model<Api>,
  context: TranscriptContext,
  effort: string
): unknown {
  const systemPrompt = getCurrentSystemPrompt(context.messages);
  const tools = getCurrentTools(context.messages);
  // The wire is JSON: TypeBox's schema symbols are not CLI configuration.
  return JSON.parse(
    JSON.stringify({ effort, model, systemPrompt, tools })
  ) as unknown;
}
