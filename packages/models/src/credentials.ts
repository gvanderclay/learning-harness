// App-owned plaintext credentials. Never uses coding-agent AuthStorage.
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  type FileHandle,
  mkdir,
  open,
  readlink,
  realpath,
  rename,
  symlink,
  unlink,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from "@earendil-works/pi-ai";

interface AuthFile {
  credentials: Record<string, Credential>;
  deviceId: string;
  version: 1;
}

const OWNER_PATTERN = /^(?<pid>\d+)-[0-9a-f-]{36}$/u;

export function lockOwner(target: string): { pid: number; alive: boolean } {
  const match = OWNER_PATTERN.exec(target);
  if (!match) {
    throw new Error("Invalid credential lock owner");
  }
  const pid = Number(match.groups?.pid);
  if (!Number.isSafeInteger(pid) || pid < 1) {
    throw new Error("Invalid credential lock pid");
  }
  try {
    process.kill(pid, 0);
    return { alive: true, pid };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") {
      return { alive: false, pid };
    }
    if ((error as NodeJS.ErrnoException).code === "EPERM") {
      return { alive: true, pid };
    }
    throw error;
  }
}

export class CredentialLockTimeoutError extends Error {
  constructor(lock: string, description: string, options: ErrorOptions) {
    super(
      `credential store locked: ${lock} (${description}); stop the backend and run just unlock`,
      options
    );
    this.name = "CredentialLockTimeoutError";
  }
}

export class CredentialFileStore implements CredentialStore {
  readonly path: string;
  readonly lockTimeoutMs: number;

  constructor(
    path = process.env.LH_CREDENTIALS_FILE ??
      join(
        homedir(),
        "Library/Application Support/dev.learningharness.app/credentials.json"
      ),
    lockTimeoutMs = 30_000
  ) {
    this.path = resolve(path);
    this.lockTimeoutMs = lockTimeoutMs;
  }

  private async prepare(): Promise<void> {
    await mkdir(dirname(this.path), { mode: 0o700, recursive: true });
    if ((await realpath(dirname(this.path))) !== dirname(this.path)) {
      throw new Error("credential directory must not contain symlinks");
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
        throw new Error("invalid credential file");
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

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: lock acquisition, timeout and owner-safe release are one protocol.
  private async locked<T>(
    fn: (data: AuthFile) => Promise<T>,
    options?: AuthOperationOptions
  ): Promise<T> {
    await this.prepare();
    const lock = `${this.path}.lock`;
    const owner = `${process.pid}-${randomUUID()}`;
    const deadline = Date.now() + this.lockTimeoutMs;
    for (;;) {
      options?.signal?.throwIfAborted();
      try {
        // biome-ignore lint/performance/noAwaitInLoops: lock acquisition must be sequential.
        await symlink(owner, lock);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw error;
        }
        if (Date.now() >= deadline) {
          let description = "unknown owner";
          try {
            const { pid, alive } = lockOwner(await readlink(lock));
            description = `pid ${pid} is ${alive ? "alive" : "dead"}`;
          } catch (readError) {
            if ((readError as NodeJS.ErrnoException).code === "ENOENT") {
              continue;
            }
          }
          // biome-ignore lint/style/useErrorCause: this custom error forwards cause to Error.
          throw new CredentialLockTimeoutError(lock, description, {
            cause: error,
          });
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
      try {
        if ((await readlink(lock)) === owner) {
          await unlink(lock);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          // biome-ignore lint/correctness/noUnsafeFinally: lock release failures must be reported.
          throw error;
        }
      }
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
