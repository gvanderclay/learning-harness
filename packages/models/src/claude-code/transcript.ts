// Copied from LearnHarness cb25c8e, src/agent/claude-code/transcript.ts (AGPL-3.0).
import type {
  ImageContent,
  Message,
  TextContent,
  Tool,
} from "@earendil-works/pi-ai";
import {
  getCurrentSystemPrompt,
  getCurrentTools,
} from "@earendil-works/pi-ai/utils/transcript";

export type ClaudeContentBlock =
  | { type: "text"; text: string }
  | {
      type: "image";
      source: { type: "base64"; media_type: string; data: string };
    };

export interface ClaudeInput {
  systemPrompt: string;
  tools: Tool[];
  userContent: ClaudeContentBlock[];
}

type ReplayPart = string | ImageContent;

function toImageBlock(image: ImageContent): ClaudeContentBlock {
  return {
    source: { data: image.data, media_type: image.mimeType, type: "base64" },
    type: "image",
  };
}

function getLabelledParts(
  label: string,
  content: string | (TextContent | ImageContent)[]
): ReplayPart[] {
  if (typeof content === "string") {
    return [`${label}\n${content}`];
  }

  const text = content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n");
  const images = content.filter((block) => block.type === "image");

  return [text ? `${label}\n${text}` : label, ...images];
}

function getReplayParts(message: Message): ReplayPart[] {
  switch (message.role) {
    case "user":
      return getLabelledParts("[user]", message.content);

    case "assistant":
      return message.content.flatMap((block) => {
        if (block.type === "text") {
          return [`[assistant]\n${block.text}`];
        }
        if (block.type === "toolCall") {
          return [
            `[tool call ${block.name}] ${JSON.stringify(block.arguments)}`,
          ];
        }
        return [];
      });

    case "toolResult": {
      const label = message.isError
        ? `[tool result ${message.toolName} error]`
        : `[tool result ${message.toolName}]`;
      return getLabelledParts(label, message.content);
    }
    default:
      return [];
  }
}

function toContentBlocks(parts: ReplayPart[]): ClaudeContentBlock[] {
  const blocks: ClaudeContentBlock[] = [];
  let pendingText: string[] = [];

  const flushText = () => {
    if (pendingText.length > 0) {
      blocks.push({ text: pendingText.join("\n\n"), type: "text" });
    }
    pendingText = [];
  };

  for (const part of parts) {
    if (typeof part === "string") {
      pendingText.push(part);
    } else {
      flushText();
      blocks.push(toImageBlock(part));
    }
  }

  flushText();

  return blocks;
}

function toUnlabelledBlocks(
  content: string | (TextContent | ImageContent)[]
): ClaudeContentBlock[] {
  if (typeof content === "string") {
    return [{ text: content, type: "text" }];
  }

  return content.map((block) =>
    block.type === "text"
      ? { text: block.text, type: "text" }
      : toImageBlock(block)
  );
}

function toUserContent(conversation: Message[]): ClaudeContentBlock[] {
  const [first] = conversation;
  if (conversation.length === 1 && first?.role === "user") {
    return toUnlabelledBlocks(first.content);
  }

  return toContentBlocks(conversation.flatMap(getReplayParts));
}

export function toClaudeInput(messages: Message[]): ClaudeInput {
  const conversation = messages.filter((message) => message.role !== "system");

  return {
    systemPrompt: getCurrentSystemPrompt(messages),
    tools: getCurrentTools(messages),
    userContent: toUserContent(conversation),
  };
}

export function toStreamJsonLine(content: ClaudeContentBlock[]): string {
  return JSON.stringify({ message: { content, role: "user" }, type: "user" });
}
