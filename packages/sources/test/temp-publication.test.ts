import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs, {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { FolderFile } from "../src/access.ts";
import { openPdfBytes } from "../src/pdf-ops.ts";
import { storedPdf } from "../src/pdf-store.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";

const id = "11111111-1111-4111-8111-111111111111";
async function fixture(t: TestContext, publisher: "settings" | "text") {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const directory = await mkdtemp(resolve(".scratch/tmp/source-publication-"));
  const path =
    publisher === "settings"
      ? join(directory, "folders.json")
      : join(directory, "hash", "text.json");
  await mkdir(dirname(path), { recursive: true });
  const saved =
    publisher === "settings" ? '{"folders":[]}\n' : "invalid old cache";
  await writeFile(path, saved);
  const file = new FolderFile(path);
  let builds = 0;
  const bytes = tinyPdf([
    { runs: [{ text: "Synthetic page", x: 72, y: 700 }] },
  ]);
  const run = (signal?: AbortSignal) =>
    publisher === "settings"
      ? file.write({ folders: [directory] })
      : storedPdf(
          directory,
          "hash",
          bytes.slice(),
          (data) => {
            builds += 1;
            return openPdfBytes(data);
          },
          signal
        );
  t.after(async () => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await rm(directory, { force: true, recursive: true });
  });
  return {
    builds: () => builds,
    directory,
    file,
    path,
    run,
    saved,
    temp: `${path}.${id}.tmp`,
  };
}

for (const publisher of ["settings", "text"] as const) {
  for (const collision of ["regular", "symlink", "dangling"] as const) {
    test(`${publisher} exclusive temp collision preserves ${collision} name, referent and target`, async (t) => {
      const f = await fixture(t, publisher);
      const referent = join(f.directory, "referent");
      if (collision !== "dangling") {
        await writeFile(referent, "unrelated bytes");
      }
      if (collision === "regular") {
        await writeFile(f.temp, "not ours");
      } else {
        await symlink(referent, f.temp);
      }
      t.mock.method(crypto, "randomUUID", () => id);
      syncBuiltinESMExports();
      await assert.rejects(f.run(), { code: "EEXIST" });
      assert.equal(await readFile(f.path, "utf8"), f.saved);
      if (collision === "regular") {
        assert.equal(await readFile(f.temp, "utf8"), "not ours");
      } else {
        assert.equal((await lstat(f.temp)).isSymbolicLink(), true);
        assert.equal(await readlink(f.temp), referent);
      }
      if (collision === "dangling") {
        await assert.rejects(stat(referent), { code: "ENOENT" });
      } else {
        assert.equal(await readFile(referent, "utf8"), "unrelated bytes");
      }
      await rm(f.temp);
      assert.ok(await f.run(), "same queue/build can retry after collision");
      assert.notEqual(await readFile(f.path, "utf8"), f.saved);
      if (publisher === "text") {
        assert.equal(
          f.builds(),
          2,
          "failure must not become a bogus cache hit"
        );
      }
    });
  }
  for (const fault of ["write", "close", "rename"] as const) {
    test(`${publisher} owned ${fault} failure closes before cleanup and permits retry`, async (t) => {
      const f = await fixture(t, publisher);
      const failure = new Error(`injected ${fault}`);
      const originalOpen = fs.open,
        originalRename = fs.rename,
        originalRemove = fs.rm;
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
                await write("partial owned bytes");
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
      assert.equal(injected, true, "fault actually fired on real owned IO");
      assert.equal(closed, true);
      assert.equal(removed, true);
      assert.equal(await readFile(f.path, "utf8"), f.saved);
      assert.deepEqual(await readdir(dirname(f.path)), [
        publisher === "settings" ? "folders.json" : "text.json",
      ]);
      t.mock.restoreAll();
      syncBuiltinESMExports();
      await f.run();
      if (publisher === "text") {
        assert.equal(f.builds(), 2);
      }
    });
  }
}

test("text abort while owned close settles prevents publication and cleans up", async (t) => {
  const f = await fixture(t, "text");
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
  assert.deepEqual(await readdir(dirname(f.path)), ["text.json"]);
});

test("text pre-open shared abort leaves a pre-existing temp untouched", async (t) => {
  const f = await fixture(t, "text");
  await writeFile(f.temp, "not ours");
  const controller = new AbortController();
  const originalChmod = fs.chmod;
  let injected = false;
  t.mock.method(crypto, "randomUUID", () => id);
  t.mock.method(
    fs,
    "chmod",
    async (...args: Parameters<typeof originalChmod>) => {
      await originalChmod(...args);
      if (args[0] === dirname(f.path)) {
        injected = true;
        controller.abort();
      }
    }
  );
  syncBuiltinESMExports();
  await assert.rejects(f.run(controller.signal), { name: "AbortError" });
  assert.equal(injected, true);
  assert.equal(await readFile(f.temp, "utf8"), "not ours");
  assert.equal(await readFile(f.path, "utf8"), f.saved);
});

for (const publisher of ["settings", "text"] as const) {
  test(`${publisher} non-ENOENT cleanup error remains observable`, async (t) => {
    const f = await fixture(t, publisher);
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
}
