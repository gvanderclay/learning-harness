import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  CredentialFileStore,
  faux,
  ModelSettings,
} from "@learning-harness/models";
import { advanceBuild, loadBuild } from "../src/index.ts";
import { courseModels, DEFAULT_MODELS } from "../src/models.ts";
import { BuildSchema } from "../src/schema.ts";
import { writeJson } from "../src/storage.ts";
import { call, finish, fixture, planFor, webFixture } from "./support.ts";

const execute = promisify(execFile);
const script = fileURLToPath(
  new URL("../../../scripts/build-course.ts", import.meta.url)
);
test("the real command reads status and refuses an unanswered resumed stop without credentials or inference", async (t) => {
  const f = await fixture(t);
  f.build.models = (
    await courseModels(
      DEFAULT_MODELS,
      new ModelSettings(
        join(f.directory, "catalogue.json"),
        new CredentialFileStore(join(f.directory, "empty-credentials.json"))
      )
    )
  ).models;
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
  const justfile = fileURLToPath(new URL("../../../justfile", import.meta.url));
  const invocation = {
    ...options,
    cwd: f.directory,
    env: { ...options.env, LH_LEARNING_DIR: relative(f.directory, f.root) },
  };
  const fromElsewhere = await execute(
    "just",
    ["--justfile", justfile, "build-course", "status", f.build.course],
    invocation
  );
  assert.match(fromElsewhere.stdout, /stopped; 2 units/u);
  await assert.rejects(
    execute(
      "just",
      [
        "--justfile",
        justfile,
        "build-course",
        f.build.goal,
        relative(f.directory, f.source),
      ],
      invocation
    ),
    (error: Error & { stdout?: string }) => {
      assert.match(error.stdout ?? "", /Unanswered sections/u);
      return true;
    }
  );
  f.build.models.planning.selection = {
    id: "not-installed",
    provider: "openai",
    thinking: "high",
  };
  await writeJson(
    join(f.root, "courses", f.build.course, "build.json"),
    BuildSchema,
    f.build
  );
  await assert.rejects(
    execute(process.execPath, [script, f.build.goal, f.source], options),
    (error: Error & { stderr?: string }) => {
      assert.match(error.stderr ?? "", /openai\/not-installed:high/u);
      assert.match(error.stderr ?? "", /--planning/u);
      return true;
    }
  );
});
