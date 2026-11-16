import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { faux } from "@learning-harness/models";
import { advanceBuild, buildChapter, loadBuild } from "../src/index.ts";
import { stopAnswers, stopSections } from "../src/stop.ts";
import { call, finish, fixture, planFor, webFixture } from "./support.ts";

async function stopped(t: Parameters<typeof fixture>[0]) {
  const f = await fixture(t);
  const runtime = faux([
    call("web_search", { query: "published stages" }),
    call("web_fetch", { url: "https://example.org/stages" }),
    finish(planFor(f.build)),
  ]);
  await advanceBuild({
    ...f,
    planning: () => Promise.resolve(runtime.runtime),
    web: () => webFixture(),
  });
  return { ...f, path: join(f.root, "courses", f.build.course, "stop.md") };
}
test("resume restores missing stop from build.json without a model and rejects unsupported source manifest versions", async (t) => {
  const f = await stopped(t);
  await rm(f.path);
  const fail = () => {
    throw new Error("Should not resolve a model or web.");
  };
  const result = await advanceBuild({
    ...f,
    build: await loadBuild(f.root, f.build.course),
    planning: fail,
    web: fail,
  });
  assert.equal(result.code, 1);
  assert.equal(await readFile(f.path, "utf8"), f.build.stopText);
  const source = f.build.sources[0]!;
  await writeFile(
    join(f.root, "archive/sources", `${source.id}.json`),
    JSON.stringify({ ...source, version: 2 })
  );
  await assert.rejects(
    loadBuild(f.root, f.build.course),
    /Unsupported version/u
  );
});
test("changing models reprices the saved plan and requires new cost approval without inference", async (t) => {
  const f = await stopped(t);
  const before = await readFile(f.path, "utf8");
  await writeFile(f.path, before.replace(/^Answer: $/gmu, "Answer: ok"));
  const choices = structuredClone(f.build.models);
  choices.chapters.input *= 2;
  const fail = () => {
    throw new Error("Should not resolve a model or web.");
  };
  const result = await advanceBuild({
    ...f,
    models: choices,
    planning: fail,
    web: fail,
  });
  assert.equal(result.code, 1);
  assert.match(result.message, /revised cost estimate/u);
  assert.equal(f.build.round, 2);
  const answers = stopAnswers(
    await readFile(f.path, "utf8"),
    stopSections(f.build)
  );
  assert.equal(answers.get("cost"), "");
  assert.equal(answers.get("backbone"), "ok");
});
test("changed arithmetic reopens cost alone for an answered or approved stop, without inference", async (t) => {
  for (const approved of [false, true]) {
    const f = await stopped(t);
    await writeFile(
      f.path,
      f.build.stopText!.replace(/^Answer: $/gmu, "Answer: ok")
    );
    const fail = () => {
      throw new Error("Unexpected inference");
    };
    if (approved) {
      await advanceBuild({ ...f, planning: fail, web: fail });
    }
    // Represent a saved stop from an earlier arithmetic version, not a model change.
    f.build.estimate!.allowances.push("Earlier arithmetic assumptions.");
    const { renderStop } = await import("../src/stop.ts");
    f.build.stopText = renderStop(f.build).replace(
      /^Answer: $/gmu,
      "Answer: ok"
    );
    await writeFile(f.path, f.build.stopText);
    const before = f.build.calls.length;
    const result = approved
      ? await buildChapter({ ...f, chapter: 1, chapters: fail, checker: fail })
      : await advanceBuild({ ...f, planning: fail, web: fail });
    assert.equal(result.code, 1);
    assert.match(result.message, /Cost arithmetic changed/u);
    assert.equal(f.build.stage, "stopped");
    const answers = stopAnswers(
      await readFile(f.path, "utf8"),
      stopSections(f.build)
    );
    assert.equal(answers.get("cost"), "");
    assert.equal(answers.get("backbone"), "ok");
    assert.equal(f.build.calls.length, before);
    assert.match(
      await readFile(
        join(f.root, "courses", f.build.course, `stop-${f.build.round - 1}.md`),
        "utf8"
      ),
      /Earlier arithmetic assumptions/u
    );
  }
});
test("reference kinds are schema checked, missing in-scope coverage is rejected by the scripted loop", async (t) => {
  const f = await fixture(t);
  const plan = planFor(f.build);
  const invalid: unknown = {
    ...plan,
    level: {
      ...plan.level,
      sentences: [
        {
          references: [
            {
              kind: "forum",
              location: "Post",
              path: "https://example.org/stages",
              source: "",
            },
          ],
          text: "Claim.",
        },
      ],
    },
  };
  const missing = structuredClone(plan);
  missing.chapters[0]!.units = [];
  const runtime = faux([
    call("web_search", { query: "stages" }),
    call("web_fetch", { url: "https://example.org/stages" }),
    call("finish_outline", invalid as Parameters<typeof call>[1]),
    (context) => {
      assert.match(
        JSON.stringify(context.messages.at(-1)),
        /Invalid finish_outline arguments/u
      );
      return finish(missing);
    },
    (context) => {
      assert.match(
        JSON.stringify(context.messages.at(-1)),
        /exactly one chapter/u
      );
      return finish(plan);
    },
  ]);
  await advanceBuild({
    ...f,
    planning: () => Promise.resolve(runtime.runtime),
    web: () => webFixture(),
  });
  assert.equal(runtime.remainingResponses(), 0);
  assert.equal(f.build.stage, "stopped");
});
