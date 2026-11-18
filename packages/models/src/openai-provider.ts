import type { Model } from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";

// Pi's refreshed OpenAI catalog (2026-11-17) includes these models; the static
// provider in pi-ai 1.5.2 does not. Remove this supplement once both ship there.
const common = {
  api: "openai-responses",
  baseUrl: "https://api.openai.com/v1",
  compat: {
    supportsAdditionalTools: true,
    supportsExplicitPromptCacheMode: true,
    supportsMidConvoEffort: true,
    supportsMidConvoSystemMessages: true,
    supportsOpenAIGrammarTools: true,
    supportsStrictMode: true,
    supportsToolSearch: true,
  },
  contextWindow: 272_000,
  input: ["text", "image"],
  inputLimits: {
    images: {
      maxPerRequest: 1500,
      resize: {
        jpegQuality: 80,
        maxBytes: 4_718_592,
        maxHeight: 2000,
        maxWidth: 2000,
      },
    },
    maxRequestBytes: 536_870_912,
  },
  maxTokens: 128_000,
  provider: "openai",
  reasoning: true,
  thinkingLevelMap: {
    high: "high",
    low: "low",
    max: "max",
    medium: "medium",
    minimal: null,
    off: null,
    xhigh: "xhigh",
  },
  type: "chat",
} satisfies Omit<Model<"openai-responses">, "id" | "name" | "cost">;

const supplement = [
  {
    ...common,
    cost: {
      cacheRead: 0.4,
      cacheWrite: 10,
      input: 8,
      output: 40,
      tiers: [
        {
          cacheRead: 0.8,
          cacheWrite: 20,
          input: 16,
          inputTokensAbove: 272_000,
          output: 60,
        },
      ],
    },
    id: "gpt-6.2-astra",
    name: "GPT-6.2 Astra",
  },
  {
    ...common,
    cost: {
      cacheRead: 0.1,
      cacheWrite: 2.5,
      input: 2,
      output: 10,
      tiers: [
        {
          cacheRead: 0.2,
          cacheWrite: 5,
          input: 4,
          inputTokensAbove: 272_000,
          output: 15,
        },
      ],
    },
    id: "gpt-6.2-sol",
    name: "GPT-6.2 Sol",
  },
];

export function appOpenAIProvider(): ReturnType<typeof openaiProvider> {
  const provider = openaiProvider();
  const chat = provider.getModels();
  const extra = supplement.filter(
    ({ id }) => !chat.some((model) => model.id === id)
  );
  const all = provider.getAllModels?.() ?? chat;
  return {
    ...provider,
    getAllModels: () => [...all, ...extra],
    getModels: () => [...chat, ...extra],
  };
}
