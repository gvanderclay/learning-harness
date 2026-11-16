// Copied from LearnHarness cb25c8e, src/agent/claude-code/launch.ts (AGPL-3.0).
import { spawn } from "node:child_process";
import { getClaudeBinary } from "./binary.ts";
import {
  inspectClaudeInstallation,
  installationRunError,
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
    const status = await inspectClaudeInstallation(() => binary, readVersion, {
      signal: options.signal,
    });
    if (status.state !== "meets-minimum") {
      throw new ClaudeLaunchError(installationRunError(status));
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
