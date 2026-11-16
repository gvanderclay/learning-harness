// Copied from LearnHarness cb25c8e, src/agent/claude-code/installation.ts (AGPL-3.0).
import { execFile } from "node:child_process";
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
      return `Version ${status.version}; requires ${status.minimumVersion} or later.`;
    case "not-found":
      return "Claude Code CLI not found.";
    default:
      return "Claude Code version could not be checked.";
  }
}

export type ReadClaudeVersion = (binary: string) => Promise<string>;

/** No shell, auth-status command, model call, or credential-file inspection. */
export const readClaudeVersion: ReadClaudeVersion = (binary) =>
  new Promise((resolve, reject) => {
    execFile(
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
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    );
  });

export async function inspectClaudeInstallation(
  findBinary: () => string | null = getClaudeBinary,
  readVersion: ReadClaudeVersion = readClaudeVersion
): Promise<ClaudeCodeStatus> {
  const base = { minimumVersion: CLAUDE_CODE_MINIMUM_VERSION, version: null };
  const binary = findBinary();
  if (!binary) {
    return { ...base, state: "not-found" };
  }
  try {
    const output = await readVersion(binary);
    // Expose only a version, never arbitrary CLI stdout/stderr or an absolute path.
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
  } catch {
    return { ...base, state: "version-unchecked" };
  }
}
