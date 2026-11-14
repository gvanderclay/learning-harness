import assert from "node:assert/strict";
import {
  type ChildProcess,
  execFile,
  type SpawnOptions,
  spawn,
} from "node:child_process";
import { once } from "node:events";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { promisify } from "node:util";

const git = promisify(execFile);
const script = resolve(import.meta.dirname, "heavy-lock.ts");

/** A repository with one linked worktree: the lock must be shared between the two. */
async function repository(): Promise<{
  readonly root: string;
  readonly main: string;
  readonly linked: string;
}> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "heavy-lock-")));
  const main = join(root, "main");
  const linked = join(root, "linked");
  await git("git", ["init", "--quiet", main]);
  await git(
    "git",
    [
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      "init",
    ],
    { cwd: main }
  );
  await git("git", ["worktree", "add", "--quiet", linked], { cwd: main });
  return { linked, main, root };
}

interface Locked {
  readonly child: ChildProcess;
  readonly exited: Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>;
  /** Resolves once the stream has printed text matching `pattern`. */
  readonly printed: (
    stream: "stdout" | "stderr",
    pattern: RegExp
  ) => Promise<void>;
  readonly stderr: () => string;
  readonly stdout: () => string;
}

const groups: number[] = [];

// Each wrapper leads its own process group, so commands it leaves running are stopped too;
// one left holding this file's pipes would keep the test process from exiting.
afterEach(() => {
  for (const group of groups.splice(0)) {
    try {
      process.kill(-group, "SIGKILL");
    } catch {
      // The whole group has already exited.
    }
  }
});

function locked(cwd: string, command: readonly string[]): Locked {
  const { LH_HEAVY_LOCK_HELD: _, ...env } = process.env;
  const options: SpawnOptions = {
    cwd,
    detached: true,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  };
  const child = spawn(process.execPath, [script, ...command], options);
  if (child.pid !== undefined) {
    groups.push(child.pid);
  }
  const output = { stderr: "", stdout: "" };
  const waiters: Array<() => void> = [];
  for (const stream of ["stdout", "stderr"] as const) {
    child[stream]?.setEncoding("utf8");
    child[stream]?.on("data", (chunk: string) => {
      output[stream] += chunk;
      for (const waiter of waiters.splice(0)) {
        waiter();
      }
    });
  }
  const exited = once(child, "exit").then(([code, signal]) => ({
    code: code as number | null,
    signal: signal as NodeJS.Signals | null,
  }));
  const printed = (
    stream: "stdout" | "stderr",
    pattern: RegExp
  ): Promise<void> =>
    new Promise((resolvePrinted, reject) => {
      const check = (): void => {
        if (pattern.test(output[stream])) {
          resolvePrinted();
        } else {
          waiters.push(check);
        }
      };
      exited.then(() => {
        if (!pattern.test(output[stream])) {
          reject(
            new Error(
              `exited before ${stream} matched ${pattern}: ${output[stream]}`
            )
          );
        }
      }, reject);
      check();
    });
  return {
    child,
    exited,
    printed,
    stderr: () => output.stderr,
    stdout: () => output.stdout,
  };
}

/** Prints "held", then keeps running until its stdin closes. */
const holding = ["sh", "-c", "echo held; read line || true"];

const timeout = { timeout: 15_000 };

const heldLine = /held/u;
const waiting = /waiting/u;
const waitingForHolder =
  /waiting for another check to finish: sh -c echo held; read line \|\| true in .*main/u;
const lockTaken = /lock taken after/u;

test(
  "passes the command's output and exit status through",
  timeout,
  async () => {
    const { root, main } = await repository();
    try {
      const run = locked(main, ["sh", "-c", "echo out; echo err >&2; exit 3"]);
      assert.deepEqual(await run.exited, { code: 3, signal: null });
      assert.equal(run.stdout(), "out\n");
      assert.equal(run.stderr(), "err\n");
    } finally {
      await rm(root, { recursive: true });
    }
  }
);

