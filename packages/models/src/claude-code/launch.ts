// Copied from LearnHarness cb25c8e, src/agent/claude-code/launch.ts (AGPL-3.0).
import { spawn } from "node:child_process";
import { getClaudeBinary } from "./binary.ts";
import {
  inspectClaudeInstallation,
  type ReadClaudeVersion,
  readClaudeVersion,
} from "./installation.ts";
import type { RunClaude } from "./stream.ts";

export class ClaudeLaunchError extends Error {}

/** Injectable seams keep all verification offline; production uses the installed CLI. */
export function createClaudeLauncher({
  findBinary = getClaudeBinary,
  readVersion = readClaudeVersion,
  spawnProcess = spawn,
}: {
  findBinary?: () => string | null;
  readVersion?: ReadClaudeVersion;
  spawnProcess?: typeof spawn;
} = {}): RunClaude {
  return async (args, options) => {
    if (options.signal?.aborted) {
      throw new ClaudeLaunchError("Request was aborted");
    }
    const binary = findBinary();
    if (!binary) {
      return null;
    }
    const status = await inspectClaudeInstallation(() => binary, readVersion);
    if (status.state === "update-required") {
      throw new ClaudeLaunchError(
        `Claude Code ${status.version} requires an update. Learning Harness requires at least ${status.minimumVersion}; update Claude Code outside Learning Harness.`
      );
    }
    if (status.state !== "meets-minimum") {
      throw new ClaudeLaunchError(
        "Claude Code's version could not be checked. Check your installation outside Learning Harness and try again."
      );
    }
    if (options.signal?.aborted) {
      throw new ClaudeLaunchError("Request was aborted");
    }
    return spawnProcess(binary, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: "pipe",
    });
  };
}
