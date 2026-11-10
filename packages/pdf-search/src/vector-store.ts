import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type PdfSnapshot,
  type Protection,
  requireProtectedDirectory,
} from "@learning-harness/sources";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { CHUNKER_VERSION, type Passage } from "./chunker.ts";
import {
  DIMENSION,
  type EmbeddingEngine,
  embedText,
  normalize,
  RUNTIME_IDENTITY,
} from "./embedding.ts";
import {
  atomicJson,
  privateDirectory,
  privateFile,
  type SharedMap,
  shared,
} from "./files.ts";
import { MODEL } from "./model.ts";

const EntrySchema = Type.Object(
  {
    checksum: Type.String(),
    contentHash: Type.String(),
    identity: Type.String(),
    ids: Type.Array(Type.String()),
    schema: Type.Literal(1),
    vectors: Type.Array(
      Type.Array(Type.Number(), { maxItems: DIMENSION, minItems: DIMENSION })
    ),
  },
  { additionalProperties: false }
);
type Entry = Static<typeof EntrySchema>;
export function indexIdentity(extractionVersion: string): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        chunker: CHUNKER_VERSION,
        extractionVersion,
        model: {
          repo: MODEL.repo,
          revision: MODEL.revision,
          sha256: MODEL.sha256,
        },
        runtime: RUNTIME_IDENTITY,
        schema: 1,
      })
    )
    .digest("hex");
}
function checksum(vectors: readonly (readonly number[])[]) {
  return createHash("sha256").update(JSON.stringify(vectors)).digest("hex");
}
interface VectorResult {
  readonly cacheHit: boolean;
  readonly vectors: readonly (readonly number[])[];
}
const builds: SharedMap<VectorResult> = new Map();
function valid(
  raw: unknown,
  identity: string,
  snapshot: PdfSnapshot,
  passages: readonly Passage[]
): raw is Entry {
  if (
    !Value.Check(EntrySchema, raw) ||
    raw.identity !== identity ||
    raw.contentHash !== snapshot.contentHash ||
    raw.vectors.length !== passages.length ||
    raw.ids.length !== passages.length ||
    raw.ids.some((id, i) => id !== passages[i]?.id) ||
    raw.checksum !== checksum(raw.vectors)
  ) {
    return false;
  }
  try {
    for (const vector of raw.vectors) {
      normalize(vector);
    }
    return true;
  } catch {
    return false;
  }
}
export function vectorPath(directory: string, snapshot: PdfSnapshot): string {
  return join(
    directory,
    snapshot.contentHash,
    `vectors-v1-${indexIdentity(snapshot.extractionVersion)}.json`
  );
}
export function storedVectors(
  directory: string,
  snapshot: PdfSnapshot,
  passages: readonly Passage[],
  engine: EmbeddingEngine,
  protection: Protection,
  signal?: AbortSignal
): Promise<VectorResult> {
  const identity = indexIdentity(snapshot.extractionVersion);
  const path = vectorPath(directory, snapshot);
  requireProtectedDirectory(path, protection);
  return shared(
    builds,
    path,
    async (sharedSignal) => {
      await privateDirectory(directory, protection);
      await privateDirectory(dirname(path), protection);
      let raw: unknown;
      try {
        await privateFile(path, protection);
        raw = JSON.parse(await readFile(path, "utf8"));
      } catch (error) {
        if (
          (error as NodeJS.ErrnoException).code !== "ENOENT" &&
          !(error instanceof SyntaxError)
        ) {
          throw error;
        }
      }
      if (valid(raw, identity, snapshot, passages)) {
        sharedSignal.throwIfAborted(); // accepting a validated hit commits it
        return { cacheHit: true, vectors: raw.vectors.map(normalize) };
      }
      sharedSignal.throwIfAborted();
      const vectors: number[][] = [];
      for (const passage of passages) {
        vectors.push(
          await embedText(engine, passage.text, "document", sharedSignal)
        );
      }
      sharedSignal.throwIfAborted();
      const entry: Entry = {
        checksum: checksum(vectors),
        contentHash: snapshot.contentHash,
        identity,
        ids: passages.map((p) => p.id),
        schema: 1,
        vectors,
      };
      await atomicJson(path, entry, protection, sharedSignal);
      return { cacheHit: false, vectors };
    },
    signal
  );
}
