// Copied from LearnHarness cb25c8e, src/agent/claude-code/provider.ts (AGPL-3.0).
import {
  type Api,
  createProvider,
  type Model,
  type Provider,
  type SimpleStreamOptions,
  type StreamFunction,
} from "@earendil-works/pi-ai";

import { CLAUDE_CODE_API } from "./constants.ts";
import { CLAUDE_CODE_PROVIDER } from "./contract.ts";

const SHARED_MODEL_FIELDS = {
  api: CLAUDE_CODE_API,
  baseUrl: "",
  contextWindow: 1_000_000,
  // Pi-required placeholders, not prices: the CLI's own auth/routing
  // determines charges. Server pricing and the client catalog report unpriced.
  cost: { cacheRead: 0, cacheWrite: 0, input: 0, output: 0 },
  input: ["text", "image"],
  maxTokens: 128_000,
  provider: CLAUDE_CODE_PROVIDER,
  reasoning: true,
  // The CLI has no thinking-off switch; effort low is the floor.
  thinkingLevelMap: {
    high: "high",
    low: "low",
    max: "max",
    medium: "medium",
    minimal: null,
    off: null,
    xhigh: "xhigh",
  },
} satisfies Omit<Model<Api>, "id" | "name">;

export const CLAUDE_CODE_MODELS: readonly Model<Api>[] = [
  { ...SHARED_MODEL_FIELDS, id: "opus", name: "Claude Opus" },
  { ...SHARED_MODEL_FIELDS, id: "sonnet", name: "Claude Sonnet" },
  { ...SHARED_MODEL_FIELDS, id: "haiku", name: "Claude Haiku" },
];

export function createClaudeCodeProvider(
  streamSimple: StreamFunction<Api, SimpleStreamOptions>
): Provider {
  return createProvider({
    api: { stream: streamSimple, streamSimple },
    auth: {
      apiKey: {
        name: "Claude Code CLI",
        resolve: async () => ({ auth: {}, source: "claude CLI" }),
      },
    },
    id: CLAUDE_CODE_PROVIDER,
    models: CLAUDE_CODE_MODELS,
    name: "Claude Code",
  });
}
