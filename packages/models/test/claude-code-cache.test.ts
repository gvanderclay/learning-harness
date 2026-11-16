import assert from "node:assert/strict";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  inspectClaudeInstallation,
  type ReadClaudeVersion,
} from "../src/claude-code/installation.ts";

test("concurrent callers share a version check; success expires after 60s, failure after 5s; fresh loads bypass results", {
  timeout: 10_000,
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "claude-cache-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const binary = join(root, "claude");
  await writeFile(binary, "fixture");
  let calls = 0;
  let output = "2.1.310";
  let now = 100_000;
  t.mock.method(Date, "now", () => now);
  const reader: ReadClaudeVersion = () => {
    calls += 1;
    return Promise.resolve(output);
  };
  const inspect = (fresh = false) =>
    inspectClaudeInstallation(() => binary, reader, { fresh });
  const statuses = await Promise.all(
    Array.from({ length: 12 }, () => inspect())
  );
  assert.equal(calls, 1);
  assert.ok(statuses.every((status) => status.state === "meets-minimum"));
  now += 59_999;
  await inspect();
  assert.equal(calls, 1);
  now += 1;
  await inspect();
  assert.equal(calls, 2);
  await inspect(true);
  assert.equal(calls, 3);
  output = "bad version";
  await inspect(true);
  assert.equal(calls, 4);
  now += 4999;
  await inspect();
  assert.equal(calls, 4);
  now += 1;
  await inspect();
  assert.equal(calls, 5);
  await writeFile(binary, "changed-size");
  await inspect();
  assert.equal(calls, 6);
  await utimes(binary, new Date(0), new Date(0));
  await inspect();
  assert.equal(calls, 7);
  const second = join(root, "claude-other");
  await writeFile(second, "fixture");
  await inspectClaudeInstallation(() => second, reader);
  assert.equal(calls, 8, "binary path is part of cache identity");
});

test("abort stops one wait promptly, preserves another waiter, and cancels the runner once no waiters remain", {
  timeout: 10_000,
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "claude-cache-abort-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const binary = join(root, "claude");
  await writeFile(binary, "fixture");
  let finish: (value: string) => void = () => undefined;
  let started: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  let runnerSignal: AbortSignal | undefined;
  const reader: ReadClaudeVersion = (_path, signal) => {
    runnerSignal = signal;
    started();
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  const controller = new AbortController();
  const first = inspectClaudeInstallation(() => binary, reader, {
    signal: controller.signal,
  });
  const rejected = assert.rejects(first, { name: "AbortError" });
  await ready;
  const other = new AbortController();
  let attached: () => void = () => undefined;
  const waiterAttached = new Promise<void>((resolve) => {
    attached = resolve;
  });
  const addListener = other.signal.addEventListener.bind(other.signal);
  t.mock.method(
    other.signal,
    "addEventListener",
    (...args: Parameters<typeof addListener>) => {
      addListener(...args);
      attached();
    }
  );
  const second = inspectClaudeInstallation(() => binary, reader, {
    signal: other.signal,
  });
  await waiterAttached;
  controller.abort();
  await rejected;
  assert.equal(runnerSignal?.aborted, false);
  finish("2.1.310");
  assert.equal((await second).state, "meets-minimum");

  const cancelled = new AbortController();
  let didStart: () => void = () => undefined;
  const starting = new Promise<void>((resolve) => {
    didStart = resolve;
  });
  let didAbort = false;
  const hanging: ReadClaudeVersion = (_path, signal) =>
    new Promise((_resolve, reject) => {
      signal?.addEventListener(
        "abort",
        () => {
          didAbort = true;
          reject(signal.reason);
        },
        { once: true }
      );
      didStart();
    });
  const waiting = inspectClaudeInstallation(() => binary, hanging, {
    signal: cancelled.signal,
  });
  const stopped = assert.rejects(waiting, { name: "AbortError" });
  await starting;
  cancelled.abort();
  await stopped;
  assert.equal(didAbort, true);
});
