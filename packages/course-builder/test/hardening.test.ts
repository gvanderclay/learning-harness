import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { faux } from "@learning-harness/models";
import {
  archiveSources,
  MAX_SOURCE_FILE_BYTES,
  sourceDifferences,
} from "../src/archive.ts";
import { estimateCost } from "../src/cost.ts";
import {
  advanceBuild,
  loadBuild,
  prepareBuild,
  withBuildLock,
} from "../src/index.ts";
import {
  CONTENTS_FILE_CHARS,
  CONTENTS_TOTAL_CHARS,
  INITIAL_PACKET_BYTES,
} from "../src/outline.ts";
import { planProblems } from "../src/plan.ts";
import { referenceProblems } from "../src/references.ts";
import { stopAnswers, stopSections } from "../src/stop.ts";
import { learningRoot } from "../src/storage.ts";
import {
  call,
  finish,
  fixture,
  models,
  planFor,
  webFixture,
} from "./support.ts";

const search = () => call("web_search", { query: "stages" });
const fetch = () => call("web_fetch", { url: "https://example.org/stages" });
const fail = () => {
  throw new Error("Unexpected model or web resolution.");
};

test("hidden files and aliases are skipped; ordinary security titles and Keynote decks are copied", async (t) => {
  const f = await fixture(t);
  for (const name of [
    ".envrc",
    ".npmrc",
    ".pypirc",
    ".git-credentials",
    ".pgpass",
    ".netrc",
    ".htpasswd",
    ".dockercfg",
    "credentials.yaml",
    "token.json",
    "id_ed25519",
    "private.key",
  ]) {
    await fs.writeFile(join(f.source, name), "private");
  }
  for (const name of [
    "auth.md",
    "secrets-management.md",
    "credential-rotation.md",
    "slides.key",
  ]) {
    await fs.writeFile(join(f.source, name), "course");
  }
  await fs.mkdir(join(f.source, "credentials"));
  await fs.writeFile(join(f.source, "credentials", "topic.md"), "private");
  await fs.symlink(join(f.source, ".npmrc"), join(f.source, "dot-alias.md"));
  await fs.symlink(
    join(f.source, "credentials", "topic.md"),
    join(f.source, "credential-alias.md")
  );
  const { sources } = await archiveSources(f.root, [f.source], {
    home: f.directory,
  });
  const copied = sources[0]!.files.map((file) => file.path);
  assert.deepEqual(copied, [
    "README.md",
    "auth.md",
    "credential-rotation.md",
    "secrets-management.md",
    "slides.key",
    "topic.md",
  ]);
  assert.equal(sources[0]!.skipped.length, 15);
});

test("all roots are checked before any copy, overlap and skipped root names refuse", async (t) => {
  const f = await fixture(t);
  const safe = join(f.directory, "safe");
  await fs.mkdir(safe);
  await fs.writeFile(join(safe, "new.md"), "not yet copied");
  const before = await fs.readdir(join(f.root, "archive/files"));
  await assert.rejects(
    archiveSources(f.root, [safe, f.directory]),
    /overlaps the learning folder/u
  );
  assert.deepEqual(await fs.readdir(join(f.root, "archive/files")), before);
  await assert.rejects(
    archiveSources(f.root, [join(f.root, "archive")]),
    /overlaps/u
  );
  for (const name of [".course", "Library", "credentials.json"]) {
    const path = join(f.directory, name);
    await fs.mkdir(path);
    await assert.rejects(archiveSources(f.root, [path]), /Source refused/u);
  }
  await fs.symlink(safe, join(f.directory, ".hidden-alias"));
  await assert.rejects(
    prepareBuild({
      goal: "new",
      models,
      originals: [join(f.directory, ".hidden-alias")],
      root: f.root,
    }),
    /own name/u
  );
});

