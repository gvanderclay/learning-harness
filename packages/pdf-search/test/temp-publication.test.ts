import assert from "node:assert/strict";
import crypto, { createHash } from "node:crypto";
import fs, {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { atomicJson } from "../src/files.ts";
import { acquireModel, MODEL } from "../src/model.ts";

const id = "11111111-1111-4111-8111-111111111111";
async function fixture(t: TestContext, publisher: "vector" | "model") {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const directory = await mkdtemp(resolve(".scratch/tmp/search-publication-"));
  const path = join(
    directory,
    publisher === "vector" ? "vectors.json" : MODEL.filename
  );
  const saved = "old invalid target";
  await fs.writeFile(path, saved);
  const bytes = Buffer.from("synthetic weights");
  const artifact = {
    ...MODEL,
    maxBytes: 100,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const protection = { home: directory, protectedRoots: [directory] };
  const run = (
    signal?: AbortSignal,
    fetcher: typeof fetch = async () => new Response(bytes)
  ) =>
    publisher === "vector"
      ? atomicJson(path, { synthetic: true }, protection, signal)
      : acquireModel({
          artifact,
          consent: async () => true,
          directory,
          fetcher,
          protection,
          signal,
        });
  t.after(async () => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await rm(directory, { force: true, recursive: true });
  });
  return { directory, path, run, saved, temp: `${path}.${id}.tmp` };
}

for (const publisher of ["vector", "model"] as const) {
  for (const collision of ["regular", "symlink"] as const) {
    test(`${publisher} failed exclusive acquisition preserves nonowned ${collision} temp`, async (t) => {
      const f = await fixture(t, publisher);
      const referent = join(f.directory, "referent");
      await fs.writeFile(referent, "unrelated");
      if (collision === "regular") {
        await fs.writeFile(f.temp, "not ours");
      } else {
        await symlink(referent, f.temp);
      }
      t.mock.method(crypto, "randomUUID", () => id);
      syncBuiltinESMExports();
      await assert.rejects(f.run(), { code: "EEXIST" });
      assert.equal(
        await readFile(f.temp, "utf8"),
        collision === "regular" ? "not ours" : "unrelated"
      );
      if (collision === "symlink") {
        assert.equal(await readlink(f.temp), referent);
      }
      assert.equal(await readFile(referent, "utf8"), "unrelated");
      assert.equal(await readFile(f.path, "utf8"), f.saved);
      await rm(f.temp);
      await f.run();
      assert.notEqual(await readFile(f.path, "utf8"), f.saved);
    });
  }
}

for (const fault of ["fetch", "validation"] as const) {
  test(`model ${fault} error before open preserves nonowned temp`, async (t) => {
    const f = await fixture(t, "model");
    await fs.writeFile(f.temp, "not ours");
    t.mock.method(crypto, "randomUUID", () => id);
    const failure = new Error("fetch rejected");
    syncBuiltinESMExports();
    await assert.rejects(
      f.run(undefined, async () => {
        if (fault === "fetch") {
          throw failure;
        }
        return new Response("synthetic", {
          headers: { "content-length": "101" },
        });
      }),
      fault === "fetch"
        ? (error) => error === failure
        : { message: "Invalid model download size" }
    );
    assert.equal(await readFile(f.temp, "utf8"), "not ours");
    assert.equal(await readFile(f.path, "utf8"), f.saved);
  });
}

test("vector abort before open preserves nonowned temp", async (t) => {
  const f = await fixture(t, "vector");
  await fs.writeFile(f.temp, "not ours");
  t.mock.method(crypto, "randomUUID", () => id);
  const controller = new AbortController();
  controller.abort();
  syncBuiltinESMExports();
  await assert.rejects(f.run(controller.signal), { name: "AbortError" });
  assert.equal(await readFile(f.temp, "utf8"), "not ours");
  assert.equal(await readFile(f.path, "utf8"), f.saved);
});

for (const fault of ["write", "close", "rename"] as const) {
  test(`vector owned ${fault} failure closes before cleanup and permits retry`, async (t) => {
    const f = await fixture(t, "vector");
    const originalOpen = fs.open,
      originalRename = fs.rename,
      originalRemove = fs.rm;
    const failure = new Error(`injected ${fault}`);
    let closed = false,
      injected = false,
      removed = false,
      temp = "";
    t.mock.method(
      fs,
      "open",
      async (...args: Parameters<typeof originalOpen>) => {
        const handle = await originalOpen(...args);
        if (String(args[0]).startsWith(`${f.path}.`)) {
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
              await write("partial");
              injected = true;
              throw failure;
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
        if (args[1] === f.path && fault === "rename") {
          injected = true;
          throw failure;
        }
        await originalRename(...args);
      }
    );
    t.mock.method(
      fs,
      "rm",
      async (...args: Parameters<typeof originalRemove>) => {
        if (String(args[0]) === temp) {
          assert.equal(closed, true);
          removed = true;
        }
        await originalRemove(...args);
      }
    );
    syncBuiltinESMExports();
    await assert.rejects(f.run(), (error) => error === failure);
    assert.equal(injected, true);
    assert.equal(closed, true);
    assert.equal(removed, true);
    assert.equal(await readFile(f.path, "utf8"), f.saved);
    assert.deepEqual(await readdir(f.directory), ["vectors.json"]);
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await f.run();
    assert.equal((await stat(f.path)).mode & 0o777, 0o600);
  });
}

test("vector abort while owned close settles prevents publication and cleans up", async (t) => {
  const f = await fixture(t, "vector");
  const controller = new AbortController();
  const originalOpen = fs.open;
  let closed = false,
    injected = false;
  t.mock.method(
    fs,
    "open",
    async (...args: Parameters<typeof originalOpen>) => {
      const handle = await originalOpen(...args);
      if (String(args[0]).startsWith(`${f.path}.`)) {
        const close = handle.close.bind(handle);
        t.mock.method(handle, "close", async () => {
          await close();
          closed = true;
          injected = true;
          controller.abort();
        });
      }
      return handle;
    }
  );
  syncBuiltinESMExports();
  await assert.rejects(f.run(controller.signal), { name: "AbortError" });
  assert.equal(injected, true);
  assert.equal(closed, true);
  assert.equal(await readFile(f.path, "utf8"), f.saved);
  assert.deepEqual(await readdir(f.directory), ["vectors.json"]);
});

test("vector non-ENOENT cleanup error remains observable", async (t) => {
  const f = await fixture(t, "vector");
  const failure = Object.assign(new Error("cleanup refused"), {
    code: "EACCES",
  });
  const originalRename = fs.rename,
    originalRemove = fs.rm;
  t.mock.method(fs, "rename", (...args: Parameters<typeof originalRename>) =>
    args[1] === f.path
      ? Promise.reject(new Error("rename failed"))
      : originalRename(...args)
  );
  t.mock.method(fs, "rm", (...args: Parameters<typeof originalRemove>) =>
    String(args[0]).startsWith(`${f.path}.`)
      ? Promise.reject(failure)
      : originalRemove(...args)
  );
  syncBuiltinESMExports();
  await assert.rejects(f.run(), (error) => error === failure);
  assert.equal(await readFile(f.path, "utf8"), f.saved);
});
