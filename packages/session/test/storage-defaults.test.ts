import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { join, relative, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { faux } from "@learning-harness/models";
import { Sessions } from "../src/index.ts";
import { labsDirectory, promptsDirectory } from "./support.ts";

async function fixture(t: TestContext) {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const root = await mkdtemp(resolve(".scratch/tmp/storage-defaults-"));
  const home = join(root, "home");
  await mkdir(home);
  t.mock.method(os, "homedir", () => home);
  syncBuiltinESMExports();
  t.after(async () => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await rm(root, { force: true, recursive: true });
  });
  return { home, labs: await labsDirectory(t), root };
}

test("Session startup protects default PDF/capture paths without creating them, including model status", async (t) => {
  const { home, labs } = await fixture(t);
  const appSupport = join(
    home,
    "Library/Application Support/dev.learningharness.app"
  );
  const manager = await Sessions.start({
    labsDirectory: labs,
    models: faux([]).runtime,
    promptsDirectory,
  });
  try {
    assert.deepEqual(manager.sources.protection.protectedRoots, [
      join(appSupport, "debug"),
      join(appSupport, "pdf-store"),
      join(appSupport, "pdf-models"),
    ]);
    assert.equal((await manager.pdfModel.status()).state, "missing");
    assert.deepEqual(await readdir(home), []);
  } finally {
    await manager.close();
  }
});

test("Session PDF overrides resolve relative paths and retain both default and explicit capture protection lazily", async (t) => {
  const { home, labs, root } = await fixture(t);
  const storeDirectory = join(root, "custom-store");
  const modelDirectory = join(root, "custom-models");
  const captureDirectory = join(root, "custom-capture");
  const manager = await Sessions.start({
    debugCaptureDirectory: relative(process.cwd(), captureDirectory),
    labsDirectory: labs,
    models: faux([]).runtime,
    pdf: {
      modelDirectory: relative(process.cwd(), modelDirectory),
      storeDirectory: relative(process.cwd(), storeDirectory),
    },
    promptsDirectory,
  });
  try {
    assert.deepEqual(manager.sources.protection.protectedRoots, [
      join(home, "Library/Application Support/dev.learningharness.app/debug"),
      captureDirectory,
      storeDirectory,
      modelDirectory,
    ]);
    assert.equal((await manager.pdfModel.status()).state, "missing");
    await Promise.all(
      [storeDirectory, modelDirectory, captureDirectory].map((path) =>
        assert.rejects(stat(path), { code: "ENOENT" })
      )
    );
    assert.deepEqual(await readdir(home), []);
  } finally {
    await manager.close();
  }
});
