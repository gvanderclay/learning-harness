import { createHash, randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";

export function learningDirectory(): string {
  return resolve(
    process.env.LH_LEARNING_DIR ?? join(homedir(), ".learningharness")
  );
}
export const sha256 = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");
export async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { mode: 0o700, recursive: true });
  if ((await realpath(path)) !== resolve(path)) {
    throw new Error(`Private directory must not contain symlinks: ${path}`);
  }
  await chmod(path, 0o700);
}
/** File-sync, rename, directory-sync, like record/store atomicReplace. A sync failure
 * propagates; callers must reopen rather than assume an unchanged outcome. */
export async function atomicWrite(
  path: string,
  data: string | Uint8Array
): Promise<void> {
  await privateDirectory(dirname(path));
  const temp = `${path}.${randomUUID()}.tmp`;
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, path);
    const directory = await open(dirname(path), "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  } finally {
    await rm(temp, { force: true });
  }
}
export async function writeJson<T extends TSchema>(
  path: string,
  schema: T,
  value: Static<T>
): Promise<void> {
  if (!Value.Check(schema, value)) {
    throw new Error(
      `Refusing invalid JSON at ${path}: ${JSON.stringify(Value.Errors(schema, value))}`
    );
  }
  await atomicWrite(path, `${JSON.stringify(value, null, 2)}\n`);
}
export async function readJson<T extends TSchema>(
  path: string,
  schema: T
): Promise<Static<T>> {
  const raw: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!Value.Check(schema, raw)) {
    throw new Error(
      `Unsupported version or invalid JSON at ${path}: ${JSON.stringify(Value.Errors(schema, raw))}`
    );
  }
  return raw as Static<T>;
}
export async function optionalText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}
