import {
  getSupportedThinkingLevels,
  type Model,
  type ModelCostRates,
  type ModelInputLimits,
  type OpenAIResponsesCompat,
  type ThinkingLevelMap,
} from "@earendil-works/pi-ai";

export const catalogProviders = ["openai", "mistral"] as const;
export type CatalogProvider = (typeof catalogProviders)[number];
const MODEL_ID = /^[a-z0-9][a-z0-9._:-]{0,199}$/iu;
const transport = {
  mistral: { api: "mistral-conversations", baseUrl: "https://api.mistral.ai" },
  openai: { api: "openai-responses", baseUrl: "https://api.openai.com/v1" },
} as const;
export type CatalogModel = Model<(typeof transport)[CatalogProvider]["api"]>;

type Fields = Record<string, unknown>;
export function object(value: unknown): Fields | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Fields)
    : undefined;
}
export function nonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function positiveInteger(value: unknown): value is number {
  return nonnegative(value) && value > 0 && Number.isSafeInteger(value);
}
function invalid(): never {
  throw new Error("Invalid public model metadata");
}

function rates(value: unknown): ModelCostRates {
  const { cacheRead, cacheWrite, input, output } = object(value) ?? {};
  if (
    !(
      nonnegative(cacheRead) &&
      nonnegative(cacheWrite) &&
      nonnegative(input) &&
      nonnegative(output)
    )
  ) {
    return invalid();
  }
  return { cacheRead, cacheWrite, input, output };
}

function cost(value: unknown): CatalogModel["cost"] {
  const base = rates(value);
  const tiers = object(value)?.tiers;
  if (tiers === undefined) {
    return base;
  }
  if (!Array.isArray(tiers)) {
    return invalid();
  }
  return {
    ...base,
    tiers: tiers.map((tier: unknown) => {
      const threshold = object(tier)?.inputTokensAbove;
      if (!nonnegative(threshold)) {
        return invalid();
      }
      return { ...rates(tier), inputTokensAbove: threshold };
    }),
  };
}

// Pick only fields understood by the installed adapters, including in nested
// objects. Never copy headers, sampling/body overrides, or routing metadata.
function pick<T>(
  value: unknown,
  keys: readonly string[],
  valid: (item: unknown) => item is T
): Record<string, T> {
  const source = value === undefined ? {} : object(value);
  if (!source) {
    return invalid();
  }
  const result: Record<string, T> = {};
  for (const key of keys) {
    const item = source[key];
    if (item !== undefined) {
      if (!valid(item)) {
        return invalid();
      }
      result[key] = item;
    }
  }
  return result;
}

const thinkingLevels = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const satisfies readonly (keyof ThinkingLevelMap)[];
const responsesFlags = [
  "supportsAdditionalTools",
  "supportsDeveloperRole",
  "supportsExplicitPromptCacheMode",
  "supportsLongCacheRetention",
  "supportsMaxOutputTokens",
  "supportsMidConvoEffort",
  "supportsMidConvoSystemMessages",
  "supportsOpenAIGrammarTools",
  "supportsStrictMode",
  "supportsToolSearch",
] as const satisfies readonly (keyof OpenAIResponsesCompat)[];
function compat(
  value: unknown,
  provider: CatalogProvider
): OpenAIResponsesCompat {
  return pick(
    value,
    provider === "openai" ? responsesFlags : ["supportsMidConvoSystemMessages"],
    (item): item is boolean => typeof item === "boolean"
  );
}
function inputLimits(value: unknown): ModelInputLimits {
  const result: ModelInputLimits = pick(
    value,
    ["maxRequestBytes"],
    positiveInteger
  );
  const images = object(value)?.images;
  if (images !== undefined) {
    const limits = pick(
      images,
      ["maxPerMessage", "maxPerRequest"],
      positiveInteger
    );
    const resize = object(images)?.resize;
    result.images = {
      ...limits,
      ...(resize === undefined
        ? {}
        : {
            resize: {
              ...pick(
                resize,
                ["maxBytes", "maxHeight", "maxWidth"],
                positiveInteger
              ),
              ...pick(
                resize,
                ["jpegQuality"],
                (item): item is number => positiveInteger(item) && item <= 100
              ),
            },
          }),
    };
  }
  return result;
}

function readChat(provider: CatalogProvider, entry: Fields): CatalogModel {
  const { id, name, contextWindow, maxTokens, reasoning, input } = entry;
  if (
    typeof id !== "string" ||
    !MODEL_ID.test(id) ||
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 200 ||
    typeof reasoning !== "boolean" ||
    !positiveInteger(contextWindow) ||
    !positiveInteger(maxTokens) ||
    !Array.isArray(input) ||
    !input.includes("text") ||
    !input.every((item) => item === "text" || item === "image")
  ) {
    return invalid();
  }
  const model: CatalogModel = {
    ...transport[provider],
    compat: compat(entry.compat, provider),
    contextWindow,
    cost: cost(entry.cost),
    id,
    input: input.includes("image") ? ["text", "image"] : ["text"],
    inputLimits: inputLimits(entry.inputLimits),
    maxTokens,
    name: name.trim(),
    promptCache: pick(
      entry.promptCache,
      ["short", "long"],
      (item): item is number => nonnegative(item) && item > 0
    ),
    provider,
    reasoning,
    thinkingLevelMap: pick(
      entry.thinkingLevelMap,
      thinkingLevels,
      (item): item is string | null =>
        item === null ||
        (typeof item === "string" && item.length > 0 && item.length <= 64)
    ),
    type: "chat",
  };
  if (getSupportedThinkingLevels(model).length === 0) {
    return invalid();
  }
  return model;
}

/** pi.dev ships a provider shard; Pi 1.5.2 accepts arrays, {models: []} or id maps. */
export function readCatalog(
  provider: CatalogProvider,
  value: unknown
): CatalogModel[] {
  const shard = object(value);
  const content =
    shard && Object.hasOwn(shard, "models") ? shard.models : value;
  const map = object(content);
  const rows = Array.isArray(content) ? content : map && Object.values(map);
  if (!rows || rows.length > 1024) {
    return invalid();
  }
  const models = new Map<string, CatalogModel>();
  for (const row of rows) {
    const entry = object(row);
    if (!entry) {
      return invalid();
    }
    if (
      (entry.type !== undefined && entry.type !== "chat") ||
      (entry.provider !== undefined && entry.provider !== provider) ||
      entry.api !== transport[provider].api
    ) {
      continue;
    }
    const model = readChat(provider, entry);
    if (models.has(model.id)) {
      return invalid();
    }
    models.set(model.id, model);
  }
  if (models.size === 0) {
    return invalid();
  }
  return [...models.values()];
}
