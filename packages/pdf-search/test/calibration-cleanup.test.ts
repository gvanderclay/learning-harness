import assert from "node:assert/strict";
import fs, {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { cleanupCalibration } from "../scripts/calibration-cleanup.ts";

async function fixture(t: TestContext) {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const root = await mkdtemp(resolve(".scratch/tmp/calibration-cleanup-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const file = join(root, "synthetic-private-data.json");
  await writeFile(file, "synthetic only", { mode: 0o600 });
  return { file, root };
}
test("calibration removes actual private files even when disposal rejects, retaining the disposal error", async (t) => {
  const { root, file } = await fixture(t);
  const failure = new Error("synthetic disposal failure");
  await assert.rejects(
    cleanupCalibration(root, async () => {
      assert.equal(await readFile(file, "utf8"), "synthetic only");
      throw failure;
    }),
    (error) => error === failure
  );
  await assert.rejects(stat(root), { code: "ENOENT" });
});
test("calibration disposes before removing a successful run's private directory", async (t) => {
  const { root, file } = await fixture(t);
  let disposed = false;
  await cleanupCalibration(root, async () => {
    assert.equal(await readFile(file, "utf8"), "synthetic only");
    disposed = true;
  });
  assert.equal(disposed, true);
  await assert.rejects(stat(root), { code: "ENOENT" });
});
test("calibration reports both disposal and removal failures, and actually attempts removal", async (t) => {
  const { root } = await fixture(t);
  const disposalFailure = new Error("synthetic disposal failure");
  const removalFailure = new Error("synthetic removal failure");
  const originalRemove = fs.rm;
  let attempted = false;
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  t.mock.method(
    fs,
    "rm",
    async (...args: Parameters<typeof originalRemove>) => {
      if (args[0] === root) {
        attempted = true;
        throw removalFailure;
      }
      await originalRemove(...args);
    }
  );
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      cleanupCalibration(root, () => Promise.reject(disposalFailure)),
      (error) => {
        assert.ok(error instanceof AggregateError);
        assert.deepEqual(error.errors, [disposalFailure, removalFailure]);
        assert.equal(error.cause, disposalFailure);
        return true;
      }
    );
    assert.equal(attempted, true);
  } finally {
    // Restore before the fixture's after-hook removes the synthetic directory.
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
