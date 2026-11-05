import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  unlink,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  CredentialFileStore,
  CredentialLockTimeoutError,
} from "./credentials.ts";
import { loginErrorMessage } from "./login-error.ts";
import { unlock } from "./unlock.ts";

async function fixture() {
  const root = resolve(".scratch/tmp");
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, "lock-"));
  return { dir, path: join(dir, "private", "credentials.json") };
}
const ABSENT = /No credential lock/u;
const LIVE = /live pid/u;
const REMOVED = /Removed credential lock/u;
const dead = 2_147_483_647;
const suffix = "12345678-1234-1234-1234-123456789abc";

test("lock records its owner atomically and private directory and file modes", async () => {
  const { dir, path } = await fixture();
  try {
    const store = new CredentialFileStore(path);
    await store.modify("test", async () => {
      assert.match(
        await readlink(`${path}.lock`),
        new RegExp(`^${process.pid}-[0-9a-f-]{36}$`, "u")
      );
      return { key: "test", type: "api_key" };
    });
    // biome-ignore lint/suspicious/noBitwiseOperators: permission bits
    assert.equal((await stat(join(dir, "private"))).mode & 0o777, 0o700);
    // biome-ignore lint/suspicious/noBitwiseOperators: permission bits
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.equal(
      JSON.parse(await readFile(path, "utf8")).credentials.test.key,
      "test"
    );
    await assert.rejects(readlink(`${path}.lock`), { code: "ENOENT" });
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test("release leaves another owner's lock alone", async () => {
  const { dir, path } = await fixture();
  try {
    const store = new CredentialFileStore(path);
    await store.modify("test", async (current) => {
      await unlink(`${path}.lock`);
      await symlink(`${process.pid}-${suffix}`, `${path}.lock`);
      return current;
    });
    assert.equal(await readlink(`${path}.lock`), `${process.pid}-${suffix}`);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test("lock timeout reports live and dead owners without stealing", async () => {
  const { dir, path } = await fixture();
  try {
    await mkdir(join(dir, "private"));
    const store = new CredentialFileStore(path, 0);
    for (const [pid, state] of [
      [process.pid, "alive"],
      [dead, "dead"],
    ] as const) {
      const target = `${pid}-${suffix}`;
      // biome-ignore lint/performance/noAwaitInLoops: cases use the same lock sequentially.
      await symlink(target, `${path}.lock`);
      await assert.rejects(
        store.deviceId(),
        new RegExp(`pid ${pid} is ${state}.*just unlock`, "u")
      );
      assert.equal(await readlink(`${path}.lock`), target);
      await unlink(`${path}.lock`);
    }
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test("login displays wrapped lock timeout safely but redacts token errors", async () => {
  const { dir, path } = await fixture();
  try {
    await mkdir(join(dir, "private"));
    await symlink(`${process.pid}-${suffix}`, `${path}.lock`);
    const store = new CredentialFileStore(path, 0);
    let caught: unknown;
    try {
      await store.deviceId();
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof CredentialLockTimeoutError);
    const wrapped = new Error("Credential store modify failed for openai", {
      cause: caught,
    });
    const message = loginErrorMessage(wrapped);
    assert.ok(message.includes(`${path}.lock`));
    assert.ok(message.includes(`pid ${process.pid} is alive`));
    assert.ok(message.includes("stop the backend and run just unlock"));
    const secret = "TOKEN_ENDPOINT_SENTINEL_SECRET";
    const sensitive = new Error(`token request failed: ${secret}`);
    assert.equal(
      loginErrorMessage(sensitive),
      "ChatGPT sign-in failed or was cancelled. Retry just login."
    );
    assert.ok(!loginErrorMessage(sensitive).includes(secret));
    assert.equal(
      loginErrorMessage(new Error("Port 1455 is in use, busy")),
      "Port 1455 is in use, busy"
    );
    let deep: Error = caught;
    for (let i = 0; i < 10; i += 1) {
      deep = new Error("wrapped", { cause: deep });
    }
    assert.equal(
      loginErrorMessage(deep),
      "ChatGPT sign-in failed or was cancelled. Retry just login."
    );
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test("unlock handles absent lock, refuses live owner, removes dead owner", async () => {
  const { dir, path } = await fixture();
  try {
    await mkdir(join(dir, "private"));
    assert.match(await unlock(path), ABSENT);
    await symlink(`${process.pid}-${suffix}`, `${path}.lock`);
    await assert.rejects(unlock(path), LIVE);
    await unlink(`${path}.lock`);
    await symlink(`${dead}-${suffix}`, `${path}.lock`);
    assert.match(await unlock(path), REMOVED);
    await assert.rejects(readlink(`${path}.lock`), { code: "ENOENT" });
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test("atomic writes remain parseable while readers race writers", async () => {
  const { dir, path } = await fixture();
  try {
    const store = new CredentialFileStore(path);
    await store.deviceId();
    const writer = (async () => {
      for (let i = 0; i < 20; i += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: exercise sequential replacements.
        await store.modify("test", async () => ({
          key: String(i),
          type: "api_key",
        }));
      }
    })();
    const reader = (async () => {
      for (let i = 0; i < 100; i += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: repeatedly sample concurrent writes.
        assert.equal(JSON.parse(await readFile(path, "utf8")).version, 1);
      }
    })();
    await Promise.all([writer, reader]);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});
