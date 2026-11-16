import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { faux } from "@learning-harness/models";
import { advanceBuild, loadBuild } from "../src/index.ts";
import { call, finish, fixture, planFor, webFixture } from "./support.ts";

const execute = promisify(execFile);
const script = fileURLToPath(
  new URL("../../../scripts/build-course.ts", import.meta.url)
);
test("the real command reads status and refuses an unanswered resumed stop without credentials or inference", async (t) => {
  const f = await fixture(t);
  const runtime = faux([
    call("web_search", { query: "stages" }),
    call("web_fetch", { url: "https://example.org/stages" }),
    finish(planFor(f.build)),
  ]);
  await advanceBuild({
    ...f,
    planning: () => Promise.resolve(runtime.runtime),
    web: () => webFixture(),
  });
  const options = {
    env: {
      ...process.env,
      LH_CREDENTIALS_FILE: join(f.directory, "missing-credentials.json"),
      LH_LEARNING_DIR: f.root,
      LH_MODELS_FILE: join(f.directory, "missing-models.json"),
    },
  };
  const status = await execute(
    process.execPath,
    [script, "status", f.build.course],
    options
  );
  assert.match(status.stdout, /stopped; 2 units; 3 model calls/u);
  await assert.rejects(
    execute(process.execPath, [script, f.build.goal, f.source], options),
    (error: Error & { code?: number; stdout?: string }) => {
      assert.equal(error.code, 1);
      assert.match(error.stdout ?? "", /Unanswered sections/u);
      return true;
    }
  );
  assert.equal((await loadBuild(f.root, f.build.course)).calls.length, 3);
});