test("unmarked nonempty learning folder is unchanged; empty folder is adopted and marked", async (t) => {
  const f = await fixture(t);
  const root = join(f.directory, "owner-folder");
  await fs.mkdir(root, { mode: 0o755 });
  await fs.writeFile(join(root, "owner.txt"), "Keep exactly.");
  await assert.rejects(
    withBuildLock(root, () => Promise.resolve()),
    /non-empty.*lacks/u
  );
  assert.equal((await fs.stat(root)).mode & 0o777, 0o755);
  assert.deepEqual(await fs.readdir(root), ["owner.txt"]);
  assert.equal(
    await fs.readFile(join(root, "owner.txt"), "utf8"),
    "Keep exactly."
  );
  await fs.rm(join(root, "owner.txt"));
  await learningRoot(root);
  assert.equal((await fs.stat(root)).mode & 0o777, 0o700);
  assert.deepEqual(await fs.readdir(root), [".course-builder-root"]);
});

test("oversize, unreadable and vanishing source entries are skipped without losing readable siblings", async (t) => {
  const f = await fixture(t);
  const oversized = await fs.open(join(f.source, "huge.bin"), "w");
  await oversized.truncate(MAX_SOURCE_FILE_BYTES + 1);
  await oversized.close();
  await fs.writeFile(join(f.source, "unreadable.md"), "private");
  await fs.chmod(join(f.source, "unreadable.md"), 0);
  await fs.writeFile(join(f.source, "vanished.md"), "gone");
  const { lstat } = fs;
  t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
    if (String(args[0]).endsWith("/vanished.md")) {
      await fs.rm(args[0] as string, { force: true });
    }
    return lstat(...args);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const { sources } = await archiveSources(f.root, [f.source], {
    home: f.directory,
  });
  assert.ok(sources[0]!.files.some((file) => file.path === "topic.md"));
  for (const path of ["huge.bin", "unreadable.md", "vanished.md"]) {
    assert.ok(
      sources[0]!.skipped.some((s) => s.path === path),
      path
    );
  }
  assert.deepEqual(
    (await fs.readdir(join(f.root, "archive/files"))).filter((p) =>
      p.endsWith(".tmp")
    ),
    []
  );
});

test("cost counts chapter assignments, not in-scope units left out", async (t) => {
  const f = await fixture(t);
  const plan = planFor(f.build);
  const left = plan.chapters[0]!.units.pop()!;
  plan.leftOut.push({ reason: "Not useful.", unit: left });
  const expected = f.build.units
    .filter((u) => u.id !== left)
    .reduce((n, u) => n + u.size.tokens, 0);
  assert.equal(estimateCost(f.build, plan).tokens, expected);
});

test("structured references require existing delivered local spans, including adjacent reads across rounds", async (t) => {
  const f = await fixture(t);
  const source = f.build.sources[0]!;
  const ref = {
    kind: "named-book-or-course" as const,
    lines: { end: 2, start: 1 },
    path: "topic.md",
    source: source.id,
  };
  assert.match(
    referenceProblems(ref, f.build, new Set(), new Map()).join(),
    /not opened/u
  );
  f.build.reads.push({
    end: 1,
    kind: "text",
    path: "topic.md",
    source: source.id,
    start: 1,
  });
  assert.match(
    referenceProblems(ref, f.build, new Set(), new Map()).join(),
    /not opened/u
  );
  f.build.reads.push({
    end: 2,
    kind: "text",
    path: "topic.md",
    source: source.id,
    start: 2,
  });
  assert.deepEqual(referenceProblems(ref, f.build, new Set(), new Map()), []);
  assert.match(
    referenceProblems(
      { ...ref, lines: { end: 100, start: 1 } },
      f.build,
      new Set(),
      new Map()
    ).join(),
    /nonexistent/u
  );
  assert.match(
    referenceProblems(
      {
        kind: "named-book-or-course",
        pages: { end: 2, start: 1 },
        path: "topic.md",
        source: source.id,
      },
      f.build,
      new Set(),
      new Map()
    ).join(),
    /invalid/u
  );
});