test(
  "a check in another worktree waits until the holder finishes",
  timeout,
  async () => {
    const { root, main, linked } = await repository();
    const holder = locked(main, holding);
    try {
      await holder.printed("stdout", heldLine);
      const waiter = locked(linked, ["sh", "-c", "echo ran"]);
      await waiter.printed("stderr", waitingForHolder);
      assert.equal(waiter.stdout(), "");
      holder.child.stdin?.end();
      assert.deepEqual(await holder.exited, { code: 0, signal: null });
      assert.deepEqual(await waiter.exited, { code: 0, signal: null });
      assert.equal(waiter.stdout(), "ran\n");
      assert.match(waiter.stderr(), lockTaken);
    } finally {
      await rm(root, { recursive: true });
    }
  }
);

test(
  "a waiting check can be cancelled without disturbing the holder",
  timeout,
  async () => {
    const { root, main, linked } = await repository();
    const holder = locked(main, holding);
    try {
      await holder.printed("stdout", heldLine);
      const waiter = locked(linked, ["sh", "-c", "echo ran"]);
      await waiter.printed("stderr", waiting);
      waiter.child.kill("SIGINT");
      assert.deepEqual(await waiter.exited, { code: null, signal: "SIGINT" });
      assert.equal(waiter.stdout(), "");
      assert.equal(holder.child.exitCode, null);
      holder.child.stdin?.end();
      assert.deepEqual(await holder.exited, { code: 0, signal: null });
      const next = locked(linked, ["sh", "-c", "echo ran"]);
      assert.deepEqual(await next.exited, { code: 0, signal: null });
      assert.doesNotMatch(next.stderr(), waiting);
    } finally {
      await rm(root, { recursive: true });
    }
  }
);

test(
  "a terminated holder stops its command, ends by the same signal and frees the lock",
  timeout,
  async () => {
    const { root, main, linked } = await repository();
    const holder = locked(main, ["sh", "-c", "echo held; exec sleep 600"]);
    try {
      await holder.printed("stdout", heldLine);
      holder.child.kill("SIGTERM");
      // stdout closes only when the forwarded signal has also ended the command.
      await Promise.all([
        once(holder.child.stdout ?? holder.child, "close"),
        holder.exited,
      ]);
      assert.deepEqual(await holder.exited, { code: null, signal: "SIGTERM" });
      const next = locked(linked, ["sh", "-c", "echo ran"]);
      assert.deepEqual(await next.exited, { code: 0, signal: null });
      assert.doesNotMatch(next.stderr(), waiting);
    } finally {
      await rm(root, { recursive: true });
    }
  }
);

test(
  "a killed holder frees the lock, and a process its command left running does not hold it",
  timeout,
  async () => {
    const { root, main, linked } = await repository();
    // The background cat outlives the command and keeps reading the holder's stdin.
    const leaver = locked(main, [
      "sh",
      "-c",
      "exec 3<&0; cat <&3 >/dev/null & echo held",
    ]);
    let killed: Locked | undefined;
    try {
      assert.deepEqual(await leaver.exited, { code: 0, signal: null });
      killed = locked(main, holding);
      await killed.printed("stdout", heldLine);
      assert.doesNotMatch(killed.stderr(), waiting);
      killed.child.kill("SIGKILL");
      await killed.exited;
      const next = locked(linked, ["sh", "-c", "echo ran"]);
      assert.deepEqual(await next.exited, { code: 0, signal: null });
      assert.doesNotMatch(next.stderr(), waiting);
    } finally {
      await rm(root, { recursive: true });
    }
  }
);

test(
  "a heavy command started inside a held lock runs at once",
  timeout,
  async () => {
    const { root, main } = await repository();
    try {
      const run = locked(main, [
        process.execPath,
        script,
        "sh",
        "-c",
        "echo nested",
      ]);
      assert.deepEqual(await run.exited, { code: 0, signal: null });
      assert.equal(run.stdout(), "nested\n");
      assert.doesNotMatch(run.stderr(), waiting);
    } finally {
      await rm(root, { recursive: true });
    }
  }
);
