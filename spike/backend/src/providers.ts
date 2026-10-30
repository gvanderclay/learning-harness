import { resolve } from "node:path";
import {
  type Api,
  createModels,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import { SpikeCredentialStore, scratchRoot } from "./credentials.ts";

export interface ModelRuntime {
  model: Model<Api>;
  models: Models;
}

/** A single configured provider/model for all roles; no coding-agent registry/config. */
export function createSpikeModels(
  credentials?: SpikeCredentialStore,
  env: NodeJS.ProcessEnv = process.env
) {
  const models = createModels({
    // Losing OAuth must never turn a ChatGPT request into a paid API-key request.
    authContext: {
      env: (name) =>
        Promise.resolve(
          name === "OPENCODE_API_KEY"
            ? env[name]?.trim() || undefined
            : undefined
        ),
      fileExists: () => Promise.resolve(false),
    },
    credentials:
      credentials ??
      new SpikeCredentialStore(
        env.LH_SPIKE_AUTH_FILE ?? resolve(scratchRoot, "spike-auth.json")
      ),
  });
  models.setProvider(openaiProvider());
  models.setProvider(opencodeGoProvider());
  return models;
}

export async function configuredRuntime(
  env: NodeJS.ProcessEnv = process.env
): Promise<ModelRuntime | undefined> {
  const provider = env.LH_PROVIDER ?? "faux";
  if (provider === "faux") {
    return undefined;
  }
  if (provider !== "openai" && provider !== "opencode-go") {
    throw new Error("LH_PROVIDER must be faux, openai, or opencode-go");
  }
  const credentials = new SpikeCredentialStore(
    env.LH_SPIKE_AUTH_FILE ?? resolve(scratchRoot, "spike-auth.json")
  );
  const models = createSpikeModels(credentials, env);
  const id = env.LH_MODEL ?? "gpt-6-luna";
  const model = models.getModel(provider, id);
  if (!model) {
    throw new Error(`unknown model ${provider}/${id}`);
  }
  // OpenAI must use our ChatGPT OAuth, never an ambient OpenAI API key.
  if (
    provider === "openai" &&
    (await credentials.read(provider))?.type !== "oauth"
  ) {
    throw new Error(
      "ChatGPT is not signed in to the spike store; run just spike-login"
    );
  }
  // Resolves/refreshes before the readiness probe; refresh persists via credentials.modify.
  if (!(await models.getAuth(model))) {
    throw new Error(
      `no credentials for ${provider}; set OPENCODE_API_KEY for OpenCode Go`
    );
  }
  return { model, models };
}