test("a PDF chapter cannot mix books or text and must retain ascending pages", async (t) => {
  const f = await fixture(t);
  const plan = planFor(f.build);
  const a = f.build.units[0]!,
    b = f.build.units[1]!;
  a.kind = "pdf";
  a.start = 1;
  a.end = 2;
  b.kind = "pdf";
  b.start = 3;
  b.end = 4;
  assert.match(
    planProblems(plan, f.build, new Set(), new Map()).join(),
    /mixes a PDF/u
  );
  b.path = a.path;
  plan.chapters[0]!.units.reverse();
  assert.match(
    planProblems(plan, f.build, new Set(), new Map()).join(),
    /ascending page order/u
  );
  plan.chapters[0]!.units.reverse();
  assert.ok(
    !planProblems(plan, f.build, new Set(), new Map()).some(
      (p) => p.includes("PDF") || p.includes("ascending")
    )
  );
  b.kind = "text";
  assert.match(
    planProblems(plan, f.build, new Set(), new Map()).join(),
    /mixes a PDF/u
  );
});

test("corrections without a body change clear every corrected answer, keep approved level and earlier references, and explain why", async (t) => {
  const f = await fixture(t);
  const plan = planFor(f.build);
  const first = faux([search(), fetch(), finish(plan)]);
  await advanceBuild({
    ...f,
    planning: () => Promise.resolve(first.runtime),
    web: () => webFixture(),
  });
  const path = join(f.root, "courses", f.build.course, "stop.md");
  await fs.writeFile(
    path,
    f.build
      .stopText!.replace(/^Answer: $/gmu, "Answer: ok")
      .replace(
        "<!-- answer:scope -->\nAnswer: ok",
        "<!-- answer:scope -->\nAnswer: Keep scope."
      )
      .replace(
        "<!-- answer:reaches -->\nAnswer: ok",
        "<!-- answer:reaches -->\nAnswer: Keep reach."
      )
  );
  const revised = structuredClone(plan);
  revised.revisionChanges = [
    {
      section: "scope",
      summary: "No change: the requested scope is already included.",
    },
    { section: "reaches", summary: "No change: Core is already the endpoint." },
  ];
  const runtime = faux([
    call("web_search", { query: "a new query" }),
    finish(revised),
  ]);
  await advanceBuild({
    ...f,
    planning: () => Promise.resolve(runtime.runtime),
    web: () => webFixture(),
  });
  const text = await fs.readFile(path, "utf8");
  const answers = stopAnswers(text, stopSections(f.build));
  assert.equal(answers.get("scope"), "");
  assert.equal(answers.get("reaches"), "");
  assert.equal(answers.get("level"), "ok");
  assert.match(text, /Your correction: Keep scope/u);
  assert.match(text, /What changed: No change/u);
  assert.ok(!text.includes("Level description and milestones [changed]"));
  assert.ok(text.indexOf("Search queries:") > text.lastIndexOf("Answer:"));
  assert.equal(text.split("a new query").length, 2);
});

test("failed outline saves its final rejection and can resume with earlier opened evidence", async (t) => {
  const f = await fixture(t);
  const bad = planFor(f.build);
  bad.chapters[0]!.units = [];
  const first = faux([
    search(),
    fetch(),
    finish(bad),
    finish(bad),
    finish(bad),
  ]);
  await assert.rejects(
    advanceBuild({
      ...f,
      planning: () => Promise.resolve(first.runtime),
      web: () => webFixture(),
    }),
    /after two repairs/u
  );
  const directory = join(f.root, "courses", f.build.course);
  const transcripts = (await fs.readdir(directory)).filter((p) =>
    p.startsWith("outline-")
  );
  const transcript = JSON.parse(
    await fs.readFile(join(directory, transcripts[0]!), "utf8")
  );
  assert.match(
    transcript.messages.at(-1).content[0].text,
    /exactly one chapter/u
  );
  assert.match(transcript.failure, /after two repairs/u);
  assert.deepEqual((await loadBuild(f.root, f.build.course)).opened, [
    "https://example.org/stages",
  ]);
  const retry = faux([finish(planFor(f.build))]);
  await advanceBuild({
    ...f,
    build: await loadBuild(f.root, f.build.course),
    planning: () => Promise.resolve(retry.runtime),
    web: () => webFixture(),
  });
  assert.equal(retry.remainingResponses(), 0);
});

