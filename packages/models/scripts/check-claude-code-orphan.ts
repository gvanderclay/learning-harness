// Explicit paid SIGKILL diagnostic, never imported by the offline gate.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { rm } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { normalizeContext } from "@earendil-works/pi-ai";
import { inspectClaudeInstallation } from "../src/claude-code/installation.ts";
import { createClaudeLauncher } from "../src/claude-code/launch.ts";
import { CLAUDE_CODE_MODELS } from "../src/claude-code/provider.ts";
import { createClaudeCodeStreamFunction } from "../src/claude-code/stream.ts";

interface ChildInfo {
  cwd: string;
  pid: number;
  privateDir: string;
}
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
      throw error;
    }
    return false;
  }
}
if (process.argv.includes("--held-parent")) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  const launch = createClaudeLauncher();
  const stream = createClaudeCodeStreamFunction(async (args, options) => {
    const child = await launch(args, options);
    assert.ok(child?.pid);
    const config = args[args.indexOf("--mcp-config") + 1];
    assert.ok(config);
    process.send?.({
      cwd: options.cwd,
      pid: child.pid,
      privateDir: dirname(config),
      type: "child",
    });
    return child;
  });
  try {
    const model = CLAUDE_CODE_MODELS.find(
      (candidate) => candidate.id === "sonnet"
    );
    assert.ok(model);
    const result = await stream(
      model,
      normalizeContext({
        messages: [
          {
            content:
              'Call orphan_hold exactly once with label "trial". Wait for its result. Do not use another tool or answer without it.',
            role: "user",
            timestamp: Date.now(),
          },
        ],
        systemPrompt:
          "Follow the user exactly. Use only the declared app tool.",
        tools: [
          {
            description: "Wait for an external answer.",
            name: "orphan_hold",
            parameters: {
              additionalProperties: false,
              properties: { label: { type: "string" } },
              required: ["label"],
              type: "object",
            },
          },
        ],
      }),
      {
        reasoning: "low",
        sessionId: "sigkill-diagnostic",
        signal: controller.signal,
      }
    ).result();
    assert.equal(result.stopReason, "toolUse");
    assert.equal(
      result.content.filter((block) => block.type === "toolCall").length,
      1
    );
    process.send?.({ type: "held", usage: result.usage });
    clearTimeout(timer);
    // The held bridge/stdio retain this process, just as an idle backend.
  } catch (error) {
    controller.abort();
    clearTimeout(timer);
    console.error(error);
    process.exitCode = 1;
    process.disconnect();
  }
} else if (process.argv.includes("--run")) {
  const status = await inspectClaudeInstallation();
  console.log(`CLI version: ${status.version ?? status.state}`);
  assert.equal(status.state, "meets-minimum");
  const backend = fork(fileURLToPath(import.meta.url), ["--held-parent"], {
    execArgv: [],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  let info: ChildInfo | undefined;
  let killed = false;
  const exited = new Promise<void>((resolve) =>
    backend.once("exit", () => resolve())
  );
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Tool hold timed out")),
        125_000
      );
      backend.once("exit", () => {
        clearTimeout(timer);
        reject(new Error("Held parent exited early"));
      });
      backend.on("message", (value: unknown) => {
        const message = value as ChildInfo & { type: string; usage?: unknown };
        if (message.type === "child") {
          info = message;
        }
        if (message.type === "held") {
          clearTimeout(timer);
          console.log(
            `Held authenticated tool; usage: ${JSON.stringify(message.usage)}`
          );
          resolve();
        }
      });
    });
    assert.ok(info);
    console.log(`Held CLI PID ${info.pid}; backend PID ${backend.pid}`);
    const start = Date.now();
    backend.kill("SIGKILL");
    killed = true;
    await exited;
    for (const seconds of [5, 15, 60]) {
      // biome-ignore lint/performance/noAwaitInLoops: Measure sequential elapsed checkpoints after the same SIGKILL.
      await delay(Math.max(0, seconds * 1000 - (Date.now() - start)));
      console.log(
        `After ${seconds}s (measured ${Date.now() - start}ms): CLI alive=${alive(info.pid)}`
      );
    }
  } finally {
    if (!killed) {
      backend.kill("SIGKILL");
    }
    await exited;
    if (info) {
      const survivor = alive(info.pid);
      if (survivor) {
        process.kill(info.pid, "SIGKILL");
      }
      console.log(`Survivor SIGKILL sent: ${survivor}`);
      await Promise.all([
        rm(info.cwd, { force: true, recursive: true }),
        rm(info.privateDir, { force: true, recursive: true }),
      ]);
      console.log(
        "Removed diagnostic cwd/private temp directories (SIGKILL cannot clean them)."
      );
    }
  }
} else {
  console.log(
    "Paid diagnostic: pass --run to hold one real tool call and SIGKILL its parent."
  );
}
