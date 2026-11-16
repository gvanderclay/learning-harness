// Offline lifecycle fixture; never discovered as a test program.
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeContext } from "@earendil-works/pi-ai";
import { endClaudeCodeProcesses } from "../../src/claude-code/live-processes.ts";
import { CLAUDE_CODE_MODELS } from "../../src/claude-code/provider.ts";
import { createClaudeCodeStreamFunction } from "../../src/claude-code/stream.ts";

const [, , scenario] = process.argv;
assert.ok(scenario);
const fake = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 10_000);
const stream = createClaudeCodeStreamFunction((args, options) => {
  const child = spawn(process.execPath, [fake, ...args], {
    cwd: options.cwd,
    env: { ...options.env, FAKE_CLAUDE_SCENARIO: scenario },
    stdio: ["pipe", "pipe", "pipe", "ipc"],
  }) as ChildProcessWithoutNullStreams;
  const config = args[args.indexOf("--mcp-config") + 1];
  assert.ok(config);
  process.send?.({
    config,
    cwd: options.cwd,
    pid: child.pid,
    privateDir: dirname(config),
    type: "child",
  });
  return child;
});
process.once("SIGTERM", () => {
  endClaudeCodeProcesses().then(
    () => process.disconnect(),
    () => process.exit(1)
  );
});
process.once("message", () => process.exit(0));
try {
  const [, model] = CLAUDE_CODE_MODELS;
  assert.ok(model);
  const result = await stream(
    model,
    normalizeContext({
      messages: [{ content: "Read.", role: "user", timestamp: 0 }],
      tools: [
        {
          description: "Read",
          name: "read",
          parameters: { properties: {}, type: "object" },
        },
      ],
    }),
    { sessionId: "exit-test", signal: controller.signal }
  ).result();
  assert.equal(result.stopReason, "toolUse");
  clearTimeout(timeout);
  process.send?.({ type: "held" });
} catch (error) {
  clearTimeout(timeout);
  controller.abort();
  console.error(error);
  process.exitCode = 1;
  process.disconnect();
}