test("interrupted publication of revision two restores saved stop without inference", async (t) => {
  const f = await fixture(t);
  const plan = planFor(f.build);
  const first = faux([search(), fetch(), finish(plan)]);
  await advanceBuild({
    ...f,
    planning: () => Promise.resolve(first.runtime),
    web: () => webFixture(),
  });
  const directory = join(f.root, "courses", f.build.course),
    path = join(directory, "stop.md");
  const answered = f.build.stopText!.replace(/^Answer: $/gmu, "Answer: ok");
  await fs.writeFile(path, answered);
  const choices = structuredClone(models);
  choices.chapters.input += 1;
  await advanceBuild({ ...f, models: choices, planning: fail, web: fail });
  await fs.writeFile(path, answered);
  const result = await advanceBuild({
    ...f,
    build: await loadBuild(f.root, f.build.course),
    planning: fail,
    web: fail,
  });
  assert.match(result.message, /Published the saved stop revision/u);
  assert.equal(await fs.readFile(path, "utf8"), f.build.stopText);
  assert.equal(
    await fs.readFile(join(directory, "stop-1.md"), "utf8"),
    answered
  );
});

test("stale locks are recovered once, empty or live locks report another build", async (t) => {
  const f = await fixture(t),
    path = join(f.root, "build.lock");
  await fs.writeFile(path, "2147483647");
  let calls = 0;
  await withBuildLock(f.root, () => {
    calls += 1;
    return Promise.resolve();
  });
  assert.equal(calls, 1);
  await fs.writeFile(path, "");
  await assert.rejects(withBuildLock(f.root, fail), /Another course build/u);
  await fs.writeFile(path, String(process.pid));
  await assert.rejects(withBuildLock(f.root, fail), /Another course build/u);
});

test("corrupt and missing course folders warn and do not block a new build", async (t) => {
  const f = await fixture(t);
  const bad = join(f.root, "courses", "incomplete-1234abcd");
  await fs.mkdir(bad);
  const warnings: string[] = [];
  t.mock.method(console, "warn", (line: string) => warnings.push(line));
  const build = await prepareBuild({
    goal: "Another goal",
    home: f.directory,
    models,
    originals: [f.source],
    root: f.root,
  });
  assert.notEqual(build.course, f.build.course);
  assert.match(
    warnings.join(),
    /Skipping unreadable course folder incomplete/u
  );
  await fs.writeFile(join(bad, "build.json"), "{broken");
  await prepareBuild({
    goal: "Third goal",
    home: f.directory,
    models,
    originals: [f.source],
    root: f.root,
  });
  assert.equal(warnings.length, 2);
});

test("on-disk additions and changes are reported without updating the immutable snapshot", async (t) => {
  const f = await fixture(t);
  assert.deepEqual(await sourceDifferences(f.build.sources, f.root), []);
  await fs.writeFile(join(f.source, "new.md"), "new");
  assert.match(
    (await sourceDifferences(f.build.sources, f.root)).join(),
    /differ.*saved copy/u
  );
  const resumed = await prepareBuild({
    goal: f.build.goal,
    home: f.directory,
    models,
    originals: [f.source],
    root: f.root,
  });
  assert.equal(resumed.units.length, 2);
  await fs.rm(join(f.source, "new.md"));
  await fs.writeFile(join(f.source, "topic.md"), "changed");
  assert.match(
    (await sourceDifferences(f.build.sources, f.root)).join(),
    /uses the saved copy/u
  );
});

