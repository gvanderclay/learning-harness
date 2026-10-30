// Spike-only plaintext credentials. Never uses coding-agent's AuthStorage.
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  type FileHandle,
  mkdir,
  open,
  realpath,
  rename,
  rmdir,
  unlink,
} from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from "@earendil-works/pi-ai";

export const scratchRoot = fileURLToPath(
  new URL("../../../.scratch/", import.meta.url)
);

interface AuthFile {
  credentials: Record<string, Credential>;
  deviceId: string;
  version: 1;
}

function within(root: string, target: string): boolean {
  const rel = relative(root, target);
  return (
    rel !== "" &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !rel.startsWith(sep)
  );
}

/**
 * Global file lock (mkdir) serializes read-modify-write across instances and
 * processes, including refresh. Atomic rename and 0600 files keep partial writes
 * and other local users out. A crashed writer leaves a lock: fail closed after
 * 30 s; do not risk double-refreshing a rotating token by stealing a live lock.
 */
export class SpikeCredentialStore implements CredentialStore {
  readonly path: string;

  constructor(
    path = process.env.LH_SPIKE_AUTH_FILE ??
      resolve(scratchRoot, "spike-auth.json")
  ) {
    this.path = resolve(path);
    if (!within(scratchRoot, this.path)) {
      throw new Error(
        "LH_SPIKE_AUTH_FILE must be a file under this repo's .scratch/"
      );
    }
  }

  private async prepare(): Promise<void> {
    await mkdir(scratchRoot, { mode: 0o700, recursive: true });
    // Reject symlinked .scratch and parent directories before touching secrets.
    if ((await realpath(scratchRoot)) !== resolve(scratchRoot)) {
      throw new Error("credential .scratch directory must not be a symlink");
    }
    await mkdir(dirname(this.path), { mode: 0o700, recursive: true });
    const parent = await realpath(dirname(this.path));
    if (parent !== resolve(scratchRoot) && !within(scratchRoot, parent)) {
      throw new Error("credential directory must resolve under .scratch/");
    }
  }

  private async readFile(): Promise<AuthFile> {
    let handle: FileHandle | undefined;
    try {
      // biome-ignore lint/suspicious/noBitwiseOperators: filesystem flags must be combined.
      handle = await open(this.path, constants.O_RDONLY | constants.O_NOFOLLOW);
      const data = JSON.parse(await handle.readFile("utf8")) as AuthFile;
      if (
        data.version !== 1 ||
        typeof data.deviceId !== "string" ||
        !data.credentials ||
        typeof data.credentials !== "object" ||
        Array.isArray(data.credentials)
      ) {
        throw new Error("invalid spike credential file");
      }
      return data;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { credentials: {}, deviceId: randomUUID(), version: 1 };
      }
      throw error;
    } finally {
      await handle?.close();
    }
  }

  private async writeFile(data: AuthFile): Promise<void> {
    const temp = `${this.path}.${randomUUID()}.tmp`;
    const handle = await open(temp, "wx", 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(data, null, 2)}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(temp, this.path);
    } finally {
      await unlink(temp).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") {
          throw error;
        }
      });
    }
  }

  private async locked<T>(
    fn: (data: AuthFile) => Promise<T>,
    options?: AuthOperationOptions
  ): Promise<T> {
    await this.prepare();
    const lock = `${this.path}.lock`;
    const deadline = Date.now() + 30_000;
    for (;;) {
      options?.signal?.throwIfAborted();
      try {
        // biome-ignore lint/performance/noAwaitInLoops: exclusive lock acquisition is sequential.
        await mkdir(lock, { mode: 0o700 });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw error;
        }
        if (Date.now() >= deadline) {
          throw new Error(
            `spike credential store locked: ${lock}; if its writer crashed, stop all spike processes before removing the empty lock directory`,
            { cause: error }
          );
        }
        await delay(
          25,
          undefined,
          options?.signal ? { signal: options.signal } : {}
        );
      }
    }
    try {
      options?.signal?.throwIfAborted();
      return await fn(await this.readFile());
    } finally {
      await rmdir(lock);
    }
  }

  deviceId(): Promise<string> {
    return this.locked(async (data) => {
      await this.writeFile(data);
      return data.deviceId;
    });
  }

  async read(
    providerId: string,
    options?: AuthOperationOptions
  ): Promise<Credential | undefined> {
    await this.prepare();
    options?.signal?.throwIfAborted();
    const data = await this.readFile();
    return Object.hasOwn(data.credentials, providerId)
      ? data.credentials[providerId]
      : undefined;
  }

  async list(
    options?: AuthOperationOptions
  ): Promise<readonly CredentialInfo[]> {
    await this.prepare();
    options?.signal?.throwIfAborted();
    return Object.entries((await this.readFile()).credentials).map(
      ([providerId, credential]) => ({ providerId, type: credential.type })
    );
  }

  modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions
  ): Promise<Credential | undefined> {
    return this.locked(async (data) => {
      const current = Object.hasOwn(data.credentials, providerId)
        ? data.credentials[providerId]
        : undefined;
      const next = await fn(current);
      // Do not recheck cancellation after fn: pi-ai refresh must persist a rotated token.
      if (next !== undefined) {
        Object.defineProperty(data.credentials, providerId, {
          configurable: true,
          enumerable: true,
          value: next,
          writable: true,
        });
        await this.writeFile(data);
      }
      return next ?? current;
    }, options);
  }

  delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    return this.locked(async (data) => {
      delete data.credentials[providerId];
      await this.writeFile(data);
    }, options);
  }
}
