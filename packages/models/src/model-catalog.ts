import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import {
  type Api,
  getSupportedThinkingLevels,
  isModelType,
  type Model,
  type ModelsStoreEntry,
  type ModelThinkingLevel,
  type MutableModels,
  type Provider,
} from "@earendil-works/pi-ai";
import { getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/all";
import {
  type CatalogModel,
  type CatalogProvider,
  catalogProviders,
  nonnegative,
  object,
  readCatalog,
} from "./catalog-metadata.ts";
import { replaceSettingsFile } from "./settings-file.ts";

const STALE_MS = 4 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4000;
const MAX_BYTES = 1024 * 1024;
const ETAG = /^(?:W\/)?"[\x21\x23-\x7e]{0,256}"$/u;

export interface CatalogOptions {
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}
export interface CatalogRefreshProviderResult {
  readonly added: number;
  readonly provider: CatalogProvider;
  readonly status: "fresh" | "unchanged" | "updated" | "failed";
}
export interface CatalogRefreshResult {
  readonly providers: CatalogRefreshProviderResult[];
}
interface CachedCatalog extends ModelsStoreEntry {
  readonly checkedAt: number;
  readonly models: readonly CatalogModel[];
}
interface CatalogJob {
  pending: boolean;
  readonly result: Promise<CatalogRefreshProviderResult>;
}
interface SavedModel {
  readonly id: string;
  readonly image: boolean;
  readonly provider: string;
  readonly thinking: ModelThinkingLevel;
}
// Network runs outside the settings write lane. Publication uses it so a save
// cannot slip between checking selected models and changing the catalog.
type CoordinatePublication = (
  commit: (
    saved: readonly SavedModel[]
  ) => Promise<CatalogRefreshProviderResult>
) => Promise<CatalogRefreshProviderResult>;

function etag(value: unknown): string | undefined {
  return typeof value === "string" && ETAG.test(value) ? value : undefined;
}

async function decodeBody(response: Response): Promise<unknown> {
  if (!response.body) {
    throw new Error("Missing public catalog body");
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > MAX_BYTES) {
      throw new Error("Public catalog exceeds size limit");
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function readCache(provider: CatalogProvider, json: string): CachedCatalog {
  const data = object(JSON.parse(json));
  if (!(data && nonnegative(data.checkedAt) && Array.isArray(data.models))) {
    throw new Error("Invalid cached model catalog");
  }
  const validator = etag(data.etag);
  return {
    checkedAt: data.checkedAt,
    ...(validator === undefined ? {} : { etag: validator }),
    ...(nonnegative(data.lastModified)
      ? { lastModified: data.lastModified }
      : {}),
    models: readCatalog(provider, data.models),
  };
}

/**
 * Public metadata is independent of account configuration. pi-ai 1.5.2
 * Models.refresh gates its network phase on provider auth, even in
 * "configured" mode (dist/models.js). Use its public provider registration
 * API, not the coding-agent's private network helper or a spoofed credential.
 */
export class ModelCatalog {
  readonly ready: Promise<void>;
  readonly #path: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #bundledAt = getBuiltinModelDataGeneratedAt();
  readonly #cached = new Map<CatalogProvider, CachedCatalog>();
  readonly #builtin = new Map<CatalogProvider, Provider>();
  readonly #visible = new Map<CatalogProvider, readonly Model<Api>[]>();
  readonly #flight = new Map<CatalogProvider, CatalogJob>();

  constructor(path: string, models: MutableModels, options: CatalogOptions) {
    this.#path = path;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#now = options.now ?? Date.now;
    this.ready = Promise.all(
      catalogProviders.map(async (id) => {
        const provider = models.getProvider(id);
        if (!provider) {
          throw new Error(`Missing catalog provider: ${id}`);
        }
        this.#builtin.set(id, provider);
        models.setProvider({
          ...provider,
          getAllModels: () => [
            ...(this.#visible.get(id) ?? provider.getModels()),
            ...(provider
              .getAllModels?.()
              .filter((model) => !isModelType(model, "chat")) ?? []),
          ],
          getModels: () => this.#visible.get(id) ?? provider.getModels(),
        });
        try {
          const json = await readFile(this.#file(id), "utf8");
          const cached = readCache(id, json);
          this.#cached.set(id, cached);
          this.#visible.set(id, this.#merge(id, cached));
        } catch {
          // Missing, damaged, or inaccessible cache never blocks the bundle.
        }
      })
    ).then(() => undefined);
  }

  #file(provider: CatalogProvider): string {
    return `${this.#path}.catalog.${provider}.json`;
  }

  #merge(provider: CatalogProvider, cached: CachedCatalog): Model<Api>[] {
    const bundled = this.#builtin.get(provider)?.getModels() ?? [];
    const merged = new Map(bundled.map((model) => [model.id, model]));
    const useForExisting =
      this.#bundledAt === undefined ||
      cached.lastModified === undefined ||
      cached.lastModified > this.#bundledAt;
    for (const model of cached.models) {
      if (useForExisting || !merged.has(model.id)) {
        merged.set(model.id, model);
      }
    }
    return [...merged.values()];
  }

  async #persist(
    provider: CatalogProvider,
    entry: CachedCatalog
  ): Promise<void> {
    const json = JSON.stringify(entry);
    if (Buffer.byteLength(json) > MAX_BYTES || entry.models.length > 1024) {
      throw new Error("Model catalog cache exceeds size limit");
    }
    await replaceSettingsFile(this.#file(provider), json);
    this.#cached.set(provider, entry);
  }

  async #publish(
    provider: CatalogProvider,
    entry: CachedCatalog,
    selected: readonly SavedModel[]
  ): Promise<CatalogRefreshProviderResult> {
    const previous =
      this.#visible.get(provider) ??
      this.#builtin.get(provider)?.getModels() ??
      [];
    const oldById = new Map(previous.map((model) => [model.id, model]));
    const ids = new Set(entry.models.map((model) => model.id));
    // Omission isn't evidence that an existing saved model no longer works.
    const retained =
      this.#cached
        .get(provider)
        ?.models.filter(
          (model) =>
            !ids.has(model.id) &&
            selected.some((choice) => choice.id === model.id)
        ) ?? [];
    const next = { ...entry, models: [...entry.models, ...retained] };
    const merged = this.#merge(provider, next);
    const newById = new Map(merged.map((model) => [model.id, model]));
    for (const choice of selected) {
      const model = newById.get(choice.id);
      if (
        !model ||
        (choice.image && !model.input.includes("image")) ||
        !getSupportedThinkingLevels(model).includes(choice.thinking)
      ) {
        return { added: 0, provider, status: "failed" };
      }
    }
    await this.#persist(provider, next);
    this.#visible.set(provider, merged);
    return {
      added: merged.filter(({ id }) => !oldById.has(id)).length,
      provider,
      status: isDeepStrictEqual(newById, oldById) ? "unchanged" : "updated",
    };
  }

  async #check(
    provider: CatalogProvider,
    coordinate: CoordinatePublication
  ): Promise<CatalogRefreshProviderResult> {
    const result = (
      status: CatalogRefreshProviderResult["status"],
      added = 0
    ) => ({ added, provider, status });
    try {
      const stored = this.#cached.get(provider);
      const headers: Record<string, string> = { accept: "application/json" };
      if (stored?.etag) {
        headers["if-none-match"] = stored.etag;
      } else if (stored?.lastModified !== undefined) {
        headers["if-modified-since"] = new Date(
          stored.lastModified
        ).toUTCString();
      }
      const url = new URL(`https://pi.dev/api/models/providers/${provider}`);
      url.searchParams.set("types", "chat,image,classifier");
      const response = await this.#fetch(url, {
        credentials: "omit",
        headers,
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const checkedAt = this.#now();
      const validator = etag(response.headers.get("etag"));
      if (
        response.status === 304 &&
        stored &&
        (headers["if-none-match"] || headers["if-modified-since"])
      ) {
        await this.#persist(provider, {
          ...stored,
          checkedAt,
          ...(validator === undefined ? {} : { etag: validator }),
        });
        return result("unchanged");
      }
      if (response.status !== 200) {
        await response.body?.cancel();
        return result("failed");
      }
      const models = readCatalog(provider, await decodeBody(response));
      const lastModified = Date.parse(
        response.headers.get("last-modified") ?? ""
      );
      if (
        stored?.lastModified !== undefined &&
        Number.isFinite(lastModified) &&
        lastModified < stored.lastModified
      ) {
        // Don't replace a newer cache (or its validator) with a regressed shard.
        return result("failed");
      }
      const entry: CachedCatalog = {
        checkedAt,
        ...(validator === undefined ? {} : { etag: validator }),
        ...(Number.isFinite(lastModified) && lastModified >= 0
          ? { lastModified }
          : {}),
        models,
      };
      return await coordinate((saved) =>
        this.#publish(
          provider,
          entry,
          saved.filter((choice) => choice.provider === provider)
        )
      );
    } catch {
      // Do not expose remote content or I/O details. Last good data stays live.
      return result("failed");
    }
  }

  async refresh(
    force: boolean,
    coordinate: CoordinatePublication
  ): Promise<CatalogRefreshResult> {
    await this.ready;
    const results = catalogProviders.map((provider) => {
      const active = this.#flight.get(provider);
      if (active) {
        return active.result;
      }
      const checkedAt = this.#cached.get(provider)?.checkedAt;
      if (!force && checkedAt !== undefined) {
        const age = this.#now() - checkedAt;
        if (age >= 0 && age < STALE_MS) {
          return { added: 0, provider, status: "fresh" as const };
        }
      }
      const job: CatalogJob = {
        pending: true,
        result: this.#check(provider, coordinate).finally(() => {
          job.pending = false;
          // A force request can add a provider skipped by a stale-only pass.
          // Keep completed work joinable until the whole batch settles.
          if ([...this.#flight.values()].every(({ pending }) => !pending)) {
            this.#flight.clear();
          }
        }),
      };
      this.#flight.set(provider, job);
      return job.result;
    });
    return { providers: await Promise.all(results) };
  }
}
