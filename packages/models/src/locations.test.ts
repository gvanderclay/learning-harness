import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { CredentialFileStore } from "./credentials.ts";
import { debugCaptureDirectory } from "./debug-capture.ts";

test("credential defaults retain explicit path > environment > home precedence and relative resolution", (t) => {
  const previous = process.env.LH_CREDENTIALS_FILE;
  t.mock.method(os, "homedir", () => "/synthetic/home");
  syncBuiltinESMExports();
  t.after(() => {
    if (previous === undefined) {
      delete process.env.LH_CREDENTIALS_FILE;
    } else {
      process.env.LH_CREDENTIALS_FILE = previous;
    }
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  delete process.env.LH_CREDENTIALS_FILE;
  assert.equal(
    new CredentialFileStore().path,
    "/synthetic/home/Library/Application Support/dev.learningharness.app/credentials.json"
  );
  process.env.LH_CREDENTIALS_FILE = "relative/env.json";
  assert.equal(new CredentialFileStore().path, resolve("relative/env.json"));
  assert.equal(
    new CredentialFileStore("relative/explicit.json").path,
    resolve("relative/explicit.json")
  );
  assert.equal(
    new CredentialFileStore("/synthetic/explicit.json").path,
    "/synthetic/explicit.json"
  );
  process.env.LH_CREDENTIALS_FILE = "";
  assert.equal(new CredentialFileStore().path, resolve(""));
  assert.equal(new CredentialFileStore("").path, resolve(""));
});

test("the existing capture-directory export uses the current home without enabling capture", (t) => {
  t.mock.method(os, "homedir", () => "/synthetic/capture-home");
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  assert.equal(
    debugCaptureDirectory(),
    "/synthetic/capture-home/Library/Application Support/dev.learningharness.app/debug"
  );
});
