// Adapted from LearnHarness cb25c8e, src/core/auth-env.ts (AGPL-3.0).
// Measured on macOS, CLI 2.1.322, 2026-11-17: without USER, requests
// report not signed in even with the same signed-in HOME/CLAUDE_CONFIG_DIR.
const CLI_ENVIRONMENT_KEYS = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "CLAUDE_CONFIG_DIR",
];
/** The CLI owns sign-in. Never send ambient API keys, auth tokens or routing overrides. */
export function externalCliEnv(
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    CLI_ENVIRONMENT_KEYS.flatMap((key) =>
      env[key] === undefined ? [] : [[key, env[key]]]
    )
  );
}
