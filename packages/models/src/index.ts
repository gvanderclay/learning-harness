import type { StreamFn, ThinkingLevel } from "@earendil-works/pi-agent-core";
import {
  type Api,
  createModels,
  getSupportedThinkingLevels,
  type Model,
  type Models,
  type MutableModels,
} from "@earendil-works/pi-ai";
import {
  type FauxResponseStep,
  fauxProvider,
} from "@earendil-works/pi-ai/providers/faux";
import { mistralProvider } from "@earendil-works/pi-ai/providers/mistral";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import { createClaudeCodeProvider } from "./claude-code/provider.ts";
import { streamClaudeCode } from "./claude-code/stream.ts";
import { CredentialFileStore } from "./credentials.ts";
import { appOpenAIProvider } from "./openai-provider.ts";

// biome-ignore lint/performance/noBarrelFile: public models boundary; callers must not import private modules.
export {
  endClaudeCodeProcesses,
  liveProcessCount,
} from "./claude-code/live-processes.ts";
export { createClaudeCodeStreamFunction } from "./claude-code/stream.ts";
export { CredentialFileStore } from "./credentials.ts";
export {
  type DebugCapture,
  debugCapture,
  debugCaptureDirectory,
} from "./debug-capture.ts";
export { loginErrorMessage } from "./login-error.ts";
export {
  firstDifference,
  type PayloadComposition,
  type PayloadSections,
  type PrefixDifference,
  payloadComposition,
  payloadSections,
} from "./payload-shape.ts";
export {
  completeAssistant,
  providerErrorMessage,
  providerRetryPolicy,
} from "./retry.ts";
export {
  type ModelChoices,
  type ModelSelection,
  ModelSettings,
  ModelSettingsError,
  type ModelsSettingsState,
  type TaskRuntimes,
} from "./settings.ts";

export interface ModelRuntime {
  readonly model: Model<Api>;
  /** Override only the backoff clock for deterministic callers/tests; the retry budget stays fixed. */
  readonly retryBaseDelayMs?: number;
  readonly stream: StreamFn;
  readonly thinking: ThinkingLevel;
}

export function runtimeFor(
  models: Models,
  model: Model<Api>,
  thinking = defaultThinking(model)
): ModelRuntime {
  return {
    model,
    stream: (_model, context, options) => {
      const { reasoning: _reasoning, ...forwardedOptions } = options ?? {};
      const requestOptions = {
        ...forwardedOptions,
        cacheRetention: "short",
        maxTokens: model.maxTokens,
        transport: "sse",
      } satisfies NonNullable<Parameters<StreamFn>[2]>;
      return models.streamSimple(model, context, {
        ...requestOptions,
        ...(thinking === "off" ? {} : { reasoning: thinking }),
      });
    },
    thinking,
  };
}

export async function opencodeGo(input: {
  readonly modelId: string;
  readonly apiKey: string;
}): Promise<ModelRuntime> {
  const apiKey = input.apiKey.trim();
  if (!apiKey) {
    throw new Error("OpenCode Go requires an API key");
  }
  const models = createModels({
    authContext: {
      env: (name) =>
        Promise.resolve(name === "OPENCODE_API_KEY" ? apiKey : undefined),
      fileExists: () => Promise.resolve(false),
    },
  });
  models.setProvider(opencodeGoProvider());
  const model = models.getModel("opencode-go", input.modelId);
  if (!model) {
    throw new Error(`Unknown OpenCode Go model: ${input.modelId}`);
  }
  if (!(await models.getAuth(model))) {
    throw new Error("OpenCode Go credentials are unavailable");
  }
  return runtimeFor(models, model);
}

export function appModels(credentials: CredentialFileStore): MutableModels {
  const models = createModels({
    authContext: {
      env: () => Promise.resolve(undefined),
      fileExists: () => Promise.resolve(false),
    },
    credentials,
  });
  models.setProvider(appOpenAIProvider());
  models.setProvider(mistralProvider());
  models.setProvider(createClaudeCodeProvider(streamClaudeCode));
  return models;
}

/** Kept for the ChatGPT login and headless diagnostic clients. */
export const chatgptModels = appModels;

export async function chatgpt(
  input: {
    readonly modelId?: string;
    readonly credentials?: CredentialFileStore;
  } = {}
): Promise<ModelRuntime> {
  const credentials = input.credentials ?? new CredentialFileStore();
  if ((await credentials.read("openai"))?.type !== "oauth") {
    throw new Error("ChatGPT is not signed in; run just login");
  }
  const models = chatgptModels(credentials);
  const modelId = input.modelId ?? "gpt-6-luna";
  const model = models.getModel("openai", modelId);
  if (!model) {
    throw new Error(`Unknown ChatGPT model: ${modelId}`);
  }
  if (!(await models.getAuth(model))) {
    throw new Error("ChatGPT credentials unavailable; run just login");
  }
  return runtimeFor(models, model);
}

export interface FauxRuntime {
  remainingResponses: () => number;
  readonly runtime: ModelRuntime;
}

export function faux(responses: readonly FauxResponseStep[]): FauxRuntime {
  const provider = fauxProvider();
  provider.setResponses([...responses]);
  const models = createModels();
  models.setProvider(provider.provider);
  return {
    remainingResponses: () => provider.getPendingResponseCount(),
    runtime: runtimeFor(models, provider.getModel()),
  };
}

const DEFAULT_THINKING_ORDER: readonly ThinkingLevel[] = [
  "medium",
  "low",
  "high",
  "minimal",
  "xhigh",
  "max",
];

export function defaultThinking(model: Model<Api>): ThinkingLevel {
  const supported = getSupportedThinkingLevels(model);
  for (const level of DEFAULT_THINKING_ORDER) {
    if (supported.includes(level)) {
      return level;
    }
  }
  return supported[0] ?? "off";
}

const ENVIRONMENT_KEYS = [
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
  "OPENCODE_API_KEY",
];

export function allowedEnvironment(
  input: Readonly<Record<string, string | undefined>>
): Readonly<Record<string, string>> {
  const environment: Record<string, string> = {};
  for (const key of ENVIRONMENT_KEYS) {
    const value = input[key];
    if (value !== undefined) {
      environment[key] = value;
    }
  }
  return environment;
}
