import type { Protection } from "@learning-harness/sources";
import type { LlamaOptions } from "node-llama-cpp";
import { CONTEXT_SIZE, type EmbeddingEngine } from "./embedding.ts";
import { type SharedMap, shared } from "./files.ts";
import { acquireModel, type Consent } from "./model.ts";

export interface RuntimeOptions {
  /** Internal deterministic offline-test seams, never exposed as model settings. */
  readonly acquire?: typeof acquireModel;
  readonly fetcher?: typeof fetch | undefined;
  readonly load?: (
    path: string,
    signal: AbortSignal
  ) => Promise<EmbeddingEngine>;
  readonly modelDirectory: string;
  readonly protection: Protection;
}
export class LocalRuntime {
  readonly #options: RuntimeOptions;
  readonly #loading: SharedMap<EmbeddingEngine> = new Map();
  #engine: EmbeddingEngine | undefined;
  constructor(options: RuntimeOptions) {
    this.#options = options;
  }
  async get(consent?: Consent, signal?: AbortSignal): Promise<EmbeddingEngine> {
    signal?.throwIfAborted();
    if (this.#engine) {
      return this.#engine;
    }
    // Acquisition/consent runs per request BEFORE initialization is shared.
    const path = await (this.#options.acquire ?? acquireModel)({
      consent,
      directory: this.#options.modelDirectory,
      fetcher: this.#options.fetcher,
      protection: this.#options.protection,
      signal,
    });
    if (this.#engine) {
      return this.#engine;
    }
    return shared(
      this.#loading,
      path,
      async (sharedSignal) => {
        const engine = await (this.#options.load ?? loadNativeEngine)(
          path,
          sharedSignal
        );
        if (sharedSignal.aborted) {
          await engine.dispose();
          sharedSignal.throwIfAborted();
        }
        this.#engine = engine;
        return engine;
      },
      signal
    );
  }
  async dispose() {
    await this.#engine?.dispose();
    this.#engine = undefined;
  }
}

/** Lazy import: importing sources/pdf-search and running offline tests never loads native code. */
interface NativeContext {
  calculateInputLength: (text: string) => number;
  dispose: () => Promise<void>;
  getEmbeddingFor: (text: string) => Promise<{ vector: readonly number[] }>;
}
interface NativeModel {
  createEmbeddingContext: (options: {
    contextSize: number;
    createSignal: AbortSignal;
  }) => Promise<NativeContext>;
  dispose: () => Promise<void>;
}
interface NativeHost {
  dispose: () => Promise<void>;
  readonly gpu: unknown;
  loadModel: (options: {
    modelPath: string;
    gpuLayers: "max";
    loadSignal: AbortSignal;
  }) => Promise<NativeModel>;
}
type NativeFactory = (options: LlamaOptions) => Promise<NativeHost>;
export async function loadNativeEngine(
  path: string,
  signal: AbortSignal,
  factory?: NativeFactory
): Promise<EmbeddingEngine> {
  signal.throwIfAborted();
  const getLlama: NativeFactory =
    factory ?? (await import("node-llama-cpp")).getLlama;
  const llama = await getLlama({
    build: "never",
    // No native log can echo private input or ambient debug settings.
    debug: false,
    gpu: "metal",
    logger: () => {
      /* Suppress native logs; embedding input remains private. */
    },
    progressLogs: false,
    skipDownload: true,
  });
  let model: NativeModel | undefined;
  let context: NativeContext | undefined;
  try {
    signal.throwIfAborted();
    if (llama.gpu !== "metal") {
      throw new Error("PDF embeddings require the pinned Metal runtime");
    }
    model = await llama.loadModel({
      gpuLayers: "max",
      loadSignal: signal,
      modelPath: path,
    });
    context = await model.createEmbeddingContext({
      contextSize: CONTEXT_SIZE,
      createSignal: signal,
    });
    signal.throwIfAborted();
    const ctx = context;
    const loaded = model;
    return {
      calculateInputLength: (text) => ctx.calculateInputLength(text),
      dispose: async () => {
        try {
          await ctx.dispose();
        } finally {
          try {
            await loaded.dispose();
          } finally {
            await llama.dispose();
          }
        }
      },
      embed: async (text) => (await ctx.getEmbeddingFor(text)).vector,
    };
  } catch (error) {
    try {
      await context?.dispose();
    } finally {
      try {
        await model?.dispose();
      } finally {
        await llama.dispose();
      }
    }
    throw error;
  }
}
