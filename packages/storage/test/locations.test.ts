import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultAppPaths } from "../src/index.ts";

test("default app paths use only the explicit synthetic home for all six locations", () => {
  assert.deepEqual(defaultAppPaths("/synthetic/home"), {
    credentialsFile:
      "/synthetic/home/Library/Application Support/dev.learningharness.app/credentials.json",
    debugCaptureDirectory:
      "/synthetic/home/Library/Application Support/dev.learningharness.app/debug",
    foldersFile:
      "/synthetic/home/Library/Application Support/dev.learningharness.app/allowed-folders.json",
    modelsFile:
      "/synthetic/home/Library/Application Support/dev.learningharness.app/models.json",
    pdfModelDirectory:
      "/synthetic/home/Library/Application Support/dev.learningharness.app/pdf-models",
    pdfStoreDirectory:
      "/synthetic/home/Library/Application Support/dev.learningharness.app/pdf-store",
  });
});

test("default app paths are deterministic and do not resolve a relative home against cwd", () => {
  const first = defaultAppPaths("synthetic-home");
  assert.deepEqual(defaultAppPaths("synthetic-home"), first);
  assert.equal(
    first.credentialsFile,
    "synthetic-home/Library/Application Support/dev.learningharness.app/credentials.json"
  );
  assert.equal(
    defaultAppPaths("/other-home").pdfStoreDirectory,
    "/other-home/Library/Application Support/dev.learningharness.app/pdf-store"
  );
});
