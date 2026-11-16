// Explicit live diagnostic. Never imported by the offline test gate.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import {
  type AssistantMessage,
  type Message,
  normalizeContext,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";
import { inspectClaudeInstallation } from "../src/claude-code/installation.ts";
import { createClaudeLauncher } from "../src/claude-code/launch.ts";
import { CLAUDE_CODE_MODELS } from "../src/claude-code/provider.ts";
import { createClaudeCodeStreamFunction } from "../src/claude-code/stream.ts";

const status = await inspectClaudeInstallation();
console.log(
  `Claude Code version: ${status.version ?? status.state} (minimum ${status.minimumVersion})`
);
assert.equal(
  status.state,
  "meets-minimum",
  "Install/update Claude Code outside this app."
);
const model = CLAUDE_CODE_MODELS.find((candidate) => candidate.id === "sonnet");
assert.ok(model);
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 120_000);
const lines: string[] = [];
const requests: unknown[] = [];
let spawns = 0;
const launch = createClaudeLauncher();
const stream = createClaudeCodeStreamFunction(
  async (args, options) => {
    spawns += 1;
    const child = await launch(args, options);
    if (child) {
      createInterface({ input: child.stdout }).on("line", (line) =>
        lines.push(line)
      );
    }
    return child;
  },
  { onMcpRequest: (request) => requests.push(request) }
);
const textOf = (message: AssistantMessage) =>
  message.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
const tools = [
  {
    description: "Return the verification code for the requested label.",
    name: "smoke_lookup",
    parameters: {
      additionalProperties: false,
      properties: { label: { type: "string" } },
      required: ["label"],
      type: "object",
    },
  },
];
async function turn(
  messages: Message[],
  withTools: boolean,
  sessionId: string
): Promise<AssistantMessage> {
  assert.ok(model);
  const response = await stream(
    model,
    normalizeContext({
      messages,
      systemPrompt:
        "Follow the user's request exactly. Use only the declared app tool when asked.",
      tools: withTools ? tools : [],
    }),
    { reasoning: "low", sessionId, signal: controller.signal }
  ).result();
  console.log(`Token usage: ${JSON.stringify(response.usage)}`);
  if (response.stopReason === "error" || response.stopReason === "aborted") {
    throw new Error(response.errorMessage ?? response.stopReason);
  }
  return response;
}
let step = "a";
try {
  const plain = await turn(
    [
      {
        content: "Reply with exactly: plain-smoke-ok",
        role: "user",
        timestamp: Date.now(),
      },
    ],
    false,
    randomUUID()
  );
  assert.match(textOf(plain), /plain-smoke-ok/u);
  console.log("PASS (a): plain text reply");
  step = "b";
  const before = spawns;
  const history: Message[] = [
    {
      content:
        'Call smoke_lookup exactly once with label "trial". Do not invent the returned code. After it returns, reply with only the verification code.',
      role: "user",
      timestamp: Date.now(),
    },
  ];
  const session = randomUUID();
  const called = await turn(history, true, session);
  const calls = called.content.filter((block) => block.type === "toolCall");
  assert.equal(called.stopReason, "toolUse");
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.ok(call);
  assert.equal(call.name, "smoke_lookup");
  assert.deepEqual(call.arguments, { label: "trial" });
  assert.equal(requests.length, 1);
  console.log("PASS (b): declared app tool admitted through authenticated MCP");
  step = "c";
  // The unpredictable result is absent from both prompts; only this second stream() call delivers it.
  const code = `verified-${randomUUID()}`;
  const result: ToolResultMessage = {
    content: [{ text: code, type: "text" }],
    isError: false,
    role: "toolResult",
    timestamp: Date.now(),
    toolCallId: call.id,
    toolName: call.name,
  };
  const reply = await turn([...history, called, result], true, session);
  assert.equal(
    spawns,
    before + 1,
    "continuation must use the held CLI process, not spawn/replay"
  );
  assert.equal(textOf(reply).trim(), code);
  console.log(
    "PASS (c): second stream() delivered tool result; held process used it in final reply"
  );
} catch (error) {
  console.error(
    `FAIL (${step}): ${error instanceof Error ? error.message : String(error)}`
  );
  if (step !== "a") {
    console.error("CLI stream lines (bearer redacted):");
    for (const line of lines) {
      console.error(
        line.replace(/Bearer [a-zA-Z0-9._~-]+/gu, "Bearer [REDACTED]")
      );
    }
    console.error(`MCP requests: ${JSON.stringify(requests)}`);
  }
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  controller.abort();
}
