import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import {
  type Protection,
  requireProtectedDirectory,
} from "@learning-harness/sources";

/** Trusted private paths, not a hostile-user sandbox (same boundary as sources).
 * Recheck canonical descendants too: an existing child symlink must not escape.
 */
export async function privateDirectory(
  directory: string,
  protection: Protection
) {
  requireProtectedDirectory(directory, protection);
  await mkdir(directory, { mode: 0o700, recursive: true });
  await chmod(directory, 0o700);
}
export async function privateFile(path: string, protection: Protection) {
  requireProtectedDirectory(path, protection);
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error("Private cache must be a regular non-symlink file");
  }
  // Avoid changing ctime on every readiness poll when permissions already match.
  if (info.mode % 0o1000 !== 0o600) {
    await chmod(path, 0o600);
  }
}
export async function atomicJson(
  path: string,
  value: unknown,
  protection: Protection,
  signal?: AbortSignal
) {
  await privateDirectory(dirname(path), protection);
  const temp = `${path}.${randomUUID()}.tmp`;
  signal?.throwIfAborted();
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(value), { signal });
    } finally {
      await handle.close();
    }
    signal?.throwIfAborted();
    // Commit: no await between the abort check and dispatch. Late abort never
    // removes a published/shared successful artifact (same as sources text store).
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

interface Pending<T> {
  controller: AbortController;
  promise: Promise<T>;
}
export async function shared<T>(
  map: Map<string, Pending<T>>,
  key: string,
  run: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  signal?.throwIfAborted();
  let pending = map.get(key);
  if (!pending) {
    const controller = new AbortController();
    pending = { controller, promise: run(controller.signal) };
    map.set(key, pending);
  }
  const { controller } = pending;
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  try {
    return await pending.promise;
  } finally {
    signal?.removeEventListener("abort", abort);
    if (map.get(key) === pending) {
      map.delete(key);
    }
  }
}
export type SharedMap<T> = Map<string, Pending<T>>;
