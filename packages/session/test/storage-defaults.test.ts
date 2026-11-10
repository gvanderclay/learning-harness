import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { join, relative, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { faux } from "@learning-harness/models";
import { memoryFolders } from "@learning-harness/sources";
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

const captureError = {
  message: "Debug capture directory must be outside the course directory.",
};
const pdfError = {
  message:
    "PDF private directories must be outside the course and credential/agent locations.",
};

test("Session startup preserves capture admission asymmetry, alias resolution and source identity", async (t) => {
  const { home, labs, root } = await fixture(t);
  const alias = join(root, "course-alias");
  await symlink(labs, alias);
  const folders = memoryFolders();
  const protectedRoots = [join(root, "private-a"), join(root, "private-b")];
  const options = {
    labsDirectory: alias,
    models: faux([]).runtime,
    promptsDirectory,
    sources: { folders, protectedRoots },
  };
  // Capture rejects equality/descendants, including a missing child below a symlink.
  for (const directory of [
    labs,
    join(labs, "debug"),
    join(alias, "missing/debug"),
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: serial public startup attempts avoid overlapping store leases.
    await assert.rejects(
      Sessions.start({ ...options, debugCaptureDirectory: directory }),
      captureError
    );
  }
  // A course ancestor is currently admitted for capture (unlike PDF roots).
  const captureDirectory = await realpath(resolve(".scratch/tmp"));
  const manager = await Sessions.start({
    ...options,
    debugCaptureDirectory: captureDirectory,
  });
  try {
    assert.equal(manager.sources.folders, folders);
    assert.deepEqual(manager.sources.protection.protectedRoots, [
      ...protectedRoots,
      join(home, "Library/Application Support/dev.learningharness.app/debug"),
      captureDirectory,
      join(
        home,
        "Library/Application Support/dev.learningharness.app/pdf-store"
      ),
      join(
        home,
        "Library/Application Support/dev.learningharness.app/pdf-models"
      ),
    ]);
    assert.equal(
      manager.storeId,
      createHash("sha256")
        .update(await realpath(labs))
        .digest("hex")
    );
  } finally {
    await manager.close();
  }
});

test("Session startup keeps absent/empty capture disabled and explicit empty PDF roots distinct from defaults", async (t) => {
  const { labs, home, root } = await fixture(t);
  const options = {
    labsDirectory: labs,
    models: faux([]).runtime,
    promptsDirectory,
  };
  for (const capture of [{}, { debugCaptureDirectory: "" }]) {
    // biome-ignore lint/performance/noAwaitInLoops: each manager releases the course lease.
    const manager = await Sessions.start({ ...options, ...capture });
    try {
      assert.deepEqual(await manager.sources.folders.read(), {
        folders: [],
        ok: true,
      });
      assert.equal(manager.sources.protection.protectedRoots.length, 3);
      assert.deepEqual(await readdir(home), []);
    } finally {
      await manager.close();
    }
  }
  for (const field of ["storeDirectory", "modelDirectory"] as const) {
    // Empty PDF paths resolve to cwd, an ancestor of this synthetic course, not a default.
    // biome-ignore lint/performance/noAwaitInLoops: startup cases are serialized.
    await assert.rejects(
      Sessions.start({
        ...options,
        pdf: {
          modelDirectory: join(root, "models"),
          storeDirectory: join(root, "store"),
          [field]: "",
        },
      }),
      pdfError
    );
  }
});

test("Session startup preserves prompt, canonical course, capture, PDF admission, then store-open precedence", async (t) => {
  const { labs, root } = await fixture(t);
  const missing = join(root, "missing");
  const options = {
    debugCaptureDirectory: labs,
    labsDirectory: labs,
    models: faux([]).runtime,
    pdf: { modelDirectory: labs, storeDirectory: labs },
    promptsDirectory,
  };
  await assert.rejects(
    Sessions.start({ ...options, promptsDirectory: missing }),
    (error: unknown) =>
      error instanceof Error && error.message.includes(missing)
  );
  await assert.rejects(Sessions.start({ ...options, labsDirectory: missing }), {
    code: "ENOENT",
  });
  await assert.rejects(Sessions.start(options), captureError);
  // An occupied store must not hide admission failures.
  const manager = await Sessions.start({
    labsDirectory: labs,
    models: options.models,
    promptsDirectory,
  });
  try {
    await assert.rejects(Sessions.start(options), captureError);
    await assert.rejects(
      Sessions.start({ ...options, debugCaptureDirectory: "" }),
      pdfError
    );
  } finally {
    await manager.close();
  }
});
