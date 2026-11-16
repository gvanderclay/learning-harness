import { homedir } from "node:os";
import {
  CredentialFileStore,
  type ModelRuntime,
  type ModelSelection,
  ModelSettings,
} from "@learning-harness/models";
import { defaultAppPaths } from "@learning-harness/storage";
import type { Build, PricedModel } from "./schema.ts";

const MODEL_OPTION = /^(?<provider>[^/]+)\/(?<id>.+):(?<thinking>[^:]+)$/u;
export const DEFAULT_MODELS = {
  chapters: "claude-code/opus:high",
  checker: "openai/gpt-6.1-sol:high",
  planning: "openai/gpt-6.1-sol:high",
};
export type ModelOptions = typeof DEFAULT_MODELS;
export async function courseModels(
  options: ModelOptions,
  injectedSettings?: ModelSettings
): Promise<{
  models: Build["models"];
  chapters: () => Promise<ModelRuntime>;
  checker: () => Promise<ModelRuntime>;
  planning: () => Promise<ModelRuntime>;
}> {
  const paths = defaultAppPaths(homedir());
  const settings =
    injectedSettings ??
    new ModelSettings(
      process.env.LH_MODELS_FILE ?? paths.modelsFile,
      new CredentialFileStore()
    );
  const state = await settings.describe();
  const selections = Object.fromEntries(
    Object.entries(options).map(([role, value]) => {
      const match = MODEL_OPTION.exec(value);
      if (!match?.groups) {
        throw new Error(`Use --${role} provider/model:thinking.`);
      }
      const { provider, id, thinking } = match.groups;
      return [role, { id, provider, thinking }];
    })
  ) as Record<keyof ModelOptions, ModelSelection>;
  // validate is app-owned catalogue/provider/thinking admission, without resolving
  // credentials for the two models used only by arithmetic in this step.
  for (const [role, selection] of Object.entries(selections)) {
    try {
      settings.validate({ tutor: selection });
    } catch (error) {
      throw new Error(
        `Invalid Course ${role} model ${selection.provider}/${selection.id}:${selection.thinking}. Change it with --${role} provider/model:thinking. ${String(error)}`,
        { cause: error }
      );
    }
  }
  if (
    selections.checker.provider === selections.chapters.provider &&
    selections.checker.id === selections.chapters.id
  ) {
    throw new Error(
      "Course checker must be a different model from Course chapters."
    );
  }
  const priced = (selection: ModelSelection): PricedModel => {
    const model = state.models.find(
      (entry) =>
        entry.provider === selection.provider && entry.id === selection.id
    );
    const provider = state.providers.find(
      (entry) => entry.id === selection.provider
    );
    if (!(model && provider) || (!model.price && provider.billing !== "cli")) {
      throw new Error(
        `Catalogue price unavailable: ${selection.provider}/${selection.id}`
      );
    }
    return {
      images: model.image,
      input: model.price?.input ?? 0,
      output: model.price?.output ?? 0,
      ...(model.price ? {} : { priceAvailable: false }),
      planBilling: provider.billing === "plan" || provider.billing === "cli",
      selection,
    };
  };
  if (priced(selections.checker).priceAvailable === false) {
    throw new Error("Course checker requires a catalogue-priced model.");
  }
  return {
    chapters: async () =>
      (await settings.resolve({ tutor: selections.chapters })).tutor,
    checker: async () =>
      (await settings.resolve({ tutor: selections.checker })).tutor,
    models: {
      chapters: priced(selections.chapters),
      checker: priced(selections.checker),
      planning: priced(selections.planning),
    },
    planning: async () =>
      (await settings.resolve({ tutor: selections.planning })).tutor,
  };
}
