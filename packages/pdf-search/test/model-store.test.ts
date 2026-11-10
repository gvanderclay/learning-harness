import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { MODEL, PdfModelStore } from "../src/index.ts";

test("public readiness is lazy and model-free, missing/invalid are not ready; protected paths remain enforced", async (t) => {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const root = await mkdtemp(resolve(".scratch/tmp/model-status-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const directory = join(root, "models");
  const protection = { home: root, protectedRoots: [directory] };
  const store = new PdfModelStore({ directory, protection });
  assert.deepEqual(
    await readdir(root),
    [],
    "construction does not create a model store"
  );
  assert.equal(await store.readiness(), "missing");
  assert.deepEqual(
    await readdir(root),
    [],
    "GET never downloads or creates files"
  );
  await mkdir(directory);
  await writeFile(join(directory, MODEL.filename), "corrupt synthetic bytes");
  assert.equal(await store.readiness(), "invalid");
  const before = await stat(join(directory, MODEL.filename), { bigint: true });
  assert.equal(await store.readiness(), "invalid");
  const after = await stat(join(directory, MODEL.filename), { bigint: true });
  assert.equal(
    after.ctimeNs,
    before.ctimeNs,
    "unchanged permissions do not invalidate the verified hash on every GET"
  );
  await rm(join(directory, MODEL.filename));
  assert.equal(
    await store.readiness(),
    "missing",
    "a deleted artifact is noticed"
  );
  const outside = join(root, "outside");
  await writeFile(outside, "secret");
  await symlink(outside, join(directory, MODEL.filename));
  await assert.rejects(store.readiness(), Error);
  assert.throws(
    () =>
      new PdfModelStore({ directory: join(root, "unprotected"), protection }),
    Error
  );
});
