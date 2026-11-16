// Adapted from LearnHarness cb25c8e, tests/claude-code-transcript.test.ts (AGPL-3.0).
/**
 * Claude Code transcript replay (src/agent/claude-code/transcript.ts).
 *
 * The CLI makes one model call per input user message, so earlier turns are
 * rendered as labelled text inside the single user message it receives.
 */
import assert from "node:assert/strict";
import test from "node:test";

import type {
  AssistantMessage,
  Message,
  SystemMessage,
  Tool,
  ToolResultMessage,
  UserMessage,
} from "@earendil-works/pi-ai";

import {
  toClaudeInput,
  toStreamJsonLine,
} from "../src/claude-code/transcript.ts";

const READ_TOOL: Tool = {
  description: "Read a file",
  name: "read",
  parameters: { properties: {}, type: "object" },
};
const WRITE_TOOL: Tool = {
  description: "Write a file",
  name: "write",
  parameters: { properties: {}, type: "object" },
};

function system(fields: Partial<SystemMessage>): SystemMessage {
  return { content: "", role: "system", timestamp: 0, ...fields };
}

function user(content: UserMessage["content"]): UserMessage {
  return { content, role: "user", timestamp: 0 };
}

function assistant(content: AssistantMessage["content"]): AssistantMessage {
  return {
    api: "claude-code-cli",
    content,
    model: "opus",
    provider: "claude-code",
    role: "assistant",
    stopReason: "stop",
    timestamp: 0,
    usage: {
      cacheRead: 0,
      cacheWrite: 0,
      cost: { cacheRead: 0, cacheWrite: 0, input: 0, output: 0, total: 0 },
      input: 0,
      output: 0,
      totalTokens: 0,
    },
  };
}

function toolResult(
  toolName: string,
  content: ToolResultMessage["content"],
  isError = false
): ToolResultMessage {
  return {
    content,
    isError,
    role: "toolResult",
    timestamp: 0,
    toolCallId: `${toolName}-1`,
    toolName,
  };
}

test("system prompt joins all system content, then the live sections", () => {
  const messages: Message[] = [
    system({
      content: "You are a tutor.",
      sections: { goals: "Teach TCP.", style: "Be brief." },
    }),
    user("hi"),
    system({
      content: "The learner switched topics.",
      sections: { goals: "Teach TLS.", style: null },
    }),
    user("next"),
  ];
  assert.equal(
    toClaudeInput(messages).systemPrompt,
    "You are a tutor.\n\nThe learner switched topics.\n\nTeach TLS."
  );
});

test("tools reflect toolsAdded minus toolsRemoved", () => {
  const messages: Message[] = [
    system({ content: "p", toolsAdded: [READ_TOOL, WRITE_TOOL] }),
    user("hi"),
    system({ toolsRemoved: [{ name: "read" }] }),
    user("next"),
  ];
  assert.deepEqual(
    toClaudeInput(messages).tools.map((t) => t.name),
    ["write"]
  );
});

test("single user message passes through as text", () => {
  const input = toClaudeInput([
    system({ content: "p" }),
    user("what is a socket?"),
  ]);
  assert.deepEqual(input.userContent, [
    { text: "what is a socket?", type: "text" },
  ]);
});

test("history renders user, assistant text, tool call name+JSON args and tool result text in order before the latest user message", () => {
  const messages: Message[] = [
    user([{ text: "open notes.md", type: "text" }]),
    assistant([
      { text: "Reading it.", type: "text" },
      {
        arguments: { path: "notes.md" },
        id: "read-1",
        name: "read",
        type: "toolCall",
      },
    ]),
    toolResult("read", [{ text: "# Notes", type: "text" }]),
    assistant([{ text: "It has a heading.", type: "text" }]),
    user("summarise it"),
  ];
  const expected = [
    "[user]\nopen notes.md",
    "[assistant]\nReading it.",
    '[tool call read] {"path":"notes.md"}',
    "[tool result read]\n# Notes",
    "[assistant]\nIt has a heading.",
    "[user]\nsummarise it",
  ].join("\n\n");
  assert.deepEqual(toClaudeInput(messages).userContent, [
    { text: expected, type: "text" },
  ]);
});

test("error tool results are marked as errors in the replay", () => {
  const messages: Message[] = [
    user("open missing.md"),
    assistant([
      {
        arguments: { path: "missing.md" },
        id: "read-1",
        name: "read",
        type: "toolCall",
      },
    ]),
    toolResult("read", [{ text: "ENOENT", type: "text" }], true),
    user("why?"),
  ];
  const expected = [
    "[user]\nopen missing.md",
    '[tool call read] {"path":"missing.md"}',
    "[tool result read error]\nENOENT",
    "[user]\nwhy?",
  ].join("\n\n");
  assert.deepEqual(toClaudeInput(messages).userContent, [
    { text: expected, type: "text" },
  ]);
});

test("images in user and tool-result content become base64 image blocks", () => {
  const messages: Message[] = [
    user([
      { text: "look", type: "text" },
      { data: "AAAA", mimeType: "image/png", type: "image" },
    ]),
    assistant([
      { arguments: {}, id: "shot-1", name: "screenshot", type: "toolCall" },
    ]),
    toolResult("screenshot", [
      { data: "BBBB", mimeType: "image/jpeg", type: "image" },
    ]),
    user("compare"),
  ];
  assert.deepEqual(toClaudeInput(messages).userContent, [
    { text: "[user]\nlook", type: "text" },
    {
      source: { data: "AAAA", media_type: "image/png", type: "base64" },
      type: "image",
    },
    {
      text: "[tool call screenshot] {}\n\n[tool result screenshot]",
      type: "text",
    },
    {
      source: { data: "BBBB", media_type: "image/jpeg", type: "base64" },
      type: "image",
    },
    { text: "[user]\ncompare", type: "text" },
  ]);
});

test("transcript ending on a tool result renders as history with no trailing user turn", () => {
  const messages: Message[] = [
    user("open notes.md"),
    assistant([
      {
        arguments: { path: "notes.md" },
        id: "read-1",
        name: "read",
        type: "toolCall",
      },
    ]),
    toolResult("read", [{ text: "# Notes", type: "text" }]),
  ];
  const expected = [
    "[user]\nopen notes.md",
    '[tool call read] {"path":"notes.md"}',
    "[tool result read]\n# Notes",
  ].join("\n\n");
  assert.deepEqual(toClaudeInput(messages).userContent, [
    { text: expected, type: "text" },
  ]);
});

test("thinking blocks are omitted from replay", () => {
  const messages: Message[] = [
    user("hi"),
    assistant([
      { thinking: "secret plan", type: "thinking" },
      { text: "Hello.", type: "text" },
    ]),
    user("bye"),
  ];
  assert.deepEqual(toClaudeInput(messages).userContent, [
    { text: "[user]\nhi\n\n[assistant]\nHello.\n\n[user]\nbye", type: "text" },
  ]);
});

test('toStreamJsonLine emits {"type":"user","message":{"role":"user","content":[...]}}', () => {
  assert.deepEqual(
    JSON.parse(toStreamJsonLine([{ text: "hi", type: "text" }])),
    {
      message: { content: [{ text: "hi", type: "text" }], role: "user" },
      type: "user",
    }
  );
});
