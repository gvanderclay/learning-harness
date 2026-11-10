import { resolve } from "node:path";
import {
  PdfLibrary,
  type PdfLibraryOptions,
  requireProtectedDirectory,
  type SourceAccess,
} from "@learning-harness/sources";
import { chunkPages, type Passage } from "./chunker.ts";
import { type EmbeddingEngine, embedText } from "./embedding.ts";
import type { Consent } from "./model.ts";
import { LocalRuntime } from "./runtime.ts";
import { storedVectors, vectorPath } from "./vector-store.ts";

// biome-ignore lint/performance/noBarrelFile: public pdf-search package boundary.
export { chunkPages, type Passage } from "./chunker.ts";
export type { EmbeddingEngine } from "./embedding.ts";
export {
  type Consent,
  MODEL,
  type ModelConsent,
  ModelConsentError,
} from "./model.ts";
export { type ModelReadiness, PdfModelStore } from "./model-store.ts";

export interface PdfSemanticSearchOptions extends PdfLibraryOptions {
  readonly consent?: Consent | undefined;
  /** Trusted offline-test seam. Not a learner-configurable runtime/model selector. */
  readonly embedding?: EmbeddingEngine | undefined;
  readonly fetcher?: typeof fetch | undefined;
  /** Trusted private subtree, protected in construction AND every SourceAccess. */
  readonly modelDirectory: string;
}
export interface SemanticHit extends Passage {
  readonly score: number;
}
export interface PreparedPdf {
  readonly cacheHit: boolean;
  readonly contentHash: string;
  readonly passageCount: number;
  readonly status: "ok" | "no-text";
}
export interface SemanticResult extends PreparedPdf {
  readonly hits: readonly SemanticHit[];
  readonly notice: string | null;
  readonly weakMatch: boolean;
}
const WEAK_THRESHOLD = 0.7;
const MAX_QUERY_CHARACTERS = 16_384;

export function rankPassages(
  passages: readonly Passage[],
  vectors: readonly (readonly number[])[],
  query: readonly number[],
  topK: number
): SemanticHit[] {
  return passages
    .map((passage, i) => {
      const vector = vectors[i];
      if (!vector) {
        throw new Error("Missing passage vector");
      }
      return {
        hit: {
          ...passage,
          score: query.reduce(
            (sum, value, j) => sum + value * (vector[j] ?? 0),
            0
          ),
        },
        index: i,
      };
    })
    .sort((a, b) => b.hit.score - a.hit.score || a.index - b.index)
    .slice(0, topK)
    .map((x) => x.hit);
}

/** Library only: no AgentTool, reader, provider, settings or UI integration. */
export class PdfSemanticSearch {
  readonly #options: PdfSemanticSearchOptions;
  readonly #library: PdfLibrary;
  readonly #runtime: LocalRuntime;
  readonly #active = new Set<Promise<unknown>>();
  #closing: Promise<void> | undefined;
  constructor(options: PdfSemanticSearchOptions) {
    this.#options = {
      ...options,
      modelDirectory: resolve(options.modelDirectory),
      storeDirectory: resolve(options.storeDirectory),
    };
    requireProtectedDirectory(
      this.#options.modelDirectory,
      options.protection,
      "PDF modelDirectory"
    );
    this.#library = new PdfLibrary(this.#options);
    this.#runtime = new LocalRuntime(this.#options);
  }
  #run<T>(run: () => Promise<T>): Promise<T> {
    if (this.#closing !== undefined) {
      return Promise.reject(new Error("PDF semantic search disposed"));
    }
    const result = run();
    this.#active.add(result);
    // Attach both handlers, no unhandled rejecting finally promise.
    result.then(
      () => this.#active.delete(result),
      () => this.#active.delete(result)
    );
    return result;
  }
  async #prepared(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal,
    expectedHash?: string
  ) {
    requireProtectedDirectory(
      this.#options.modelDirectory,
      access.protection,
      "PDF modelDirectory"
    );
    // FIRST book operation on EVERY call, including warm vectors. SourceLibrary
    // checks original path, current allowed folders, both protected subtrees and hash.
    const snapshot = await this.#library.snapshot(
      path,
      access,
      signal,
      expectedHash
    );
    signal?.throwIfAborted();
    const passages = chunkPages(snapshot.contentHash, snapshot.pages);
    if (!passages.length) {
      return {
        cacheHit: false,
        engine: undefined,
        passages,
        snapshot,
        vectors: [],
      };
    }
    requireProtectedDirectory(
      vectorPath(this.#options.storeDirectory, snapshot),
      access.protection
    );
    const engine =
      this.#options.embedding ??
      (await this.#runtime.get(this.#options.consent, signal));
    const stored = await storedVectors(
      this.#options.storeDirectory,
      snapshot,
      passages,
      engine,
      access.protection,
      signal
    );
    return { passages, snapshot, ...stored, engine };
  }
  prepare(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal
  ): Promise<PreparedPdf> {
    return this.#run(async () => {
      const prepared = await this.#prepared(path, access, signal);
      return {
        cacheHit: prepared.cacheHit,
        contentHash: prepared.snapshot.contentHash,
        passageCount: prepared.passages.length,
        status: prepared.passages.length ? "ok" : "no-text",
      };
    });
  }
  search(
    path: string,
    access: SourceAccess,
    query: string,
    topK = 10,
    signal?: AbortSignal,
    expectedHash?: string
  ): Promise<SemanticResult> {
    return this.#run(async () => {
      if (
        typeof query !== "string" ||
        !query.trim() ||
        query.length > MAX_QUERY_CHARACTERS
      ) {
        throw new Error("Invalid semantic query: use nonempty bounded text");
      }
      if (!Number.isSafeInteger(topK) || topK < 1 || topK > 100) {
        throw new Error("Invalid semantic top-k: integer 1–100 required");
      }
      const prepared = await this.#prepared(path, access, signal, expectedHash);
      const base: PreparedPdf = {
        cacheHit: prepared.cacheHit,
        contentHash: prepared.snapshot.contentHash,
        passageCount: prepared.passages.length,
        status: prepared.passages.length ? "ok" : "no-text",
      };
      if (!prepared.engine) {
        return {
          ...base,
          hits: [],
          notice: "PDF has no extractable text.",
          weakMatch: false,
        };
      }
      const vector = await embedText(prepared.engine, query, "query", signal);
      const hits = rankPassages(
        prepared.passages,
        prepared.vectors,
        vector,
        topK
      );
      const weakMatch = (hits[0]?.score ?? -1) < WEAK_THRESHOLD;
      return {
        ...base,
        hits,
        notice: weakMatch
          ? "Weak match; this PDF may not cover the query."
          : null,
        weakMatch,
      };
    });
  }
  /** Refuse new work, drain active operations (including in-flight native calls),
   * then release context/model/llama. Idempotent. Does not cancel shared builds.
   */
  dispose(): Promise<void> {
    this.#closing ??= Promise.allSettled([...this.#active]).then(async () => {
      await this.#options.embedding?.dispose();
      await this.#runtime.dispose();
    });
    return this.#closing;
  }
}
