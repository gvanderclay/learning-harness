// Adapted from LearnHarness cb25c8e tests/claude-code-harness.test.ts:
// our real Sessions gate replaces its chat-handler/settings/opt-in fixtures.
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { access, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  appModels,
  CredentialFileStore,
  createClaudeCodeStreamFunction,
  liveProcessCount,
  runtimeFor,
} from "@learning-harness/models";
import {
  askArgs,
  historical,
  labsDirectory,
  only,
  pending,
  promptsDirectory,
  savedText,
  send,
  startSessions,
} from "./support.ts";

// Reuse the copied CLI fixture, not a second copy or an installed claude.
const fakeClaude = fileURLToPath(
  new URL("../../models/fixtures/claude-code/fake-claude.mjs", import.meta.url)
);
const event = (value: object) =>
  JSON.stringify({ event: value, type: "stream_event" });
function askScenario(id: string): string[] {
  return [
    event({ message: { usage: {} }, type: "message_start" }),
    event({
      content_block: {
        id,
        input: {},
        name: "mcp__learnharness__ask_user_question",
        type: "tool_use",
      },
      index: 0,
      type: "content_block_start",
    }),
    event({
      delta: {
        partial_json: JSON.stringify(askArgs),
        type: "input_json_delta",
      },
      index: 0,
      type: "content_block_delta",
    }),
    event({ index: 0, type: "content_block_stop" }),
    event({
      delta: { stop_reason: "tool_use" },
      type: "message_delta",
      usage: {},
    }),
    event({ type: "message_stop" }),
    JSON.stringify({
      arguments: askArgs,
      fake: "call",
      id,
      name: "ask_user_question",
    }),
    JSON.stringify({ fake: "reply" }),
  ];
}
async function heldSessions(t: TestContext, count: number) {
  const labs = await labsDirectory(t);
  const children: {
    child: ChildProcessWithoutNullStreams;
    cwd: string;
    privateDir: string;
    url: string;
  }[] = [];
  const models = appModels(
    new CredentialFileStore(join(labs, "credentials.json"))
  );
  const model = models.getModel("claude-code", "sonnet");
  assert.ok(model);
  const stream = createClaudeCodeStreamFunction(async (args, options) => {
    const number = children.length;
    const scenario = join(labs, `held-${number}.jsonl`);
    await writeFile(scenario, `${askScenario(`held-${number}`).join("\n")}\n`);
    const configPath = args[args.indexOf("--mcp-config") + 1];
    assert.ok(configPath);
    const config = JSON.parse(await readFile(configPath, "utf8"));
    const child = spawn(process.execPath, [fakeClaude, ...args], {
      cwd: options.cwd,
      env: { ...options.env, FAKE_CLAUDE_SCENARIO: scenario },
      stdio: ["pipe", "pipe", "pipe", "ipc"],
    }) as ChildProcessWithoutNullStreams;
    children.push({
      child,
      cwd: options.cwd,
      privateDir: dirname(configPath),
      url: config.mcpServers.learnharness.url,
    });
    return child;
  });
  const sessions = await startSessions({
    labsDirectory: labs,
    models: { ...runtimeFor(models, model, "low"), stream },
    promptsDirectory,
  });
  t.after(async () => {
    await sessions.close();
    assert.equal(liveProcessCount(), 0);
    for (const { child } of children) {
      assert.ok(
        child.exitCode !== null || child.signalCode !== null,
        "no CLI child survives sessions.close"
      );
    }
  });
  const held = await Promise.all(
    Array.from({ length: count }, async (_, index) => {
      const session = await historical(sessions, labs, `held-session-${index}`);
      await send(session, `question-${index}`, {
        kind: "message",
        text: "Start.",
      });
      assert.equal(pending(session.view().record).length, 1);
      return session;
    })
  );
  assert.equal(liveProcessCount(), count);
  return { children, held, sessions };
}

async function assertCleaned(
  children: Awaited<ReturnType<typeof heldSessions>>["children"]
) {
  await Promise.all(
    children.map(async ({ child, cwd, privateDir, url }) => {
      assert.ok(
        child.exitCode !== null || child.signalCode !== null,
        "held CLI child exited"
      );
      await assert.rejects(access(cwd), { code: "ENOENT" });
      await assert.rejects(access(privateDir), { code: "ENOENT" });
      await assert.rejects(fetch(url), "bridge port closed");
    })
  );
  assert.equal(liveProcessCount(), 0);
}

