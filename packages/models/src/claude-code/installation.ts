// Adapted from LearnHarness cb25c8e, src/agent/claude-code/installation.ts (AGPL-3.0).
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { getClaudeBinary } from "./binary.ts";
import {
  CLAUDE_CODE_MINIMUM_VERSION,
  type ClaudeCodeStatus,
} from "./contract.ts";
import { externalCliEnv } from "./environment.ts";

const VERSION_PATTERN =
  /^(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)(?: \(Claude Code\))?$/u;

export function installationMessage(status: ClaudeCodeStatus): string {
  switch (status.state) {
    case "meets-minimum":
      return `Version ${status.version}. Sign-in is not checked.`;
    case "update-required":
      return `Version ${status.version} is too old; needs ${status.minimumVersion} or later.`;
    case "not-found":
      return "Not found.";
    default:
      return "Version could not be checked.";
  }
}

export function installationRunError(status: ClaudeCodeStatus): string {
  switch (status.state) {
    case "not-found":
      return "Claude Code was not found. Install it in Terminal, then retry the reply.";
    case "update-required":
      return `Claude Code ${status.version} is too old; this app needs ${status.minimumVersion} or later. Update it in Terminal, then retry the reply.`;
    default:
      return "Claude Code's version could not be checked. Run claude --version in Terminal, then retry the reply.";
  }
}

export type ReadClaudeVersion = (
  binary: string,
  signal?: AbortSignal
) => Promise<string>;

/** No shell, auth-status command, model call, or credential-file inspection. */
export const readClaudeVersion: ReadClaudeVersion = (binary, signal) =>
  new Promise((resolve, reject) => {
    const aborted = () =>
      Object.assign(new Error("The version check was aborted."), {
        cause: signal?.reason,
        code: "ABORT_ERR",
        name: "AbortError",
      });
    if (signal?.aborted) {
      reject(aborted());
      return;
    }
    // execFile's own `signal` option is not used: on abort it sends SIGTERM and
    // ignores `killSignal`, which applies to its timeout only. Measured on Node
    // 24.22.0, 2026-11-17: a child that ignores SIGTERM stayed alive after the
    // abort until the five-second timeout. Abort therefore kills here.
    const onAbort = () => {
      child.kill("SIGKILL");
      reject(aborted());
    };
    const child = execFile(
      binary,
      ["--version"],
      {
        cwd: tmpdir(),
        env: externalCliEnv(),
        killSignal: "SIGKILL",
        maxBuffer: 4096,
        timeout: 5000,
        windowsHide: true,
      },
      (error, stdout) => {
        signal?.removeEventListener("abort", onAbort);
        if (error) {
          reject(error);
        } else {
          resolve(stdout);
        }
      }
    );
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export interface InstallationOptions {
  readonly fresh?: boolean;
  readonly signal?: AbortSignal | undefined;
}
interface VersionCheck {
  readonly controller: AbortController;
  readonly promise: Promise<ClaudeCodeStatus>;
  waiters: number;
}
interface CacheEntry {
  check?: VersionCheck | undefined;
  readonly identity: string;
  result?: { readonly status: ClaudeCodeStatus; readonly expires: number };
}

// Reader identity isolates injected offline seams; production Settings and launch
// share the same reader, binary metadata and in-flight command.
const caches = new WeakMap<ReadClaudeVersion, Map<string, CacheEntry>>();

function parseVersion(output: string): ClaudeCodeStatus {
  const base = { minimumVersion: CLAUDE_CODE_MINIMUM_VERSION, version: null };
  const match = VERSION_PATTERN.exec(output.trim());
  if (!match) {
    return { ...base, state: "version-unchecked" };
  }
  const parts = match.slice(1).map(Number);
  if (!parts.every(Number.isSafeInteger)) {
    return { ...base, state: "version-unchecked" };
  }
  const minimum = CLAUDE_CODE_MINIMUM_VERSION.split(".").map(Number);
  const differing = parts.findIndex((part, index) => part !== minimum[index]);
  const meetsMinimum =
    differing === -1 || Number(parts[differing]) > Number(minimum[differing]);
  return {
    ...base,
    state: meetsMinimum ? "meets-minimum" : "update-required",
    version: parts.join("."),
  };
}

async function waitForCheck(
  check: VersionCheck,
  signal?: AbortSignal
): Promise<ClaudeCodeStatus> {
  signal?.throwIfAborted();
  check.waiters += 1;
  let abort: () => void = () => undefined;
  try {
    return await Promise.race([
      check.promise,
      new Promise<never>((_resolve, reject) => {
        abort = () => reject(signal?.reason);
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) {
          abort();
        }
      }),
    ]);
  } finally {
    signal?.removeEventListener("abort", abort);
    check.waiters -= 1;
    // One cancelled caller must not cancel other consumers of the shared check.
    if (check.waiters === 0) {
      check.controller.abort();
    }
  }
}

export async function inspectClaudeInstallation(
  findBinary: () => string | null = getClaudeBinary,
  readVersion: ReadClaudeVersion = readClaudeVersion,
  options: InstallationOptions = {}
): Promise<ClaudeCodeStatus> {
  options.signal?.throwIfAborted();
  const base = { minimumVersion: CLAUDE_CODE_MINIMUM_VERSION, version: null };
  const binary = findBinary();
  if (!binary) {
    return { ...base, state: "not-found" };
  }
  let identity: string | undefined;
  try {
    const info = await stat(binary);
    identity = `${info.size}:${info.mtimeMs}`;
  } catch {
    // The executable may disappear between discovery and stat. Still let the
    // bounded runner report failure; never cache an unverifiable identity.
  }
  options.signal?.throwIfAborted();
  let cache = caches.get(readVersion);
  if (!cache) {
    cache = new Map();
    caches.set(readVersion, cache);
  }
  let entry = cache.get(binary);
  if (identity === undefined || entry?.identity !== identity) {
    entry = { identity: identity ?? "" };
    if (identity === undefined) {
      cache.delete(binary);
    } else {
      cache.set(binary, entry);
    }
  }
  if (!options.fresh && entry.result && entry.result.expires > Date.now()) {
    return entry.result.status;
  }
  if (entry.check?.controller.signal.aborted) {
    entry.check = undefined;
  }
  if (!entry.check) {
    const controller = new AbortController();
    const current = entry;
    const check: VersionCheck = {
      controller,
      promise: Promise.resolve()
        .then(() => readVersion(binary, controller.signal))
        .then(parseVersion, () => ({
          ...base,
          state: "version-unchecked" as const,
        }))
        .then((status) => {
          if (!controller.signal.aborted) {
            current.result = {
              expires:
                Date.now() +
                (status.state === "version-unchecked" ? 5000 : 60_000),
              status,
            };
          }
          return status;
        })
        .finally(() => {
          if (current.check === check) {
            current.check = undefined;
          }
        }),
      waiters: 0,
    };
    entry.check = check;
  }
  return waitForCheck(entry.check, options.signal);
}
