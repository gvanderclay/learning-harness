import { readFile } from "node:fs/promises";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import {
  type Api,
  getSupportedThinkingLevels,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import type { ClaudeCodeStatus } from "./claude-code/contract.ts";
import {
  type InstallationOptions,
  inspectClaudeInstallation,
  installationMessage,
  installationRunError,
} from "./claude-code/installation.ts";
import type { CredentialFileStore } from "./credentials.ts";
import {
  appModels,
  defaultThinking,
  type ModelRuntime,
  runtimeFor,
} from "./index.ts";
import {
  type CatalogOptions,
  type CatalogRefreshResult,
  ModelCatalog,
} from "./model-catalog.ts";
import { replaceSettingsFile } from "./settings-file.ts";

export interface ModelSelection {
  readonly id: string;
  readonly provider: string;
  readonly thinking: ThinkingLevel;
}
export interface ModelChoices {
  readonly checker?: ModelSelection;
  readonly reading?: ModelSelection;
  readonly tutor: ModelSelection;
}
export interface TaskRuntimes {
  readonly checker: ModelRuntime;
  readonly reading: ModelRuntime;
  readonly tutor: ModelRuntime;
}
export interface ModelsSettingsState {
  readonly choices: ModelChoices;
  readonly defaults: ModelChoices;
  readonly models: {
    readonly provider: string;
    readonly id: string;
    readonly name: string;
    readonly image: boolean;
    readonly thinking: ThinkingLevel[];
    readonly defaultThinking: ThinkingLevel;
    readonly recommended: boolean;
    readonly price?: { readonly input: number; readonly output: number };
  }[];
  readonly problem?: string;
  readonly providers: {
    readonly id: string;
    readonly name: string;
    readonly available: boolean;
    readonly billing: "plan" | "per-use" | "cli";
    readonly reason?: string;
  }[];
}
export class ModelSettingsError extends Error {}
const CONFIG_ERROR =
  "Model settings cannot be read reliably. Open Models in Settings and save valid choices before trying again.";
const PROVIDERS = [
  { billing: "plan", id: "openai", name: "ChatGPT" },
  { billing: "per-use", id: "mistral", name: "Mistral" },
  { billing: "cli", id: "claude-code", name: "Claude Code" },
] as const;
// Approved shortlist and its evidence/reason: docs/design/model-settings.md.
const RECOMMENDED = new Set([
  "claude-code/opus",
  "claude-code/sonnet",
  "claude-code/haiku",
  "openai/gpt-6.1-sol",
  "openai/gpt-6.2-sol",
  "openai/gpt-6.2-astra",
  "openai/gpt-6-luna",
  "mistral/deepseek-v4-1-flash-1017",
  "mistral/mistral-large-4",
  "mistral/mistral-medium-latest",
  "mistral/mistral-small-latest",
]);

/** App-wide non-secret choices. Each run resolves once; no silent provider fallback. */
export class ModelSettings {
  readonly #models: Models;
  readonly #catalog: ModelCatalog | undefined;
  readonly #credentials: CredentialFileStore;
  readonly #path: string;
  #writing: Promise<unknown> = Promise.resolve();

  readonly #inspectClaude: (
    options?: InstallationOptions
  ) => Promise<ClaudeCodeStatus>;

  constructor(
    path: string,
    credentials: CredentialFileStore,
    options: {
      readonly catalog?: CatalogOptions;
      readonly inspectClaude?: (
        options?: InstallationOptions
      ) => Promise<ClaudeCodeStatus>;
    } = {}
  ) {
    this.#inspectClaude =
      options.inspectClaude ??
      ((inspection) =>
        inspectClaudeInstallation(undefined, undefined, inspection));
    this.#path = path;
    this.#credentials = credentials;
    const models = appModels(credentials);
    this.#models = models;
    this.#catalog =
      options.catalog && new ModelCatalog(path, models, options.catalog);
  }

  defaults(): ModelChoices {
    const model = this.#models.getModel("openai", "gpt-6-luna");
    if (!model) {
      throw new ModelSettingsError(CONFIG_ERROR);
    }
    return {
      tutor: {
        id: model.id,
        provider: model.provider,
        thinking: defaultThinking(model),
      },
    };
  }

  validate(raw: unknown): ModelChoices {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new ModelSettingsError("Choose a tutor model in Settings.");
    }
    const value = raw as Record<string, unknown>;
    if (
      Object.keys(value).some(
        (key) => !["tutor", "checker", "reading"].includes(key)
      )
    ) {
      throw new ModelSettingsError(
        "Model settings contain unsupported fields."
      );
    }
    const choice = (input: unknown, image: boolean): ModelSelection => {
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new ModelSettingsError("Invalid model choice.");
      }
      const item = input as Record<string, unknown>;
      if (
        Object.keys(item).some(
          (key) => !["provider", "id", "thinking"].includes(key)
        ) ||
        typeof item.provider !== "string" ||
        typeof item.id !== "string" ||
        !PROVIDERS.some((p) => p.id === item.provider)
      ) {
        throw new ModelSettingsError("Unknown model provider in Settings.");
      }
      const model = this.#models.getModel(item.provider, item.id);
      if (!model) {
        throw new ModelSettingsError(
          "Unknown model in Settings. Choose an installed model."
        );
      }
      if (image && !model.input.includes("image")) {
        throw new ModelSettingsError(
          "Reading and figures requires a model with image input."
        );
      }
      const supported = getSupportedThinkingLevels(model);
      if (!supported.some((level) => level === item.thinking)) {
        throw new ModelSettingsError(
          "Choose a supported thinking level in Settings."
        );
      }
      return {
        id: model.id,
        provider: model.provider,
        thinking: item.thinking as ThinkingLevel,
      };
    };
    return {
      tutor: choice(value.tutor, false),
      ...(value.checker === undefined
        ? {}
        : { checker: choice(value.checker, false) }),
      ...(value.reading === undefined
        ? {}
        : { reading: choice(value.reading, true) }),
    };
  }

  async #read(): Promise<{ choices: ModelChoices; problem?: string }> {
    try {
      return {
        choices: this.validate(JSON.parse(await readFile(this.#path, "utf8"))),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { choices: this.defaults() };
      }
      // Defaults are a repair form only. resolve() refuses the malformed file.
      return { choices: this.defaults(), problem: CONFIG_ERROR };
    }
  }

  async describe(fresh = true): Promise<ModelsSettingsState> {
    await this.#catalog?.ready;
    const providers = await Promise.all(
      PROVIDERS.map(async ({ billing, id, name }) => {
        if (id === "claude-code") {
          const status = await this.#inspectClaude({ fresh });
          return {
            available: status.state === "meets-minimum",
            billing,
            id,
            name,
            reason: installationMessage(status),
          };
        }
        let available = false;
        try {
          const credential = await this.#credentials.read(id);
          available =
            id === "openai"
              ? credential?.type === "oauth"
              : credential?.type === "api_key" &&
                Boolean(credential.key?.trim());
        } catch {
          /* A broken credential store is unavailable, never echoed to the app. */
        }
        return {
          available,
          billing,
          id,
          name,
          ...(available
            ? {}
            : {
                reason:
                  id === "openai"
                    ? "Not signed in. Run just login in the app folder."
                    : "No API key saved. Add a key below.",
              }),
        };
      })
    );
    return {
      ...(await this.#read()),
      defaults: this.defaults(),
      models: this.#models.getModels().map((model) => ({
        defaultThinking: defaultThinking(model),
        id: model.id,
        image: model.input.includes("image"),
        name: model.name,
        ...(model.provider !== "claude-code" &&
        Number.isFinite(model.cost.input) &&
        Number.isFinite(model.cost.output)
          ? { price: { input: model.cost.input, output: model.cost.output } }
          : {}),
        provider: model.provider,
        recommended: RECOMMENDED.has(`${model.provider}/${model.id}`),
        thinking: getSupportedThinkingLevels(model),
      })),
      providers,
    };
  }

  #serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.#writing.then(operation);
    this.#writing = next.catch(() => undefined);
    return next;
  }

  async save(raw: unknown): Promise<ModelsSettingsState> {
    await this.#catalog?.ready;
    return this.#serialize(async () => {
      const choices = this.validate(raw);
      await replaceSettingsFile(
        this.#path,
        `${JSON.stringify(choices, null, 2)}\n`
      );
      return this.describe(false);
    });
  }

  refreshCatalog(force: boolean): Promise<CatalogRefreshResult> {
    if (!this.#catalog) {
      throw new ModelSettingsError(
        "Model catalog refresh is unavailable in this backend."
      );
    }
    return this.#catalog.refresh(force, (commit) =>
      this.#serialize(async () => {
        const { choices, problem } = await this.#read();
        return commit(
          problem
            ? []
            : [
                { ...choices.tutor, image: false },
                ...(choices.checker
                  ? [{ ...choices.checker, image: false }]
                  : []),
                ...(choices.reading
                  ? [{ ...choices.reading, image: true }]
                  : []),
              ]
        );
      })
    );
  }

  async setMistralKey(raw: string): Promise<ModelsSettingsState> {
    const key = raw.trim();
    if (!key) {
      throw new ModelSettingsError("Enter a Mistral API key.");
    }
    await this.#credentials.modify("mistral", () =>
      Promise.resolve({ key, type: "api_key" })
    );
    return this.describe(false);
  }

  async removeMistralKey(): Promise<ModelsSettingsState> {
    await this.#credentials.delete("mistral");
    return this.describe(false);
  }

  /** Headless override is run-local, never a write to app-wide choices. */
  async resolveOverride(override?: {
    readonly provider: string;
    readonly id: string;
  }): Promise<TaskRuntimes> {
    if (!override) {
      return this.resolve();
    }
    await this.#catalog?.ready;
    const model = this.#models.getModel(override.provider, override.id);
    if (!model) {
      return Promise.reject(
        new ModelSettingsError("Unknown headless override model.")
      );
    }
    return this.resolve({
      tutor: { ...override, thinking: defaultThinking(model) },
    });
  }

  async resolve(override?: ModelChoices): Promise<TaskRuntimes> {
    await this.#catalog?.ready;
    const saved = override
      ? { choices: this.validate(override) }
      : await this.#read();
    if ("problem" in saved && saved.problem) {
      throw new ModelSettingsError(saved.problem);
    }
    const { tutor, checker, reading } = saved.choices;
    const lookup = (selection: ModelSelection) =>
      this.#models.getModel(selection.provider, selection.id);
    // Capture all task metadata before any credential or installation work.
    const tutorModel = lookup(tutor);
    const checkerModel = checker && lookup(checker);
    const readingModel = reading && lookup(reading);
    const resolve = async (
      selection: ModelSelection,
      model: Model<Api> | undefined
    ): Promise<ModelRuntime> => {
      const name =
        PROVIDERS.find((p) => p.id === selection.provider)?.name ??
        selection.provider;
      const unavailable = () =>
        new ModelSettingsError(
          `${name} credentials are unavailable. Open Models in Settings${selection.provider === "openai" ? " and run just login" : " and save a Mistral API key"}, then retry the reply.`
        );
      if (selection.provider === "claude-code") {
        const status = await this.#inspectClaude();
        if (status.state !== "meets-minimum") {
          throw new ModelSettingsError(installationRunError(status));
        }
        if (!model) {
          throw new ModelSettingsError(
            "Unknown Claude Code model in Settings."
          );
        }
        return runtimeFor(this.#models, model, selection.thinking);
      }
      try {
        const credential = await this.#credentials.read(selection.provider);
        if (
          selection.provider === "openai"
            ? credential?.type !== "oauth"
            : credential?.type !== "api_key" || !credential.key?.trim()
        ) {
          throw unavailable();
        }
        if (!(model && (await this.#models.getAuth(model)))) {
          throw unavailable();
        }
        return runtimeFor(this.#models, model, selection.thinking);
      } catch (error) {
        throw new ModelSettingsError(unavailable().message, { cause: error });
      }
    };
    const tutorRuntime = await resolve(tutor, tutorModel);
    return {
      checker: checker ? await resolve(checker, checkerModel) : tutorRuntime,
      reading: reading ? await resolve(reading, readingModel) : tutorRuntime,
      tutor: tutorRuntime,
    };
  }
}
