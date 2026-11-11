import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs, {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { CredentialFileStore } from "./credentials.ts";

async function fixture(t: TestContext) {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const directory = await mkdtemp(
    resolve(".scratch/tmp/credential-reliability-")
  );
  const store = new CredentialFileStore(join(directory, "auth.json"), 100);
  await store.modify("synthetic", async () => ({
    key: "old",
    type: "api_key",
  }));
  const saved = await readFile(store.path, "utf8");
  // Restore live bindings before deleting synthetic fixture files.
  t.after(async () => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await rm(directory, { force: true, recursive: true });
  });
  return { directory, saved, store };
}

for (const fault of ["write", "sync", "close", "rename"] as const) {
  test(`credential owned temp is closed and removed after ${fault} failure; lock releases for retry`, async (t) => {
    const f = await fixture(t);
    const failure = new Error(`injected ${fault}`);
    const originalOpen = fs.open;
    const originalRename = fs.rename;
    const originalUnlink = fs.unlink;
    let temp = "";
    let closed = false;
    let injected = false;
    let removed = false;
    t.mock.method(
      fs,
      "open",
      async (...args: Parameters<typeof originalOpen>) => {
        const handle = await originalOpen(...args);
        if (
          String(args[0]).startsWith(`${f.store.path}.`) &&
          args[1] === "wx"
        ) {
          temp = String(args[0]);
          const close = handle.close.bind(handle);
          t.mock.method(handle, "close", async () => {
            await close();
            closed = true;
            if (fault === "close") {
              injected = true;
              throw failure;
            }
          });
          if (fault === "write") {
            const write = handle.writeFile.bind(handle);
            t.mock.method(handle, "writeFile", async () => {
              await write("partial secret");
              injected = true;
              throw failure;
            });
          } else if (fault === "sync") {
            t.mock.method(handle, "sync", () => {
              injected = true;
              return Promise.reject(failure);
            });
          }
        }
        return handle;
      }
    );
    t.mock.method(
      fs,
      "rename",
      async (...args: Parameters<typeof originalRename>) => {
        if (String(args[0]) === temp && fault === "rename") {
          injected = true;
          throw failure;
        }
        await originalRename(...args);
      }
    );
    t.mock.method(
      fs,
      "unlink",
      async (...args: Parameters<typeof originalUnlink>) => {
        if (String(args[0]) === temp) {
          assert.equal(closed, true, "await close before unlink");
          removed = true;
        }
        await originalUnlink(...args);
      }
    );
    syncBuiltinESMExports();
    await assert.rejects(
      f.store.modify("synthetic", async () => ({
        key: "new",
        type: "api_key",
      })),
      (error) => error === failure
    );
    assert.equal(injected, true, "the real handle fault fired");
    assert.equal(closed, true);
    assert.equal(await readFile(f.store.path, "utf8"), f.saved);
    await assert.rejects(stat(`${f.store.path}.lock`), { code: "ENOENT" });
    assert.deepEqual(await readdir(f.directory), ["auth.json"]);
    assert.equal(removed, true);
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await f.store.modify("synthetic", async () => ({
      key: "retry",
      type: "api_key",
    }));
    assert.deepEqual(await f.store.read("synthetic"), {
      key: "retry",
      type: "api_key",
    });
  });
}

test("credential failed exclusive acquisition does not remove an existing temp", async (t) => {
  const f = await fixture(t);
  const id = "11111111-1111-4111-8111-111111111111";
  const temp = `${f.store.path}.${id}.tmp`;
  await writeFile(temp, "not ours");
  t.mock.method(crypto, "randomUUID", () => id);
  syncBuiltinESMExports();
  await assert.rejects(f.store.delete("synthetic"), { code: "EEXIST" });
  assert.equal(await readFile(temp, "utf8"), "not ours");
  assert.equal(await readFile(f.store.path, "utf8"), f.saved);
  await assert.rejects(stat(`${f.store.path}.lock`), { code: "ENOENT" });
});

test("credential cleanup failure surfaces and still releases the lock", async (t) => {
  const f = await fixture(t);
  const failure = Object.assign(new Error("cleanup refused"), {
    code: "EACCES",
  });
  const originalUnlink = fs.unlink;
  const originalRename = fs.rename;
  t.mock.method(fs, "rename", (...args: Parameters<typeof originalRename>) =>
    args[1] === f.store.path
      ? Promise.reject(new Error("rename failed"))
      : originalRename(...args)
  );
  t.mock.method(fs, "unlink", (...args: Parameters<typeof originalUnlink>) => {
    if (
      String(args[0]).startsWith(`${f.store.path}.`) &&
      String(args[0]).endsWith(".tmp")
    ) {
      return Promise.reject(failure);
    }
    return originalUnlink(...args);
  });
  syncBuiltinESMExports();
  await assert.rejects(
    f.store.delete("synthetic"),
    (error) => error === failure
  );
  assert.equal(await readFile(f.store.path, "utf8"), f.saved);
  await assert.rejects(stat(`${f.store.path}.lock`), { code: "ENOENT" });
});
