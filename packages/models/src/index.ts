import type { StreamFn, ThinkingLevel } from "@earendil-works/pi-agent-core";
import {
  type Api,
  createModels,
  getSupportedThinkingLevels,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import {
  type FauxResponseStep,
  fauxProvider,
} from "@earendil-works/pi-ai/providers/faux";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";

export interface ModelRuntime {
  readonly model: Model<Api>;
  readonly stream: StreamFn;
  readonly thinking: ThinkingLevel;
}

function runtimeFor(models: Models, model: Model<Api>): ModelRuntime {
  const thinking = defaultThinking(model);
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
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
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