test("first contents excerpts are bounded, only included lines admit references, and the remaining text can be read", async (t) => {
  const f = await fixture(t);
  const full = Array.from(
    { length: CONTENTS_TOTAL_CHARS },
    (_, i) => `line ${i}`
  ).join("\n");
  await fs.writeFile(join(f.source, "README.md"), full);
  const build = await prepareBuild({
    goal: "Large contents",
    home: f.directory,
    models,
    originals: [f.source],
    root: f.root,
  });
  const plan = planFor(build);
  const readme = build.units.find((u) => u.path === "README.md")!;
  plan.leftOut = [{ reason: "Oversize text file.", unit: readme.id }];
  plan.chapters[0]!.units = plan.chapters[0]!.units.filter(
    (id) => id !== readme.id
  );
  const runtime = faux([
    (context) => {
      const text = JSON.stringify(context.messages);
      assert.ok(text.length < INITIAL_PACKET_BYTES);
      assert.match(text, /Text cut to the initial-request limit/u);
      assert.match(text, /archive_read reaches the rest/u);
      const reads = build.reads.filter((r) => r.path === "README.md");
      assert.equal(reads.length, 1);
      const count = reads[0]!.end;
      assert.ok(
        full.split("\n").slice(0, count).join("\n").length <=
          CONTENTS_FILE_CHARS
      );
      assert.match(
        referenceProblems(
          {
            kind: "named-book-or-course",
            lines: { end: count + 1, start: count + 1 },
            path: "README.md",
            source: build.sources[0]!.id,
          },
          build,
          new Set(),
          new Map()
        ).join(),
        /not opened/u
      );
      return call("archive_read", {
        end: count + 1,
        path: "README.md",
        source: build.sources[0]!.id,
        start: count + 1,
      });
    },
    search(),
    fetch(),
    finish(plan),
  ]);
  await advanceBuild({
    ...f,
    build,
    planning: () => Promise.resolve(runtime.runtime),
    web: () => webFixture(),
  });
  assert.equal(build.reads.filter((r) => r.path === "README.md").length, 2);
});

test("abort saves usage and transcript, then resumes from the copied build", async (t) => {
  const f = await fixture(t);
  const controller = new AbortController();
  const runtime = faux([search()]);
  const web = webFixture();
  const searchFixture = web.search;
  web.search = (...args) => {
    controller.abort(new Error("fixture abort"));
    return searchFixture(...args);
  };
  await assert.rejects(
    advanceBuild({
      ...f,
      planning: () => Promise.resolve(runtime.runtime),
      signal: controller.signal,
      web: () => web,
    }),
    /abort|interrupt/iu
  );
  const directory = join(f.root, "courses", f.build.course);
  const transcripts = (await fs.readdir(directory)).filter((p) =>
    p.startsWith("outline-")
  );
  assert.equal(transcripts.length, 1);
  const saved = await loadBuild(f.root, f.build.course);
  assert.equal(saved.stage, "outlining");
  assert.ok(saved.calls.length >= 1);
  const retry = faux([search(), fetch(), finish(planFor(saved))]);
  await advanceBuild({
    ...f,
    build: saved,
    planning: () => Promise.resolve(retry.runtime),
    web: () => webFixture(),
  });
  assert.equal(saved.stage, "stopped");
});

test("saved approved plans with explicit changed models reopen cost approval without inference", async (t) => {
  const f = await fixture(t);
  const first = faux([search(), fetch(), finish(planFor(f.build))]);
  await advanceBuild({
    ...f,
    planning: () => Promise.resolve(first.runtime),
    web: () => webFixture(),
  });
  const path = join(f.root, "courses", f.build.course, "stop.md");
  await fs.writeFile(
    path,
    f.build.stopText!.replace(/^Answer: $/gmu, "Answer: ok")
  );
  await advanceBuild({ ...f, planning: fail, web: fail });
  const choices = structuredClone(models);
  choices.planning.input += 1;
  const result = await advanceBuild({
    ...f,
    models: choices,
    planning: fail,
    web: fail,
  });
  assert.match(result.message, /Model choices changed/u);
  assert.equal(f.build.stage, "stopped");
  assert.equal(
    stopAnswers(f.build.stopText!, stopSections(f.build)).get("cost"),
    ""
  );
  assert.deepEqual((await loadBuild(f.root, f.build.course)).models, choices);
});
