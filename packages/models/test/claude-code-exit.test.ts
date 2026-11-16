import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const fixture = fileURLToPath(
  new URL("../fixtures/claude-code/held-parent.ts", import.meta.url)
);
const event = (value: object) =>
  JSON.stringify({ event: value, type: "stream_event" });
for (const action of ["exit", "SIGTERM"] as const) {
  test(`held CLI is ended and its private directories removed on parent ${action}`, {
    timeout: 15_000,
  }, async (t) => {
    const root = await mkdtemp(join(tmpdir(), "claude-exit-"));
    t.after(() => rm(root, { force: true, recursive: true }));
    const scenario = join(root, "scenario.jsonl");
    await writeFile(
      scenario,
      [
        event({ message: { usage: {} }, type: "message_start" }),
        event({
          content_block: {
            id: "exit-call",
            name: "mcp__learnharness__read",
            type: "tool_use",
          },
          index: 0,
          type: "content_block_start",
        }),
        event({
          delta: { partial_json: "{}", type: "input_json_delta" },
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
          arguments: {},
          fake: "call",
          id: "exit-call",
          name: "read",
        }),
        JSON.stringify({ fake: "reply" }),
        "",
      ].join("\n")
    );
    const parent = fork(fixture, [scenario], {
      execArgv: [],
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    let info:
      | { pid: number; cwd: string; privateDir: string; config: string }
      | undefined;
    let errors = "";
    parent.stderr?.on("data", (chunk) => {
      errors += String(chunk);
    });
    t.after(async () => {
      if (parent.exitCode === null && parent.signalCode === null) {
        parent.kill("SIGKILL");
      }
      if (info) {
        try {
          process.kill(info.pid, "SIGKILL");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
            throw error;
          }
        }
        await Promise.all([
          rm(info.cwd, { force: true, recursive: true }),
          rm(info.privateDir, { force: true, recursive: true }),
        ]);
      }
    });
    const exited = new Promise<number | null>((resolve) =>
      parent.once("exit", resolve)
    );
    await new Promise<void>((resolve, reject) => {
      parent.once("error", reject);
      parent.once("exit", () =>
        reject(new Error(`Parent exited before tool hold: ${errors}`))
      );
      parent.on("message", (value: unknown) => {
        const message = value as NonNullable<typeof info> & { type: string };
        if (message.type === "child") {
          info = message;
        }
        if (message.type === "held") {
          resolve();
        }
      });
    });
    assert.ok(info);
    const { url } = JSON.parse(await readFile(info.config, "utf8")).mcpServers
      .learnharness;
    if (action === "exit") {
      parent.send({ type: "exit" });
    } else {
      parent.kill(action);
    }
    assert.equal(await exited, 0, errors);
    await assert.rejects(access(info.cwd), { code: "ENOENT" });
    await assert.rejects(access(info.privateDir), { code: "ENOENT" });
    await assert.rejects(fetch(url), "parent bridge no longer listens");
    const deadline = Date.now() + 3000;
    for (;;) {
      try {
        process.kill(info.pid, 0);
      } catch (error) {
        assert.equal((error as NodeJS.ErrnoException).code, "ESRCH");
        break;
      }
      assert.ok(
        Date.now() < deadline,
        "held CLI must be reaped after parent exits"
      );
      // biome-ignore lint/performance/noAwaitInLoops: Bounded OS child-exit observation after synchronous SIGKILL.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  });
}
