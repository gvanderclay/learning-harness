import type { StreamFn } from "@earendil-works/pi-agent-core";
import {
  type AssistantMessage,
  DEFAULT_MAX_AGENT_RETRY_DELAY_MS,
  isRetryableAssistantError,
  type RetryPolicy,
  retryAssistantCall,
} from "@earendil-works/pi-ai";
import type { ModelRuntime } from "./index.ts";

/** Pi coding-agent 1.5.2 dist/core/settings-defaults.js: retry defaults.
 * The maintained pi-ai helper owns classification and exponential backoff (decision §50).
 */
export function providerRetryPolicy(runtime: ModelRuntime): RetryPolicy {
  return {
    baseDelayMs: runtime.retryBaseDelayMs ?? 2000,
    enabled: true,
    maxAgentDelayMs: DEFAULT_MAX_AGENT_RETRY_DELAY_MS,
    maxRetries: 3,
  };
}

/** Exhausted transient errors may contain gateway HTML; preserve other failures verbatim. */
export function providerErrorMessage(response: AssistantMessage): string {
  if (response.provider === "claude-code") {
    const message = response.errorMessage ?? "the model call failed";
    return message.startsWith("Claude Code")
      ? message
      : `Claude Code: ${message}`;
  }
  return isRetryableAssistantError(response)
    ? "The model request failed after several attempts. Try again."
    : (response.errorMessage ?? "the model call failed");
}

/** Retry one provider request, never the tools/validation that consume its result.
 * beforeCall rechecks source authorization on every attempt, including after backoff.
 * onResponse accounts for every completed provider response, not just the final one.
 */
export function completeAssistant(
  runtime: ModelRuntime,
  context: Parameters<StreamFn>[1],
  options?: Parameters<StreamFn>[2],
  hooks?: {
    readonly beforeCall?: () => Promise<unknown>;
    readonly onResponse?: (response: AssistantMessage) => void;
  }
): Promise<AssistantMessage> {
  return retryAssistantCall(
    async () => {
      options?.signal?.throwIfAborted();
      await hooks?.beforeCall?.();
      options?.signal?.throwIfAborted();
      const stream = await runtime.stream(runtime.model, context, options);
      // Iterate rather than result(): Pi's EventStream.end() without a terminal
      // result leaves result() pending (pi-ai 1.5.2 dist/utils/event-stream.js).
      for await (const event of stream) {
        options?.signal?.throwIfAborted();
        if (event.type === "done" || event.type === "error") {
          const response = event.type === "done" ? event.message : event.error;
          hooks?.onResponse?.(response);
          return response;
        }
      }
      throw new Error("the model stream ended without a result");
    },
    providerRetryPolicy(runtime),
    options?.signal
  );
}
