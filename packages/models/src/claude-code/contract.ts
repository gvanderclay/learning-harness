// Copied from LearnHarness cb25c8e, src/core/contracts/claude-code.ts (AGPL-3.0).
export const CLAUDE_CODE_PROVIDER = "claude-code";

/** Installation/version only. Never an authentication, quota, or billing verdict. */
export interface ClaudeCodeStatus {
  minimumVersion: string;
  state:
    | "not-found"
    | "meets-minimum"
    | "update-required"
    | "version-unchecked";
  version: string | null;
}

// --permission-prompts none was added in 2.1.259. This is not an official
// minimum-version/stability contract for claudecode/toolUseId; admission fails closed.
export const CLAUDE_CODE_MINIMUM_VERSION = "2.1.259";
