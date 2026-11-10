export const DOCUMENT_PREFIX = "title: none | text: ";
export const QUERY_PREFIX = "task: search result | query: ";
export const DIMENSION = 768;
export const CONTEXT_SIZE = 2048;
export const RUNTIME_IDENTITY = Object.freeze({
  contextSize: CONTEXT_SIZE,
  dimension: DIMENSION,
  documentPrefix: DOCUMENT_PREFIX,
  queryPrefix: QUERY_PREFIX,
  runtime: "node-llama-cpp-3.22.3/metal/gpuLayers-max/l2-v1",
});
/** Raw pooled vectors; callers own prefixing, token checks and normalization. */
export interface EmbeddingEngine {
  calculateInputLength: (text: string) => number;
  dispose: () => Promise<void>;
  embed: (text: string) => Promise<readonly number[]>;
}
export function normalize(vector: readonly number[]): number[] {
  if (vector.length !== DIMENSION || vector.some((x) => !Number.isFinite(x))) {
    throw new Error("Invalid embedding vector dimension or values");
  }
  const norm = Math.hypot(...vector);
  if (!Number.isFinite(norm) || norm === 0) {
    throw new Error("Invalid zero/nonfinite embedding vector norm");
  }
  return vector.map((x) => x / norm);
}
export async function embedText(
  engine: EmbeddingEngine,
  text: string,
  kind: "document" | "query",
  signal?: AbortSignal
): Promise<number[]> {
  signal?.throwIfAborted();
  const input = (kind === "document" ? DOCUMENT_PREFIX : QUERY_PREFIX) + text;
  const tokens = engine.calculateInputLength(input);
  if (!Number.isSafeInteger(tokens) || tokens < 1 || tokens >= CONTEXT_SIZE) {
    throw new Error(
      "Embedding input exceeds usable context or has invalid token count"
    );
  }
  // getEmbeddingFor has no AbortSignal (3.22.3 LlamaEmbeddingContext.d.ts).
  // Native work must settle before disposal; never claim to interrupt it.
  const vector = await engine.embed(input);
  signal?.throwIfAborted();
  return normalize(vector);
}
