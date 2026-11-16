/**
 * Runs the Node test suite as `node --test` would: the same file discovery, one process per
 * file, the default concurrency and the spec reporter. The one difference is the start order.
 * `node --test` sorts files by path, so the slowest files could start last and make the whole
 * run wait for them. Here the files that took longest last time start first. `run({ files })`
 * keeps the order it is given (Node 24.22 lib/internal/test_runner/runner.js, `run` and
 * `createTestFileList`). Measured gain: docs/decisions.md §45.
 *
 * At most four test files run at once, so a check leaves most of the machine free
 * (docs/decisions.md §56). `LH_TEST_JOBS=<n>` sets another cap; `LH_TEST_JOBS=max` restores
 * Node's default, which is one file per core.
 */
import { execFileSync } from "node:child_process";
import {
  globSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";

/**
 * `node --test`'s default pattern with type stripping on (Node 24.22 lib/internal/test_runner/utils.js
 * kDefaultPattern). This script's own name must not match it, or it would run itself as a test file.
 */
const defaultPattern =
  "**/{test,test/**/*,test-*,*[._-]test}.{js,mjs,cjs,ts,mts,cts}";

type Durations = Readonly<Record<string, number>>;

/** Finds the files `node --test` finds with no arguments, as paths relative to `cwd`. */
export function discoverTestFiles(cwd: string): string[] {
  // Same exclusion as Node's createTestFileList.
  return globSync(defaultPattern, {
    cwd,
    exclude: (name) => name === "node_modules",
  }).sort();
}

/**
 * Longest last-run duration first. Files with no recorded duration (new or renamed) go first
 * of all: one may be slow, and a fast one costs nothing by starting early.
 */
function orderByDuration(
  files: readonly string[],
  durations: Durations
): string[] {
  const weight = (file: string): number =>
    durations[file] ?? Number.POSITIVE_INFINITY;
  return files.toSorted((a, b) => {
    const wa = weight(a);
    const wb = weight(b);
    if (wa !== wb) {
      return wa < wb ? 1 : -1;
    }
    return a < b ? -1 : 1;
  });
}

/** Reads recorded durations; a missing or unreadable file means none, so files keep path order. */
function readDurations(file: string): Durations {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, number] =>
          typeof entry[1] === "number" && Number.isFinite(entry[1])
      )
    );
  } catch {
    return {};
  }
}

/** Shared by every worktree of the repository, so a new worktree starts with useful hints. */
function durationsFile(cwd: string): string | undefined {
  try {
    const common = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    ).trim();
    return path.join(common, "learning-harness", "node-test-durations.json");
  } catch {
    return undefined;
  }
}

/** Durations only change the start order, so failing to save them must not fail the run. */
function writeDurations(file: string, durations: Durations): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(durations, null, 2)}\n`);
    renameSync(temporary, file);
  } catch (error) {
    console.error(
      `run-node-tests: could not save test durations to ${file}:`,
      error
    );
  }
}

const positiveInteger = /^[1-9]\d*$/u;

/** Test files run at once when `LH_TEST_JOBS` is unset or empty. */
const defaultJobs = 4;

/** `run()`'s concurrency: `defaultJobs` when `LH_TEST_JOBS` is unset or empty, Node's default for `max`, else that many files at once. */
export function concurrencyFrom(value: string | undefined): true | number {
  if (value === undefined || value === "") {
    return defaultJobs;
  }
  if (value === "max") {
    return true;
  }
  if (!positiveInteger.test(value)) {
    throw new Error(
      `LH_TEST_JOBS must be a positive whole number of test files to run at once, or max; got ${JSON.stringify(value)}.`
    );
  }
  return Number(value);
}

function main(): void {
  const cwd = process.cwd();
  const files = discoverTestFiles(cwd);
  if (files.length === 0) {
    console.error("run-node-tests: no test files found.");
    process.exitCode = 1;
    return;
  }
  const store = durationsFile(cwd);
  const ordered = orderByDuration(
    files,
    store === undefined ? {} : readDurations(store)
  );
  const measured: Record<string, number> = {};
  const stream = run({
    concurrency: concurrencyFrom(process.env.LH_TEST_JOBS),
    files: ordered,
    isolation: "process",
  });
  stream.on("test:summary", (summary) => {
    // As `node --test` does (Node 24.22 lib/internal/main/test_runner.js).
    if (!summary.success) {
      process.exitCode = 1;
    }
    if (summary.file === undefined) {
      // The run's own summary comes last. Saving only this run's files drops renamed and
      // deleted ones. A file with no tests (a helper under test/) sends no summary; 0 starts
      // it last next time instead of first.
      if (store !== undefined) {
        for (const file of ordered) {
          measured[file] ??= 0;
        }
        writeDurations(store, measured);
      }
      return;
    }
    measured[path.relative(cwd, summary.file)] = summary.duration_ms;
  });
  stream.compose(new spec()).pipe(process.stdout);
}

if (import.meta.main) {
  main();
}
