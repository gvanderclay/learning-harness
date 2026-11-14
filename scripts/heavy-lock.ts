/**
 * Runs one heavyweight check command (Node tests, Swift tests, the app build, the app
 * integration tests) while holding a lock shared by every worktree of this repository. Checks
 * from two worktrees running at once slowed each other into timing failures; with the lock
 * they take turns, and a waiting command says which check it waits for.
 *
 * The lock is a kernel flock taken with open(2) O_EXLOCK, like the session store's lease
 * (packages/record/src/store.ts). It is released when this process exits, however it ends, so
 * there is never a stale lock to clear. Node opens files close-on-exec, so the command does not
 * inherit the lock: a daemon a build leaves running cannot hold it. The cost: if this process
 * alone is SIGKILLed, its command keeps running without the lock. Ctrl-C and a process-group
 * kill stop both.
 *
 * Usage: node scripts/heavy-lock.ts <command> [arguments...]
 */
import { execFileSync, spawn } from "node:child_process";
import {
  constants,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { constants as osConstants } from "node:os";
import path from "node:path";

/** macOS open(2) flags Node does not export: take a flock with the open; fail instead of waiting. */
const O_EXLOCK = 0x20;
const O_NONBLOCK = 0x4;

/** Set for the command, so a heavy command it starts runs at once instead of waiting on itself. */
const heldVariable = "LH_HEAVY_LOCK_HELD";

const forwardedSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/** The Git common directory is the same for every linked worktree of a repository. */
function lockDirectory(): string {
  const common = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }
  ).trim();
  return path.join(common, "learning-harness");
}

function openLocked(file: string, wait: boolean): number | undefined {
  try {
    return openSync(
      file,
      // biome-ignore lint/suspicious/noBitwiseOperators: open(2) flags are a bit set.
      constants.O_RDWR | constants.O_CREAT | O_EXLOCK | (wait ? 0 : O_NONBLOCK),
      0o644
    );
  } catch (error) {
    if (!wait && (isErrno(error, "EAGAIN") || isErrno(error, "EWOULDBLOCK"))) {
      return undefined;
    }
    throw error;
  }
}

/** stderr is asynchronous for pipes on macOS; write directly so the line appears before a blocking wait. */
function say(line: string): void {
  writeSync(2, `heavy-lock: ${line}\n`);
}

/** Takes the lock, waiting for the current holder if there is one. */
function acquire(command: readonly string[]): void {
  const directory = lockDirectory();
  mkdirSync(directory, { recursive: true });
  const lockFile = path.join(directory, "heavy-check.lock");
  const holderFile = path.join(directory, "heavy-check.holder");
  if (openLocked(lockFile, false) === undefined) {
    let holder = "an unknown command";
    try {
      holder = readFileSync(holderFile, "utf8").trim();
    } catch {
      // The holder note is advisory; the lock alone decides.
    }
    say(`waiting for another check to finish: ${holder}`);
    const started = Date.now();
    // Blocks until the holder exits; Ctrl-C or a kill still ends this process while it waits.
    openLocked(lockFile, true);
    say(`lock taken after ${Math.round((Date.now() - started) / 1000)} s`);
  }
  // The descriptor stays open until this process exits, which releases the lock.
  writeFileSync(
    holderFile,
    `${command.join(" ")} in ${process.cwd()} (pid ${process.pid}, since ${new Date().toISOString()})\n`
  );
}

function main(): void {
  if (process.platform !== "darwin") {
    throw new Error("heavy-lock needs macOS open(2) O_EXLOCK.");
  }
  const command = process.argv.slice(2);
  const [program, ...args] = command;
  if (program === undefined) {
    say("usage: node scripts/heavy-lock.ts <command> [arguments...]");
    process.exitCode = 2;
    return;
  }
  if (process.env[heldVariable] !== "1") {
    acquire(command);
  }
  const child = spawn(program, args, {
    env: { ...process.env, [heldVariable]: "1" },
    stdio: "inherit",
  });
  const forward = (signal: NodeJS.Signals): void => {
    child.kill(signal);
  };
  for (const signal of forwardedSignals) {
    process.on(signal, forward);
  }
  child.on("error", (error) => {
    say(`could not start ${program}: ${error.message}`);
    process.exitCode = 127;
  });
  child.on("exit", (code, signal) => {
    if (signal !== null) {
      // End the same way the command did, so callers see the signal.
      for (const forwarded of forwardedSignals) {
        process.off(forwarded, forward);
      }
      // If the signal is one Node ignores, exit with the shell's code for it instead.
      process.exitCode = 128 + osConstants.signals[signal];
      process.kill(process.pid, signal);
      return;
    }
    process.exitCode = code ?? 1;
  });
}

main();
