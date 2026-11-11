import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  type Protection,
  requireProtectedDirectory,
} from "@learning-harness/sources";
import {
  privateDirectory,
  privateFile,
  type SharedMap,
  shared,
} from "./files.ts";

interface ModelArtifact {
  readonly estimatedBytes: number;
  readonly filename: string;
  readonly maxBytes: number;
  readonly repo: string;
  readonly revision: string;
  readonly sha256: string;
  readonly url: string;
}
export const MODEL: ModelArtifact = Object.freeze({
  estimatedBytes: 310_000_000,
  filename: "embeddinggemma-2-Q8_0.gguf",
  maxBytes: 330_000_000,
  repo: "ggml-org/embeddinggemma-2-GGUF",
  revision: "6ea3e3a309d12a4779cfda98b8c19800d2d5da71",
  sha256: "2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135",
  url: "https://huggingface.co/ggml-org/embeddinggemma-2-GGUF/resolve/6ea3e3a309d12a4779cfda98b8c19800d2d5da71/embeddinggemma-2-Q8_0.gguf",
});
export interface ModelConsent {
  readonly estimatedBytes: number;
  readonly privacy: string;
  readonly repo: string;
  readonly revision: string;
  readonly sha256: string;
  readonly url: string;
}
export type Consent = (info: ModelConsent) => Promise<boolean>;
export class ModelConsentError extends Error {
  readonly code: "consent-required" | "consent-declined";
  constructor(code: "consent-required" | "consent-declined") {
    super(
      code === "consent-required"
        ? "Local embedding model download requires consent"
        : "Local embedding model download declined"
    );
    this.code = code;
  }
}
export async function hashFile(
  path: string,
  signal?: AbortSignal
): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { signal })) {
    hash.update(chunk);
  }
  signal?.throwIfAborted();
  return hash.digest("hex");
}
const downloads: SharedMap<string> = new Map();
interface AcquireOptions {
  /** Internal unit-test seam only. Not exported through package/search API. */
  readonly artifact?: typeof MODEL;
  readonly consent?: Consent | undefined;
  readonly directory: string;
  readonly fetcher?: typeof fetch | undefined;
  readonly protection: Protection;
  readonly signal?: AbortSignal | undefined;
}
async function verified(path: string, options: AcquireOptions) {
  try {
    await privateFile(path, options.protection);
    return (
      (await hashFile(path, options.signal)) ===
      (options.artifact ?? MODEL).sha256
    );
  } catch (error) {
    options.signal?.throwIfAborted();
    if (error instanceof Error && error.message.includes("non-symlink")) {
      throw error;
    }
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}
/** Only callers that individually approved replacement may join a download.
 * A decline cannot inherit another request's concurrent approval/publication. */
export async function acquireModel(options: AcquireOptions): Promise<string> {
  const artifact = options.artifact ?? MODEL;
  const directory = resolve(options.directory);
  requireProtectedDirectory(
    directory,
    options.protection,
    "PDF modelDirectory"
  );
  const path = join(directory, artifact.filename);
  options.signal?.throwIfAborted();
  if (await verified(path, options)) {
    await privateDirectory(directory, options.protection);
    options.signal?.throwIfAborted();
    return path;
  }
  if (!options.consent) {
    throw new ModelConsentError("consent-required");
  }
  const accepted = await options.consent({
    estimatedBytes: artifact.estimatedBytes,
    privacy:
      "Book text and search queries stay on this machine; book text stays local. Only the pinned model weights are downloaded.",
    repo: artifact.repo,
    revision: artifact.revision,
    sha256: artifact.sha256,
    url: artifact.url,
  });
  options.signal?.throwIfAborted();
  if (accepted !== true) {
    throw new ModelConsentError("consent-declined");
  }
  return shared(
    downloads,
    path + artifact.sha256,
    async (signal) => {
      if (await verified(path, { ...options, signal })) {
        return path;
      }
      await privateDirectory(directory, options.protection);
      return download(path, artifact, options.fetcher ?? fetch, signal);
    },
    options.signal
  );
}

async function modelResponse(
  url: string,
  fetcher: typeof fetch,
  signal: AbortSignal
): Promise<Response> {
  let next = url;
  for (let count = 0; count <= 5; count += 1) {
    const parsed = new URL(next);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      throw new Error("Unsafe model redirect");
    }
    // No request body, cookies, ambient credentials, authorization or referrer.
    const response = await fetcher(next, {
      credentials: "omit",
      headers: { accept: "application/octet-stream" },
      method: "GET",
      redirect: "manual",
      referrerPolicy: "no-referrer",
      signal,
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (!location) {
        throw new Error("Missing model redirect location");
      }
      next = new URL(location, next).href;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Model download HTTP ${response.status}`);
    }
    return response;
  }
  throw new Error("Too many model redirects");
}
async function download(
  path: string,
  artifact: typeof MODEL,
  fetcher: typeof fetch,
  signal: AbortSignal
) {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  const temp = `${path}.${randomUUID()}.tmp`;
  let owned = false;
  try {
    const response = await modelResponse(artifact.url, fetcher, bounded);
    const length = response.headers.get("content-length");
    const expected = length === null ? null : Number(length);
    if (
      expected !== null &&
      (!Number.isSafeInteger(expected) ||
        expected < 1 ||
        expected > artifact.maxBytes)
    ) {
      await response.body?.cancel();
      throw new Error("Invalid model download size");
    }
    if (!response.body) {
      throw new Error("Empty model download");
    }
    const file = await open(temp, "wx", 0o600);
    owned = true;
    const hash = createHash("sha256");
    let bytes = 0;
    try {
      for await (const chunk of response.body) {
        bounded.throwIfAborted();
        bytes += chunk.byteLength;
        if (bytes > artifact.maxBytes) {
          throw new Error("Model download size exceeded");
        }
        hash.update(chunk);
        // Await every write: bounded memory/backpressure and partial-write handling.
        let offset = 0;
        while (offset < chunk.byteLength) {
          const written = await file.write(
            chunk,
            offset,
            chunk.byteLength - offset
          );
          if (!written.bytesWritten) {
            throw new Error("Model download write failed");
          }
          offset += written.bytesWritten;
        }
      }
      if (expected !== null && bytes !== expected) {
        throw new Error("Incomplete model download");
      }
      if (hash.digest("hex") !== artifact.sha256) {
        throw new Error("Model SHA256 mismatch");
      }
    } finally {
      await file.close();
    }
    bounded.throwIfAborted();
    await rename(temp, path); // publication commit; late abort does not undo success
    return path;
  } finally {
    if (owned) {
      await rm(temp, { force: true });
    }
  }
}
