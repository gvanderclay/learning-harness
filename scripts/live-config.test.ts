import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { liveOptions } from "./live-config.ts";

const learningUsage = /--learning DIR/u;

test("live options preserve all private defaults, opt-in capture and injected environment overrides", (t) => {
  t.mock.method(os, "homedir", () => "/synthetic/home");
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const defaults = liveOptions([], "/synthetic/repo", {
    HOME: "/not-the-home",
    LH_DEBUG_CAPTURE: "1",
  });
  assert.equal(
    defaults.credentialsFile,
    "/synthetic/home/Library/Application Support/dev.learningharness.app/credentials.json"
  );
  assert.equal(
    defaults.foldersFile,
    "/synthetic/home/Library/Application Support/dev.learningharness.app/allowed-folders.json"
  );
  assert.equal(
    defaults.pdfModelDirectory,
    "/synthetic/home/Library/Application Support/dev.learningharness.app/pdf-models"
  );
  assert.equal(
    defaults.pdfStoreDirectory,
    "/synthetic/home/Library/Application Support/dev.learningharness.app/pdf-store"
  );
  assert.equal(
    defaults.modelsFile,
    "/synthetic/home/Library/Application Support/dev.learningharness.app/models.json"
  );
  assert.equal(
    liveOptions([], "/synthetic/repo", {
      LH_MODELS_FILE: "relative/models.json",
    }).modelsFile,
    resolve("relative/models.json")
  );
  assert.equal(defaults.learningDirectory, "/synthetic/home/.learningharness");
  assert.equal(defaults.debugCaptureDirectory, undefined);
  assert.equal(
    liveOptions(["--debug-capture"], "/synthetic/repo", {})
      .debugCaptureDirectory,
    "/synthetic/home/Library/Application Support/dev.learningharness.app/debug"
  );

  const learning = liveOptions([], "/synthetic/repo", {
    LH_LEARNING_DIR: "relative/learning",
  });
  assert.equal(learning.learningDirectory, resolve("relative/learning"));
  assert.equal(
    liveOptions([], "/synthetic/repo", { LH_LEARNING_DIR: "" })
      .learningDirectory,
    "/synthetic/home/.learningharness"
  );
  assert.equal(
    liveOptions(["--learning", "relative/learning"], "/synthetic/repo", {
      LH_LEARNING_DIR: "/synthetic/ignored",
    }).learningDirectory,
    resolve("relative/learning")
  );
  assert.equal(
    liveOptions(["--learning", "/synthetic/learning"], "/synthetic/repo", {})
      .learningDirectory,
    "/synthetic/learning"
  );
  assert.throws(
    () => liveOptions(["--learning"], "/synthetic/repo", {}),
    learningUsage
  );

  const relative = liveOptions([], "/synthetic/repo", {
    LH_ALLOWED_FOLDERS_FILE: "relative/folders.json",
    LH_CREDENTIALS_FILE: "relative/credentials.json",
  });
  assert.equal(relative.credentialsFile, resolve("relative/credentials.json"));
  assert.equal(relative.foldersFile, resolve("relative/folders.json"));
  const absolute = liveOptions([], "/synthetic/repo", {
    LH_ALLOWED_FOLDERS_FILE: "/synthetic/folders.json",
    LH_CREDENTIALS_FILE: "/synthetic/credentials.json",
  });
  assert.equal(absolute.credentialsFile, "/synthetic/credentials.json");
  assert.equal(absolute.foldersFile, "/synthetic/folders.json");
  const empty = liveOptions([], "/synthetic/repo", {
    LH_ALLOWED_FOLDERS_FILE: "",
    LH_CREDENTIALS_FILE: "",
  });
  assert.equal(empty.credentialsFile, resolve(""));
  assert.equal(empty.foldersFile, resolve(""));
});
