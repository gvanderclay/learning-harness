import { CredentialLockTimeoutError } from "./credentials.ts";

export function loginErrorMessage(
  error: unknown,
  fallback = "ChatGPT sign-in failed or was cancelled. Retry just login.",
  includePortError = true
): string {
  let current: unknown = error;
  // Bound traversal even if a cause chain is cyclic or unexpectedly deep.
  for (let depth = 0; depth < 10 && current instanceof Error; depth += 1) {
    if (current instanceof CredentialLockTimeoutError) {
      return current.message;
    }
    if (
      current.message === "ChatGPT is not signed in; run just login" ||
      current.message === "ChatGPT credentials unavailable; run just login" ||
      (includePortError && current.message.startsWith("Port 1455 is in use,"))
    ) {
      return current.message;
    }
    current = current.cause;
  }
  return fallback;
}
