import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import {
  CredentialFileStore,
  faux,
  ModelSettings,
} from "@learning-harness/models";
import { TOOL_TEXT_CHARS } from "../src/archive-reading.ts";
import { estimateCost } from "../src/cost.ts";
import { advanceBuild, loadBuild, withBuildLock } from "../src/index.ts";
import { CHAPTER_MATERIAL_TOKENS } from "../src/limits.ts";
import { courseModels, DEFAULT_MODELS } from "../src/models.ts";
import { OUTLINE_ITERATIONS } from "../src/outline.ts";
import { planProblems } from "../src/plan.ts";
import { WEB_HEADINGS_SHOWN } from "../src/references.ts";
import { stopAnswers, stopSections } from "../src/stop.ts";
import { localKey } from "../src/tools.ts";
import {
  call,
  finish,
  fixture,
  NO_WEB,
  planFor,
  webFixture,
} from "./support.ts";

const search = () => call("web_search", { query: "published stages" });
const fetch = () => call("web_fetch", { url: "https://example.org/stages" });
test("faux outline reads numbered archive lines, fetches and saves a page before returning bounded parts, repairs a plan", async (t) => {
  const f = await fixture(t);
  const plan = planFor(f.build);
  const bad = structuredClone(plan);
  bad.chapters[0]?.units.push("does-not-exist");
  bad.level.sentences[0]!.references[0]!.path = "https://example.org/unopened";
  const page = `# Stage\n${"Legitimate fixture. ".repeat(1500)}`;
  let fetches = 0;
  const web = webFixture(page);
  const base = web.fetch;
  web.fetch = async (url) => {
    fetches += 1;
    return await base(url);
  };
  const runtime = faux([
    call("archive_read", {
      end: 2,
      path: "topic.md",
      source: f.build.sources[0]!.id,
      start: 1,
    }),
    (context) => {
      assert.match(JSON.stringify(context.messages), /1\|# Topic/u);
      return search();
    },
    fetch(),
    async (context) => {
      const saved = (await readdir(join(f.root, "archive/web"))).filter(
        (path) => path.endsWith(".md")
      );
      assert.equal(saved.length, 1);
      assert.equal(
        await readFile(join(f.root, "archive/web", saved[0]!), "utf8"),
        page
      );
      const last = context.messages.at(-1);
      assert.ok(last && last.role === "toolResult");
      assert.ok(JSON.stringify(last.content).length < TOOL_TEXT_CHARS + 1000);
      return call("web_fetch", {
        offset: TOOL_TEXT_CHARS,
        url: "https://example.org/stages",
      });
    },
    finish(bad),
    (context) => {
      const rejection = JSON.stringify(context.messages.at(-1));
      assert.match(rejection, /Unknown unit does-not-exist/u);
      assert.match(
        rejection,
        /Web reference not opened and saved in this build/u
      );
      assert.match(rejection, /https:\/\/example.org\/unopened/u);
      return finish(plan);
    },
  ]);
  const result = await advanceBuild({
    ...f,
    planning: () => Promise.resolve(runtime.runtime),
    web: () => web,
  });
  assert.equal(result.code, 0);
  assert.equal(fetches, 1);
  assert.equal(runtime.remainingResponses(), 0);
  assert.equal(f.build.calls.length, 6);
  assert.equal(f.build.opened.length, 1);
  const saved = await loadBuild(f.root, f.build.course);
  assert.equal(saved.stage, "stopped");
  assert.equal(saved.calls.length, 6);
  assert.equal(saved.calls[0]?.model.provider, "faux");
  assert.ok(
    saved.calls.every((entry) => Number.isFinite(entry.usage.cost.total))
  );
  const stop = await readFile(
    join(f.root, "courses", f.build.course, "stop.md"),
    "utf8"
  );
  assert.match(stop, /https:\/\/example.org\/stages/u);
  assert.match(stop, /estimate by arithmetic/u);
  assert.equal(
    [...stopAnswers(stop, stopSections(f.build)).values()].every(
      (answer) => answer === ""
    ),
    true
  );
});

test("a web heading must be copied from the saved page when the plan is finished", async (t) => {
  const f = await fixture(t);
  const page = [
    "# Stage",
    "Published description.",
    "## Objectives",
    "Do the work.",
    "## Assessment",
    "Show the work.",
  ].join("\n");
  const plan = planFor(f.build);
  const madeUp = structuredClone(plan);
  const ref = madeUp.level.sentences[0]!.references[0]!;
  assert.ok("heading" in ref);
  ref.heading = "Stage — Objectives";
  const runtime = faux([
    search(),
    fetch(),
    finish(madeUp),
    (context) => {
      const rejection = JSON.stringify(context.messages.at(-1));
      assert.match(rejection, /Heading does not resolve/u);
      assert.match(rejection, /Stage — Objectives/u);
      assert.match(rejection, /Headings on that saved page:/u);
      assert.match(rejection, /\\"Assessment\\"/u);
      return finish(plan);
    },
  ]);
  const result = await advanceBuild({
    ...f,
    planning: () => Promise.resolve(runtime.runtime),
    web: () => webFixture(page),
  });
  assert.equal(result.code, 0);
  assert.equal(runtime.remainingResponses(), 0);
});

test("a heading rejection lists a bounded number of the saved page's headings and counts the rest", async (t) => {
  const f = await fixture(t);
  const page = [
    "# Stage",
    ...Array.from({ length: 24 }, (_, i) => `## Part ${i + 1}`),
    "Published description.",
  ].join("\n");
  const plan = planFor(f.build);
  const madeUp = structuredClone(plan);
  const ref = madeUp.level.sentences[0]!.references[0]!;
  assert.ok("heading" in ref);
  ref.heading = "Not a heading";
  const omitted = 25 - WEB_HEADINGS_SHOWN;
  const runtime = faux([
    search(),
    fetch(),
    finish(madeUp),
    (context) => {
      const rejection = JSON.stringify(context.messages.at(-1));
      assert.match(
        rejection,
        new RegExp(`\\\\"Part ${WEB_HEADINGS_SHOWN - 1}\\\\"`, "u")
      );
      assert.ok(!rejection.includes(`Part ${WEB_HEADINGS_SHOWN}`));
      assert.match(
        rejection,
        new RegExp(`and ${omitted} more not listed`, "u")
      );
      return finish(plan);
    },
  ]);
  const result = await advanceBuild({
    ...f,
    planning: () => Promise.resolve(runtime.runtime),
    web: () => webFixture(page),
  });
  assert.equal(result.code, 0);
  assert.equal(runtime.remainingResponses(), 0);
});

test("a heading on a page saved in an earlier approval round still resolves", async (t) => {
  const f = await fixture(t);
  const page = "# Stage\nPublished description.\n## Objectives\nDo the work.";
  const plan = planFor(f.build);
  const madeUp = structuredClone(plan);
  const ref = madeUp.level.sentences[0]!.references[0]!;
  assert.ok("heading" in ref);
  ref.heading = "Stage — Objectives";
  const first = faux([
    search(),
    fetch(),
    finish(madeUp),
    finish(madeUp),
    finish(madeUp),
  ]);
  await assert.rejects(
    advanceBuild({
      ...f,
      planning: () => Promise.resolve(first.runtime),
      web: () => webFixture(page),
    }),
    /after two repairs/u
  );
  // No search or fetch this round: the page and its headings come from the archive.
  const retry = faux([finish(plan)]);
  const result = await advanceBuild({
    ...f,
    build: await loadBuild(f.root, f.build.course),
    planning: () => Promise.resolve(retry.runtime),
    web: () => NO_WEB,
  });
  assert.equal(result.code, 0, result.message);
  assert.equal(retry.remainingResponses(), 0);
});

test("stop refuses unanswered without resolving a runtime or web, then approves and reopens without calls", async (t) => {
  const f = await fixture(t);
  const runtime = faux([search(), fetch(), finish(planFor(f.build))]);
  await advanceBuild({
    ...f,
    planning: () => Promise.resolve(runtime.runtime),
    web: () => webFixture(),
  });
  const fail = () => {
    throw new Error("No model or web should be resolved.");
  };
  const unanswered = await advanceBuild({ ...f, planning: fail, web: fail });
  assert.equal(unanswered.code, 1);
  assert.match(unanswered.message, /Unanswered sections: Level description/u);
  const path = join(f.root, "courses", f.build.course, "stop.md");
  await writeFile(
    path,
    (await readFile(path, "utf8")).replace(/^Answer: $/gmu, "Answer: ok")
  );
  const approved = await advanceBuild({ ...f, planning: fail, web: fail });
  assert.equal(approved.code, 0);
  assert.match(approved.message, /Use --chapter <n> to build one chapter/u);
  const saved = await loadBuild(f.root, f.build.course);
  assert.deepEqual(saved.approvedPlan, f.build.plan);
  assert.equal(
    (await advanceBuild({ ...f, build: saved, planning: fail, web: fail }))
      .code,
    0
  );
});

test("corrections cause one revision pass, preserve earlier answered stop and clear only changed proposals", async (t) => {
  const f = await fixture(t);
  const plan = planFor(f.build);
  plan.level.sentences.push({ references: [], text: "An unsupported claim." });
  const first = faux([search(), fetch(), finish(plan)]);
  await advanceBuild({
    ...f,
    planning: () => Promise.resolve(first.runtime),
    web: () => webFixture(),
  });
  const path = join(f.root, "courses", f.build.course, "stop.md");
  const initial = await readFile(path, "utf8");
  assert.match(initial, /The builder's own judgement/u);
  assert.match(initial, /Own judgement — separate approval/u);
  const answered = initial
    .replace(/^Answer: $/gmu, "Answer: ok")
    .replace(
      "<!-- answer:reaches -->\nAnswer: ok",
      "<!-- answer:reaches -->\nAnswer: Say it stops at Core."
    );
  await writeFile(path, answered);
  const revised = structuredClone(plan);
  revised.reaches.explanation = "It stops at Core, not beyond.";
  revised.revisionChanges = [
    {
      section: "reaches",
      summary: "Clarified that the material stops at Core.",
    },
  ];
  const revision = faux([
    (context) => {
      assert.match(JSON.stringify(context.messages), /Say it stops at Core/u);
      return search();
    },
    fetch(),
    finish(revised),
  ]);
  const result = await advanceBuild({
    ...f,
    planning: () => Promise.resolve(revision.runtime),
    web: () => webFixture(),
  });
  assert.equal(result.code, 0);
  assert.equal(f.build.round, 2);
  assert.equal(revision.remainingResponses(), 0);
  assert.equal(
    await readFile(
      join(f.root, "courses", f.build.course, "stop-1.md"),
      "utf8"
    ),
    answered
  );
  const text = await readFile(path, "utf8");
  assert.match(text, /How far the material reaches \[changed\]/u);
  const answers = stopAnswers(text, stopSections(f.build));
  assert.equal(answers.get("reaches"), "");
  assert.equal(answers.get("backbone"), "ok");
  assert.equal(answers.get("judgement-1"), "ok");
});

test("validation rejects unopened references, duplicate/missing units, unknown kinds, size overflow and nonexistent milestones", async (t) => {
  const f = await fixture(t);
  const plan = planFor(f.build);
  assert.match(
    planProblems(plan, f.build, new Set(), new Map()).join("\n"),
    /not opened/u
  );
  const source = f.build.sources[0]!;
  plan.level.sentences[0]!.references = [
    {
      kind: "named-book-or-course",
      lines: { end: 2, start: 1 },
      path: "README.md",
      source: source.id,
    },
  ];
  f.build.reads.push({
    end: 2,
    kind: "text",
    path: "README.md",
    source: source.id,
    start: 1,
  });
  assert.deepEqual(
    planProblems(
      plan,
      f.build,
      new Set([localKey(source.id, "README.md")]),
      new Map()
    ),
    []
  );
  plan.chapters[0]!.units.push(plan.chapters[0]!.units[0]!);
  plan.reaches.milestone = "unknown";
  f.build.units[0]!.size.tokens = CHAPTER_MATERIAL_TOKENS + 1;
  const problems = planProblems(
    plan,
    f.build,
    new Set([localKey(source.id, "README.md")]),
    new Map()
  );
  assert.match(problems.join("\n"), /more than once/u);
  assert.match(problems.join("\n"), /100000/u);
  assert.match(problems.join("\n"), /proposed milestone/u);
});

test("an invalid plan receives at most two repairs; usage survives failure", async (t) => {
  const f = await fixture(t);
  const bad = planFor(f.build);
  bad.chapters[0]!.units = [];
  const runtime = faux([
    search(),
    fetch(),
    finish(bad),
    finish(bad),
    finish(bad),
  ]);
  await assert.rejects(
    advanceBuild({
      ...f,
      planning: () => Promise.resolve(runtime.runtime),
      web: () => webFixture(),
    }),
    /after two repairs/u
  );
  const saved = await loadBuild(f.root, f.build.course);
  assert.equal(saved.calls.length, 5);
  assert.equal(saved.stage, "outlining");
});

test("the run cap stops prose-only loops and every response's usage is saved", async (t) => {
  const f = await fixture(t);
  const runtime = faux(
    Array.from({ length: OUTLINE_ITERATIONS }, () =>
      fauxAssistantMessage("Not finished.")
    )
  );
  await assert.rejects(
    advanceBuild({
      ...f,
      planning: () => Promise.resolve(runtime.runtime),
      web: () => NO_WEB,
    }),
    /iteration cap/u
  );
  assert.equal(
    (await loadBuild(f.root, f.build.course)).calls.length,
    OUTLINE_ITERATIONS
  );
});

test("cost is exact arithmetic at catalogue prices with stated assumptions and distinct checker admission", async (t) => {
  const f = await fixture(t);
  const plan = planFor(f.build);
  const estimate = estimateCost(f.build, plan);
  const tokens = f.build.units.reduce((sum, unit) => sum + unit.size.tokens, 0);
  assert.equal(estimate.tokens, tokens);
  assert.equal(
    estimate.rows[0]?.dollars,
    (Math.ceil((tokens * (176_279 + 93_240 + 229_064)) / 38_513) * 2 +
      Math.ceil((tokens * (12_292 + 19_182 + 20_381)) / 38_513) * 8) /
      1_000_000
  );
  assert.equal(
    estimate.dollars,
    estimate.rows.reduce((sum, row) => sum + row.dollars, 0)
  );
  const settings = new ModelSettings(
    join(f.directory, "models.json"),
    new CredentialFileStore(join(f.directory, "credentials.json"))
  );
  await assert.rejects(
    courseModels(
      { ...DEFAULT_MODELS, checker: DEFAULT_MODELS.chapters },
      settings
    ),
    /different model/u
  );
  await assert.rejects(
    courseModels(
      { ...DEFAULT_MODELS, planning: "openai/not-installed:high" },
      settings
    ),
    /Unknown model/u
  );
});

test("locks exclude concurrent writes and malformed stop text cannot silently approve changed proposals", async (t) => {
  const f = await fixture(t);
  await withBuildLock(f.root, async () => {
    await assert.rejects(
      withBuildLock(f.root, () => Promise.resolve()),
      /Another course build/u
    );
  });
  const runtime = faux([search(), fetch(), finish(planFor(f.build))]);
  await advanceBuild({
    ...f,
    planning: () => Promise.resolve(runtime.runtime),
    web: () => webFixture(),
  });
  const path = join(f.root, "courses", f.build.course, "stop.md");
  await writeFile(
    path,
    (await readFile(path, "utf8"))
      .replace("Perform the published stage.", "Changed proposal.")
      .replace(/^Answer: $/gmu, "Answer: ok")
  );
  await assert.rejects(
    advanceBuild({
      ...f,
      planning: () => Promise.resolve(runtime.runtime),
      web: () => NO_WEB,
    }),
    /Only edit Answer/u
  );
});