for (const action of ["abort", "delete", "close-all"] as const) {
  test(`held CLI resources are removed on ${action}`, {
    timeout: 15_000,
  }, async (t) => {
    const { sessions, held, children } = await heldSessions(
      t,
      action === "close-all" ? 2 : 1
    );
    const [session] = held;
    assert.ok(session);
    if (action === "abort") {
      await session.abort();
    } else if (action === "delete") {
      await sessions.delete(session.id);
    } else {
      await sessions.close();
    }
    await assertCleaned(children);
  });
}

test("the real session holds a CLI question, delivers its saved answer on continuation and preserves CLI identity", {
  timeout: 15_000,
}, async (t) => {
  const labs = await labsDirectory(t);
  const children: ChildProcessWithoutNullStreams[] = [];

  const credentials = new CredentialFileStore(join(labs, "credentials.json"));
  const models = appModels(credentials);
  const model = models.getModel("claude-code", "sonnet");
  assert.ok(model);
  let requests = 0;
  const stream = createClaudeCodeStreamFunction(async (args, options) => {
    const number = children.length;
    // One spawn asks, then a held continuation echoes the learner's result.
    // Our prober correctly nudges that prose-only answer and needs another question.
    assert.equal(
      requests,
      number === 0 ? 1 : 3,
      "the answer request must continue, never respawn"
    );
    assert.ok(number < 2, "unexpected extra CLI request");
    const scenario = join(labs, `scenario-${number}.jsonl`);
    await writeFile(
      scenario,
      `${askScenario(number === 0 ? "cli-first" : "cli-next").join("\n")}\n`
    );
    const child = spawn(process.execPath, [fakeClaude, ...args], {
      cwd: options.cwd,
      env: {
        ...options.env,
        FAKE_CLAUDE_SCENARIO: scenario,
        FAKE_CLAUDE_STDIN: join(labs, `stdin-${number}.jsonl`),
      },
      stdio: ["pipe", "pipe", "pipe", "ipc"],
    }) as ChildProcessWithoutNullStreams;
    children.push(child);
    return child;
  });
  const runtime = {
    ...runtimeFor(models, model, "low"),
    stream: (...args: Parameters<typeof stream>) => {
      requests += 1;
      return stream(...args);
    },
  };
  const sessions = await startSessions({
    labsDirectory: labs,
    models: runtime,
    promptsDirectory,
  });
  t.after(async () => {
    await sessions.close();
    for (const child of children) {
      assert.ok(
        child.exitCode !== null || child.signalCode !== null,
        "sessions.close must end every CLI child"
      );
    }
  });
  const session = await historical(sessions, labs, "cli-adapter");
  await send(session, "question", { kind: "message", text: "Start." });
  const question = only(pending(session.view().record));
  assert.equal(children.length, 1);
  const [waiting] = children;
  assert.ok(waiting);
  assert.equal(
    waiting.exitCode,
    null,
    "held MCP question must keep its CLI alive"
  );
  const questionAssistant = session
    .view()
    .record.entries.find((entry) => entry.kind === "assistant");
  assert.ok(questionAssistant?.kind === "assistant");
  assert.equal(questionAssistant.message.provider, "claude-code");
  assert.equal(questionAssistant.message.model, "sonnet");
  assert.equal(questionAssistant.message.thinkingLevel, "low");
  assert.equal(questionAssistant.message.stopReason, "toolUse");
  assert.equal(
    questionAssistant.message.content.some(
      (block) => block.type === "toolCall" && block.id === "cli-first"
    ),
    true
  );
  const answer = "A unique saved learner answer";
  await send(session, "answer", {
    answer: { kind: "submit", text: answer },
    kind: "answer",
    question,
  });
  assert.equal(requests, 3);
  assert.equal(
    children.length,
    2,
    "only the subsequent stall nudge starts a fresh CLI"
  );
  assert.equal(pending(session.view().record).length, 1);
  const echoed = session
    .view()
    .record.entries.find(
      (entry) =>
        entry.kind === "assistant" &&
        entry.message.content.some(
          (block) => block.type === "text" && block.text.includes(answer)
        )
    );
  assert.ok(
    echoed?.kind === "assistant",
    "held MCP result must reach the CLI and its reply must be saved"
  );
  assert.equal(echoed.message.provider, "claude-code");
  assert.equal(echoed.message.thinkingLevel, "low");
  assert.equal((await savedText(labs, session.id)).includes(answer), true);
  const replay = await readFile(join(labs, "stdin-1.jsonl"), "utf8");
  assert.equal(replay.includes("[tool call ask_user_question]"), true);
  assert.equal(replay.includes("[tool result ask_user_question]"), true);
  assert.equal(replay.includes(answer), true);
});
