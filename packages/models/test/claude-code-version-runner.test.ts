// Adapted from LearnHarness cb25c8e, tests/claude-code-version-runner.test.ts (AGPL-3.0).

/** Real execFile boundary, authored fixture executables only. Never the installed CLI. */
import assert from "node:assert/strict";
import type { spawn } from "node:child_process";
import {
  accessSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { resolveClaudeBinary } from "../src/claude-code/binary.ts";
import { readClaudeVersion } from "../src/claude-code/installation.ts";
import { createClaudeLauncher } from "../src/claude-code/launch.ts";
import { required } from "./claude-code-support.ts";

const pattern1 = /\s/u;
const pattern2 = /ESRCH/u;

const unsupportedShebang =
  process.platform === "win32" || pattern1.test(process.execPath);
function fixture(
  t: TestContext,
  mode: "normal" | "oversize" | "hang",
  name = "claude"
) {
  const dir = mkdtempSync(join(tmpdir(), "lh-version-runner-"));
  t.after(() => {
    try {
      const pid = Number(readFileSync(`${binary}.pid`, "utf8"));
      // Never signal 0 or a negative number: those address a process group.
      if (!(Number.isSafeInteger(pid) && pid > 1)) {
        return;
      }
      try {
        process.kill(pid, "SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
          throw error;
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const binary = join(bin, name);
  const ordinary =
    mode === "oversize"
      ? 'process.stdout.write("x".repeat(100000));'
      : `
if (JSON.stringify(process.argv.slice(2)) !== '["--version"]') process.exit(2);
process.stdout.write("2.1.310 (Claude Code)\\n");
`;

  const body =
    mode === "hang"
      ? `
import { renameSync, writeFileSync } from "node:fs";
// Ignore SIGTERM before announcing the pid: announced first, a SIGTERM sent on
// abort could end the fixture by default and let the abort test pass by luck.
process.on("SIGTERM", () => {});
// Rename, so a reader never sees the file created but not yet written.
writeFileSync(process.argv[1] + ".pid.tmp", String(process.pid));
renameSync(process.argv[1] + ".pid.tmp", process.argv[1] + ".pid");
setInterval(() => {}, 1000);
`
      : ordinary;
  writeFileSync(binary, `#!${process.execPath}\n${body}`, { mode: 0o755 });
  return { binary, dir };
}

test("production version runner directly executes a spaced/metacharacter filename with only --version", {
  skip: unsupportedShebang,
  timeout: 10_000,
}, async (t) => {
  const { binary } = fixture(t, "normal", "claude ; fixture");
  assert.equal(await readClaudeVersion(binary), "2.1.310 (Claude Code)\n");
});

test("production version runner bounds stdout", {
  skip: unsupportedShebang,
  timeout: 10_000,
}, async (t) => {
  const { binary } = fixture(t, "oversize");
  await assert.rejects(
    readClaudeVersion(binary),
    (error: NodeJS.ErrnoException) =>
      error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
  );
});

test("production version runner times out and SIGKILLs an uncooperative fixture", {
  skip: unsupportedShebang,
  timeout: 10_000,
}, async (t) => {
  const { binary } = fixture(t, "hang");
  const start = Date.now();
  await assert.rejects(
    readClaudeVersion(binary),
    (error: Error & { signal?: string }) => error.signal === "SIGKILL"
  );
  assert(Date.now() - start < 8500, "bounded five-second timeout");
  const pid = Number(readFileSync(`${binary}.pid`, "utf8"));
  assert.throws(
    () => process.kill(pid, 0),
    pattern2,
    "fixture no longer exists"
  );
});

test("production version runner abort SIGKILLs an uncooperative fixture promptly", {
  skip: unsupportedShebang,
  timeout: 15_000,
}, async (t) => {
  const { binary } = fixture(t, "hang");
  const controller = new AbortController();
  const waiting = readClaudeVersion(binary, controller.signal);
  const rejected = assert.rejects(waiting, { name: "AbortError" });
  // Wait for the fixture's startup evidence, not a guessed startup delay. The
  // bound stays under the runner's own five-second timeout, which would
  // otherwise end the command before the abort under test.
  const launched = Date.now();
  const deadline = launched + 4000;
  for (;;) {
    try {
      readFileSync(`${binary}.pid`, "utf8");
      break;
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== "ENOENT" ||
        Date.now() >= deadline
      ) {
        throw error;
      }
    }
    // biome-ignore lint/performance/noAwaitInLoops: Bounded wait for fixture startup evidence.
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const start = Date.now();
  controller.abort();
  await rejected;
  assert.ok(
    Date.now() - start < 1000,
    "abort does not wait for the five-second timeout"
  );
  const pid = Number(readFileSync(`${binary}.pid`, "utf8"));
  assert.ok(Number.isSafeInteger(pid) && pid > 1, "fixture wrote its pid");
  // execFile's AbortError precedes the OS exit notification. This wait has its
  // own bound from the abort: sharing the startup deadline left it no time
  // when the fixture started slowly on a busy machine.
  const exitDeadline = start + 3000;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      assert.equal((error as NodeJS.ErrnoException).code, "ESRCH");
      break;
    }
    assert.ok(
      Date.now() < exitDeadline,
      `version fixture must exit after SIGKILL (started in ${start - launched} ms)`
    );
    // biome-ignore lint/performance/noAwaitInLoops: Bounded wait for the OS to reap the killed fixture.
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
});

test("relative PATH is resolved at server cwd and stays the same for probe and model launch", {
  skip: unsupportedShebang,
  timeout: 10_000,
}, async (t) => {
  const { dir, binary } = fixture(t, "normal");
  const found = resolveClaudeBinary({
    cwd: dir,
    env: { PATH: "./bin" },
    homeDir: dir,
    isExecutable: (path) => {
      try {
        accessSync(path, constants.X_OK);
        return statSync(path).isFile();
      } catch {
        return false;
      }
    },
    platform: process.platform,
  });
  assert.equal(found, binary);
  assert.equal(
    await readClaudeVersion(required(found)),
    "2.1.310 (Claude Code)\n",
    "probe changes cwd to tmpdir but executes the discovered file"
  );
  let spawned = false;
  const launch = createClaudeLauncher({
    findBinary: () => found,
    spawnProcess: ((path: string) => {
      assert.equal(path, binary);
      spawned = true;
      return null;
    }) as unknown as typeof spawn,
  });
  await launch(["-p"], { cwd: tmpdir(), env: { NODE_ENV: "test" } });
  assert(
    spawned,
    "same verified absolute identity passed to the model launcher"
  );
});
