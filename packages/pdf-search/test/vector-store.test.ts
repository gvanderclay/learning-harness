import assert from "node:assert/strict";
import fs, {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { chunkPages } from "../src/chunker.ts";
import { indexIdentity, storedVectors } from "../src/vector-store.ts";

const vector = Array.from({ length: 768 }, (_, i) => (i === 0 ? 3 : 0));
function gate(t: TestContext) {
  const reached = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  return {
    enter: async () => {
      reached.resolve();
      await release.promise;
    },
    reached: reached.promise,
    release: release.resolve,
  };
}
function participant(t: TestContext) {
  const controller = new AbortController(),
    joined = Promise.withResolvers<void>();
  const { signal } = controller,
    add = signal.addEventListener.bind(signal);
  t.mock.method(
    signal,
    "addEventListener",
    (...args: Parameters<typeof add>) => {
      add(...args);
      if (args[0] === "abort") {
        joined.resolve();
      }
    }
  );
  return { controller, joined: joined.promise, signal };
}
async function fixture(t: TestContext) {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const directory = await mkdtemp(resolve(".scratch/tmp/vectors-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const snapshot = {
    contentHash: "a".repeat(64),
    extractionVersion: "synthetic-v2",
    pages: [{ label: "v", number: 1, rawText: "synthetic" }],
  };
  const passages = chunkPages(snapshot.contentHash, snapshot.pages);
  const engine = {
    calculateInputLength: () => 10,
    dispose: () => Promise.resolve(),
    embed: async () => vector,
  };
  const protection = { home: directory, protectedRoots: [directory] };
  const path = join(
    directory,
    snapshot.contentHash,
    `vectors-v1-${indexIdentity(snapshot.extractionVersion)}.json`
  );
  return { directory, engine, passages, path, protection, snapshot };
}
for (const boundary of [
  "before-commit",
  "rename-pending",
  "published",
  "cleanup",
  "cache-hit",
] as const) {
  test(`shared vector cancellation commit boundary: ${boundary}`, async (t) => {
    const f = await fixture(t),
      publication = gate(t),
      a = participant(t),
      b = participant(t);
    const originalOpen = fs.open,
      originalRename = fs.rename,
      originalRemove = fs.rm,
      originalRead = fs.readFile;
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    });
    if (boundary === "cache-hit") {
      await storedVectors(
        f.directory,
        f.snapshot,
        f.passages,
        f.engine,
        f.protection
      );
    }
    if (boundary === "before-commit") {
      t.mock.method(
        fs,
        "open",
        async (...args: Parameters<typeof originalOpen>) => {
          const handle = await originalOpen(...args);
          if (String(args[0]).startsWith(`${f.path}.`)) {
            const write = handle.writeFile.bind(handle);
            t.mock.method(
              handle,
              "writeFile",
              async (...writeArgs: Parameters<typeof write>) => {
                await write(...writeArgs);
                await publication.enter();
              }
            );
          }
          return handle;
        }
      );
    } else if (boundary === "cleanup") {
      t.mock.method(
        fs,
        "rm",
        async (...args: Parameters<typeof originalRemove>) => {
          if (String(args[0]).startsWith(`${f.path}.`)) {
            await publication.enter();
          }
          await originalRemove(...args);
        }
      );
    } else if (boundary === "cache-hit") {
      t.mock.method(
        fs,
        "readFile",
        async (...args: Parameters<typeof originalRead>) => {
          const result = await originalRead(...args);
          if (args[0] === f.path) {
            await publication.enter();
          }
          return result;
        }
      );
    } else {
      t.mock.method(
        fs,
        "rename",
        async (...args: Parameters<typeof originalRename>) => {
          if (args[1] === f.path && boundary === "rename-pending") {
            await publication.enter();
          }
          await originalRename(...args);
          if (args[1] === f.path && boundary === "published") {
            await publication.enter();
          }
        }
      );
    }
    syncBuiltinESMExports();
    const result = Promise.allSettled([
      storedVectors(
        f.directory,
        f.snapshot,
        f.passages,
        f.engine,
        f.protection,
        a.signal
      ),
      storedVectors(
        f.directory,
        f.snapshot,
        f.passages,
        f.engine,
        f.protection,
        b.signal
      ),
    ]);
    await Promise.all([publication.reached, a.joined, b.joined]);
    b.controller.abort();
    publication.release();
    const settled = await result;
    const pre = boundary === "before-commit" || boundary === "cache-hit";
    assert.ok(
      settled.every((x) => x.status === (pre ? "rejected" : "fulfilled"))
    );
    if (boundary === "before-commit") {
      await assert.rejects(stat(f.path), { code: "ENOENT" });
      assert.deepEqual(
        await readdir(join(f.directory, f.snapshot.contentHash)),
        []
      );
    } else {
      assert.ok(
        (await readFile(f.path, "utf8")).length > 0,
        "shared successful cache never deleted"
      );
    }
  });
}
test("vector hits repair private directory and file modes", async (t) => {
  const f = await fixture(t);
  await storedVectors(
    f.directory,
    f.snapshot,
    f.passages,
    f.engine,
    f.protection
  );
  const hashDir = join(f.directory, f.snapshot.contentHash);
  await chmod(f.directory, 0o755);
  await chmod(hashDir, 0o755);
  await chmod(f.path, 0o644);
  assert.equal(
    (
      await storedVectors(
        f.directory,
        f.snapshot,
        f.passages,
        f.engine,
        f.protection
      )
    ).cacheHit,
    true
  );
  for (const directory of [f.directory, hashDir]) {
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
  }
  assert.equal((await stat(f.path)).mode & 0o777, 0o600);
});
test("extraction version changes stable identity; revision/hash/runtime/chunker are keyed", async (t) => {
  const f = await fixture(t);
  await storedVectors(
    f.directory,
    f.snapshot,
    f.passages,
    f.engine,
    f.protection
  );
  const next = { ...f.snapshot, extractionVersion: "next" };
  assert.notEqual(
    indexIdentity(next.extractionVersion),
    indexIdentity(f.snapshot.extractionVersion)
  );
  assert.equal(
    (await storedVectors(f.directory, next, f.passages, f.engine, f.protection))
      .cacheHit,
    false
  );
  assert.equal(
    (await readdir(join(f.directory, f.snapshot.contentHash))).length,
    2
  );
});
