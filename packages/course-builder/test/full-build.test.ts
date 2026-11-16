import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { Value } from "typebox/value";
import { archiveSources, loadPdf } from "../src/archive.ts";
import type { Chapter, Lesson } from "../src/chapter-schema.ts";
import { checkerImageNotice } from "../src/checker-notice.ts";
import { estimateCost } from "../src/cost.ts";
import {
  CourseSchema,
  finalChecks,
  makeCourse,
  renderCourse,
  savedChapters,
} from "../src/course.ts";
import { buildAll } from "../src/full-build.ts";
import { buildChapter, loadBuild } from "../src/index.ts";
import {
  applyJoining,
  initialLessons,
  joiningProblems,
  joinPacketTokens,
  runJoining,
} from "../src/join.ts";
import type { Joining } from "../src/join-schema.ts";
import { pickLessons, writeReview } from "../src/review.ts";
import { BuildSchema } from "../src/schema.ts";
import { renderStop } from "../src/stop.ts";
import { readJson, sha256, writeJson } from "../src/storage.ts";
import { executeRead } from "../src/tools.ts";
import { unitsFor } from "../src/units.ts";
import { call, fixture, planFor, webFixture } from "./support.ts";

const fail = () => {
  throw new Error("No inference permitted.");
};
const own = (text: string) => ({ origin: "builder" as const, text });
function lessonFor(
  build: Awaited<ReturnType<typeof fixture>>["build"],
  n: number
): Lesson {
  const unit = build.units[n]!;
  return {
    goal: own("Explain the mechanism."),
    goodPerformance: null,
    lab: {
      build: "A working model.",
      continues: null,
      from: "The source mechanism.",
      measure: "Compare its behavior.",
      origin: "builder",
      outcomes: [1],
      type: "lab",
    },
    milestone: { id: "core", origin: "builder" },
    outcomes: [own("Explain the mechanism.")],
    references: [
      {
        kind: "named-book-or-course",
        lines: { end: 2, start: 1 },
        path: unit.path,
        source: unit.source,
      },
    ],
    title: own(`Mechanism ${n + 1}`),
  };
}
const verdict = () =>
  fauxAssistantMessage(
    JSON.stringify({
      lab: { reason: "The comparison shows it.", showsOutcomes: true },
      outcomes: [{ reason: "The passage explains it.", taught: true }],
    })
  );
async function approved(t: Parameters<typeof fixture>[0]) {
  const f = await fixture(t);
  f.build.models = structuredClone(f.build.models);
  const plan = planFor(f.build);
  plan.chapters = f.build.units.map((u) => ({ title: u.title, units: [u.id] }));
  plan.level.sentences = [{ references: [], text: "An approved description." }];
  f.build.plan = plan;
  f.build.approvedPlan = structuredClone(plan);
  f.build.stage = "approved";
  f.build.estimate = estimateCost(f.build, plan);
  f.build.stopText = renderStop(f.build).replace(/^Answer: $/gmu, "Answer: ok");
  await writeFile(
    join(f.root, "courses", f.build.course, "stop.md"),
    f.build.stopText
  );
  await writeJson(
    join(f.root, "courses", f.build.course, "build.json"),
    BuildSchema,
    f.build
  );
  return f;
}
function keep(
  build: Awaited<ReturnType<typeof fixture>>["build"],
  chapters: Chapter[]
): Joining {
  return {
    attachments: [],
    gaps: [],
    lessons: initialLessons(build, chapters).map((l) => ({
      buildsOn: [],
      continues: l.continues,
      id: l.id,
      part: l.part,
    })),
    moves: [],
    repeats: [],
  };
}
async function one(f: Awaited<ReturnType<typeof approved>>, n: number) {
  await buildChapter({
    ...f,
    chapter: n,
    chapters: async () =>
      faux([
        call("finish_chapter", {
          leftOut: [],
          lessons: [lessonFor(f.build, n - 1)],
        }),
      ]).runtime,
    checker: async () => faux([verdict()]).runtime,
  });
}

test("all chapters reuse the chapter runner, stop on failure with three choices, and resume the first unfinished chapter; joining and publication resume without inference", async (t) => {
  const f = await approved(t);
  const writer = faux([
    call("finish_chapter", { leftOut: [], lessons: [lessonFor(f.build, 0)] }),
  ]);
  let resolves = 0;
  const first = await buildAll({
    ...f,
    chapters: () => {
      resolves += 1;
      if (resolves === 2) {
        throw new Error("Usage exhausted.");
      }
      return Promise.resolve(writer.runtime);
    },
    checker: async () => faux([verdict()]).runtime,
    planning: fail,
  });
  assert.equal(first.code, 1);
  assert.match(first.message, /Chapter 2 stopped: Usage exhausted/u);
  assert.match(first.message, /run again.*--skip-chapter 2.*--end/u);
  assert.deepEqual(
    (await loadBuild(f.root, f.build.course)).chapters?.map((c) => c.chapter),
    [1]
  );
  const writer2 = faux([
    call("finish_chapter", { leftOut: [], lessons: [lessonFor(f.build, 1)] }),
  ]);
  const planner = faux([
    (context) => {
      const packet = JSON.stringify(context.messages);
      assert.match(packet, /Mechanism 1/u);
      assert.match(packet, /Mechanism 2/u);
      return call(
        "finish_joining",
        keep(f.build, [
          {
            chapter: 1,
            lessons: [{ lesson: lessonFor(f.build, 0) }],
          } as Chapter,
          {
            chapter: 2,
            lessons: [{ lesson: lessonFor(f.build, 1) }],
          } as Chapter,
        ])
      );
    },
  ]);
  const second = await buildAll({
    ...f,
    build: await loadBuild(f.root, f.build.course),
    chapters: async () => writer2.runtime,
    checker: async () => faux([verdict()]).runtime,
    planning: async () => planner.runtime,
  });
  assert.equal(second.code, 0, second.message);
  const build = await loadBuild(f.root, f.build.course);
  assert.ok(build.joined);
  assert.equal(build.calls.length, 5);
  const directory = join(f.root, "courses", build.course);
  const course = await readJson(join(directory, "course.json"), CourseSchema);
  assert.equal(course.lessons.length, 2);
  const page = await readFile(join(directory, "course.md"), "utf8");
  for (const line of [
    "Outcomes (1)",
    "Builds on:",
    "Actual cost and time beside the estimate",
    "Chapter models",
    "All three code checks passed",
  ]) {
    assert.ok(page.includes(line), line);
  }
  await rm(join(directory, "course.md"));
  await buildAll({
    ...f,
    build,
    chapters: fail,
    checker: fail,
    planning: fail,
  });
  assert.equal((await loadBuild(f.root, build.course)).calls.length, 5);
  assert.ok((await readFile(join(directory, "course.md"), "utf8")).length);
  const review = await writeReview(f.root, build, "repeatable");
  assert.equal(review.selected.length, 2);
  const reviewText = await readFile(review.path, "utf8");
  assert.match(reviewText, /A mechanism and its tradeoff/u);
  assert.match(reviewText, /Do the outcomes belong together/u);
  assert.match(reviewText, /Does the material teach them/u);
  assert.match(reviewText, /Is the milestone right/u);
  assert.match(reviewText, /Would the lab show the outcomes/u);
  // Faux selections are deliberately not catalogue models: review must not resolve them.
  const cli = await promisify(execFile)(
    process.execPath,
    [
      fileURLToPath(
        new URL("../../../scripts/build-course.ts", import.meta.url)
      ),
      "review",
      build.course,
      "--seed",
      "repeatable",
    ],
    {
      env: {
        ...process.env,
        LH_CREDENTIALS_FILE: join(f.directory, "missing-credentials.json"),
        LH_LEARNING_DIR: f.root,
        LH_MODELS_FILE: join(f.directory, "missing-models.json"),
      },
    }
  );
  assert.match(cli.stdout, /Review seed: repeatable/u);
  assert.equal(await readFile(review.path, "utf8"), reviewText);
  assert.equal((await loadBuild(f.root, build.course)).calls.length, 5);
});

test("--end retains completed chapters, explicitly leaves out unbuilt units and is sticky; --skip-chapter continues remaining chapters", async (t) => {
  const f = await approved(t);
  await one(f, 1);
  const chapters = await savedChapters(f.root, f.build);
  const planner = faux([call("finish_joining", keep(f.build, chapters))]);
  const ended = await buildAll({
    ...f,
    chapters: fail,
    checker: fail,
    end: true,
    planning: async () => planner.runtime,
  });
  assert.equal(ended.code, 0);
  const directory = join(f.root, "courses", f.build.course);
  const course = await readJson(join(directory, "course.json"), CourseSchema);
  assert.equal(course.notBuilt[0]?.chapter, 2);
  assert.match(course.leftOut[0]!.reason, /ended the build/u);
  await buildAll({
    ...f,
    build: await loadBuild(f.root, f.build.course),
    chapters: fail,
    checker: fail,
    planning: fail,
  });
  const g = await approved(t);
  const draft = { leftOut: [], lessons: [lessonFor(g.build, 1)] };
  const skipped = await buildAll({
    ...g,
    chapters: async () => faux([call("finish_chapter", draft)]).runtime,
    checker: async () => faux([verdict()]).runtime,
    planning: async () =>
      faux([
        (context) => {
          assert.match(JSON.stringify(context.messages), /Mechanism 2/u);
          return call("finish_joining", {
            ...keep(g.build, [
              {
                chapter: 2,
                lessons: [{ lesson: draft.lessons[0] }],
              } as Chapter,
            ]),
          });
        },
      ]).runtime,
    skipChapter: 1,
  });
  assert.equal(skipped.code, 0, skipped.message);
  assert.equal(
    (await loadBuild(g.root, g.build.course)).skippedChapters?.[0]?.chapter,
    1
  );
});

test("joining applies repeat coverage and attachments without changing outcome words or losing references; repairs missing accounting and refuses rewritten outcomes", async (t) => {
  const f = await approved(t);
  await one(f, 1);
  await one(f, 2);
  const chapters = await savedChapters(f.root, f.build);
  const joined = keep(f.build, chapters);
  joined.lessons.pop();
  joined.repeats.push({
    coverage: [{ keptOutcome: 1, outcome: 1 }],
    kept: "c1-l1",
    reason: "Every outcome is already covered.",
    removed: "c2-l1",
  });
  assert.deepEqual(joiningProblems(joined, f.build, chapters), []);
  const failed = structuredClone(chapters);
  failed[1]!.lessons[0]!.failedCheck = "Prepared failed check.";
  assert.match(
    joiningProblems(joined, f.build, failed).join(),
    /retain failed-check lessons/u
  );
  const applied = applyJoining(f.build, chapters, joined);
  assert.equal(applied.length, 1);
  assert.deepEqual(
    applied[0]!.checked.lesson.outcomes,
    chapters[0]!.lessons[0]!.lesson.outcomes
  );
  assert.equal(applied[0]!.checked.lesson.references.length, 2);
  const missing = { ...joined, repeats: [] };
  assert.match(
    joiningProblems(missing, f.build, chapters).join(),
    /no lesson or unit may silently disappear/u
  );
  const coverage = structuredClone(joined);
  coverage.repeats[0]!.coverage = [];
  assert.match(
    joiningProblems(coverage, f.build, chapters).join(),
    /every original outcome/u
  );
  const runtime = faux([
    call("finish_joining", missing),
    call("finish_joining", { ...joined, outcomes: ["Changed wording"] }),
    call("finish_joining", joined),
  ]);
  const saved = await runJoining({
    ...f,
    chapters,
    runtime: runtime.runtime,
    save: () => Promise.resolve(),
  });
  assert.equal(runtime.remainingResponses(), 0);
  assert.equal(saved.result.repeats.length, 1);
  const invalid = faux(
    Array.from({ length: 3 }, () => call("finish_joining", missing))
  );
  await assert.rejects(
    runJoining({
      ...f,
      chapters,
      runtime: invalid.runtime,
      save: () => Promise.resolve(),
    }),
    /invalid after two repairs/u
  );
  const badCoverage = structuredClone(joined);
  badCoverage.repeats[0]!.coverage[0]!.keptOutcome = 99;
  assert.ok(joiningProblems(badCoverage, f.build, chapters).length);
  const attached = keep(f.build, chapters);
  attached.attachments.push({
    from: "c2-l1",
    reason: "Matching explanation.",
    to: "c1-l1",
  });
  assert.equal(
    applyJoining(f.build, chapters, attached)[0]!.checked.lesson.references
      .length,
    2
  );
});

test("joining sets earlier builds-on and cross-chapter lab links, permits only justified moves, and never silently truncates oversized input", async (t) => {
  const f = await approved(t);
  await one(f, 1);
  await one(f, 2);
  const chapters = await savedChapters(f.root, f.build);
  const joined = keep(f.build, chapters);
  joined.lessons[0]!.buildsOn = ["c2-l1"];
  joined.moves = [
    {
      after: "c2-l1",
      lesson: "c1-l1",
      reason: "Requires the later mechanism.",
    },
  ];
  assert.deepEqual(joiningProblems(joined, f.build, chapters), []);
  assert.deepEqual(
    applyJoining(f.build, chapters, joined).map((l) => l.id),
    ["c2-l1", "c1-l1"]
  );
  joined.lessons[0]!.continues = "c2-l1";
  assert.deepEqual(joiningProblems(joined, f.build, chapters), []);
  joined.moves = [];
  assert.match(
    joiningProblems(joined, f.build, chapters).join(),
    /earlier in the recommended/u
  );
  const { runtime } = faux([]);
  const room = joinPacketTokens(runtime.model);
  chapters[0]!.lessons[0]!.lesson.title.text = "x".repeat(room * 4);
  await assert.rejects(
    runJoining({
      ...f,
      chapters,
      runtime,
      save: () => Promise.resolve(),
    }),
    new RegExp(
      `${runtime.model.id} takes ${room} in one request\\. Nothing was truncated or sent`,
      "u"
    )
  );
});

test("each final code check names its prepared fault; publication writes a readable page and exits nonzero on a final-check fault", async (t) => {
  const f = await approved(t);
  await one(f, 1);
  await one(f, 2);
  const chapters = await savedChapters(f.root, f.build);
  const joining = {
    at: new Date().toISOString(),
    elapsedMs: 1,
    fingerprint: "test",
    result: keep(f.build, chapters),
    run: "join-test",
    version: 1 as const,
  };
  const course = makeCourse(f.build, chapters, joining);
  assert.deepEqual(await finalChecks(f.root, f.build, course), []);
  const bad = structuredClone(course);
  bad.lessons[0]!.checked.lesson.references[0]!.path = "missing.md";
  const checks = await finalChecks(f.root, f.build, bad);
  assert.ok(
    checks.some(
      (p) => p.check === "References resolve" && p.reason.includes("missing.md")
    )
  );
  assert.ok(checks.some((p) => p.check === "Units accounted for"));
  const level = structuredClone(course);
  level.level.sentences.push({ references: [], text: "Unapproved judgement." });
  assert.ok(
    (await finalChecks(f.root, f.build, level)).some(
      (p) => p.check === "Level description supported or approved"
    )
  );
  // A once-approved reference whose stored page has disappeared is a final failure, not a model repair.
  f.build.opened.push("https://example.org/missing");
  f.build.approvedPlan!.level.sentences[0]!.references = [
    {
      heading: "Missing",
      kind: "level-setting-body",
      path: "https://example.org/missing",
      source: "",
    },
  ];
  const planner = faux([call("finish_joining", keep(f.build, chapters))]);
  const result = await buildAll({
    ...f,
    chapters: fail,
    checker: fail,
    planning: async () => planner.runtime,
  });
  assert.equal(result.code, 1);
  assert.match(
    await readFile(
      join(f.root, "courses", f.build.course, "course.md"),
      "utf8"
    ),
    /Opened page is not saved/u
  );
});

test("final references resolve opened saved web headings, not missing headings or tampered text", async (t) => {
  const f = await approved(t);
  await one(f, 1);
  const url = "https://example.org/stages";
  await executeRead(
    {
      ...f,
      opened: new Set(),
      pages: new Map(),
      searches: [],
      web: webFixture(),
    },
    "web_fetch",
    { url }
  );
  const chapters = await savedChapters(f.root, f.build);
  const course = makeCourse(f.build, chapters, {
    at: new Date().toISOString(),
    elapsedMs: 1,
    fingerprint: "test",
    result: keep(f.build, chapters),
    run: "test",
    version: 1,
  });
  course.level.sentences = [
    {
      references: [
        { heading: "Stage", kind: "level-setting-body", path: url, source: "" },
      ],
      text: "Perform the published stage.",
    },
  ];
  assert.deepEqual(await finalChecks(f.root, f.build, course), []);
  const ref = course.level.sentences[0]!.references[0]!;
  assert.ok("heading" in ref);
  ref.heading = "Not a heading";
  assert.match(
    JSON.stringify(await finalChecks(f.root, f.build, course)),
    /Heading does not resolve/u
  );
  ref.heading = "Stage";
  const hash = sha256(`${url}\n# Stage\nPublished description.`);
  await writeFile(
    join(f.root, "archive/web", `${hash}.md`),
    "# Stage\nTampered description."
  );
  assert.match(
    JSON.stringify(await finalChecks(f.root, f.build, course)),
    /not saved or contains no text/u
  );
});

test("the course page prints every reference the same way, including under a milestone", async (t) => {
  const f = await approved(t);
  await one(f, 1);
  const chapters = await savedChapters(f.root, f.build);
  const course = makeCourse(f.build, chapters, {
    at: new Date().toISOString(),
    elapsedMs: 1,
    fingerprint: "test",
    result: keep(f.build, chapters),
    run: "test",
    version: 1,
  });
  course.level.milestones[0]!.sentences = [
    {
      references: [
        {
          heading: "Objectives",
          kind: "level-setting-body",
          path: "https://example.org/stages",
          source: "",
        },
        {
          kind: "named-book-or-course",
          lines: { end: 2, start: 1 },
          path: "README.md",
          source: f.build.sources[0]!.id,
        },
      ],
      text: "Perform the published stage.",
    },
  ];
  const page = renderCourse(course, f.build, chapters);
  const after = page
    .split("# Milestone 1: Core")[1]!
    .split("Perform the published stage.")[1]!;
  assert.match(
    after,
    /^- https:\/\/example\.org\/stages — heading: Objectives$/mu
  );
  assert.match(after, /^- README\.md — lines 1–2$/mu);
  assert.match(
    page,
    /^- https:\/\/example\.org\/stages — heading: Objectives$/mu
  );
});

test("the left-out list groups units under one copy of each reason and keeps every unit and range", async (t) => {
  const f = await approved(t);
  const source = f.build.sources[0]!.id;
  const unit = (
    id: string,
    path: string,
    title: string,
    kind: "text" | "pdf",
    start: number,
    end: number
  ) => ({
    end,
    headings: [],
    id,
    kind,
    path,
    size: { bytes: 10, tokens: 3, words: 2 },
    source,
    start,
    title,
  });
  f.build.units = [
    unit("u-one", "notes/one.md", "notes/one.md", "text", 1, 40),
    unit("u-two", "notes/two.md", "notes/two.md", "text", 1, 25),
    unit("u-book", "book.pdf", "Chapter 1: Foundations", "pdf", 1, 10),
    unit("u-three", "notes/three.md", "notes/three.md", "text", 1, 7),
    unit("u-later", "book.pdf", "Chapter 2: Practice", "pdf", 11, 20),
  ];
  const plan = f.build.plan!;
  plan.chapters = [];
  plan.scope = [
    {
      inScope: true,
      part: "Core",
      reason: "Fits the goal.",
      source,
      units: [],
    },
    {
      inScope: false,
      part: "Other",
      reason: "Outside the goal.",
      source,
      units: ["u-one", "u-two", "u-book"],
    },
  ];
  plan.leftOut = [
    { reason: "Not built: the learner ended the build.", unit: "u-three" },
    { reason: "Not built: the learner ended the build.", unit: "u-later" },
  ];
  f.build.approvedPlan = structuredClone(plan);
  const course = makeCourse(f.build, [], {
    at: new Date().toISOString(),
    elapsedMs: 1,
    fingerprint: "test",
    result: { attachments: [], gaps: [], lessons: [], moves: [], repeats: [] },
    run: "test",
    version: 1,
  });
  const page = renderCourse(course, f.build, []);
  const section = page
    .split("## Left-out material")[1]!
    .split("## Removed repeats")[0]!;
  assert.equal(section.split("Outside the goal.").length - 1, 1);
  assert.equal(
    section.split("Not built: the learner ended the build.").length - 1,
    1
  );
  assert.equal(section.split("(the builder's own reason)").length - 1, 2);
  assert.deepEqual(
    section.split("\n").filter((line) => line.startsWith("- ")),
    [
      "- notes/one.md (lines 1–40)",
      "- notes/two.md (lines 1–25)",
      "- Chapter 1: Foundations — book.pdf (pages 1–10)",
      "- notes/three.md (lines 1–7)",
      "- Chapter 2: Practice — book.pdf (pages 11–20)",
    ]
  );
});

test("review fixed seed picks ten uniquely with a minimum for every milestone, all of small milestones and every failed lesson", async (t) => {
  const f = await approved(t);
  await one(f, 1);
  const chapters = await savedChapters(f.root, f.build);
  const joining = {
    at: new Date().toISOString(),
    elapsedMs: 1,
    fingerprint: "test",
    result: keep(f.build, chapters),
    run: "test",
    version: 1 as const,
  };
  const course = makeCourse(f.build, chapters, joining);
  const item = course.lessons[0]!;
  course.level.milestones = ["a", "b", "c"].map((id) => ({
    id,
    name: id,
    sentences: [],
  }));
  course.lessons = Array.from({ length: 22 }, (_, i) => ({
    ...structuredClone(item),
    checked: {
      ...structuredClone(item.checked),
      lesson: {
        ...structuredClone(item.checked.lesson),
        milestone: {
          id: ["a", "b", "c"][Math.min(2, Math.floor(i / 10))] ?? "c",
          origin: "builder",
        },
      },
    },
    id: `lesson-${i}`,
  }));
  const picked = pickLessons(course, "fixed");
  assert.equal(picked.length, 10);
  assert.equal(new Set(picked).size, 10);
  assert.deepEqual(pickLessons(course, "fixed"), picked);
  assert.notDeepEqual(pickLessons(course, "different"), picked);
  for (const milestone of ["a", "b", "c"]) {
    assert.ok(
      picked.filter(
        (id) =>
          course.lessons.find((l) => l.id === id)!.checked.lesson.milestone
            .id === milestone
      ).length >= (milestone === "c" ? 2 : 3)
    );
  }
  const unpicked = course.lessons.find((l) => !picked.includes(l.id))!;
  unpicked.checked.failedCheck = "Prepared failed lesson.";
  await writeJson(
    join(f.root, "courses", f.build.course, "course.json"),
    CourseSchema,
    course
  );
  const review = await writeReview(f.root, f.build, "fixed");
  const page = await readFile(review.path, "utf8");
  assert.match(
    page.split("# Every failed-check lesson")[1]!,
    /Prepared failed lesson/u
  );
  assert.equal(Value.Check(CourseSchema, course), true);
  const impossible = structuredClone(course);
  impossible.level.milestones.push({ id: "d", name: "d", sentences: [] });
  impossible.lessons.push(
    ...Array.from({ length: 3 }, (_, i) => ({
      ...structuredClone(item),
      checked: {
        ...structuredClone(item.checked),
        lesson: {
          ...structuredClone(item.checked.lesson),
          milestone: { id: "d", origin: "builder" as const },
        },
      },
      id: `extra-${i}`,
    }))
  );
  assert.throws(() => pickLessons(impossible, "fixed"), /more than ten/u);
});

test("text-only checker notice names planned PDF images in the cost approval without refusing", async (t) => {
  const f = await approved(t);
  await writeFile(
    join(f.source, "book.pdf"),
    await readFile(new URL("./fixtures/navigation.pdf", import.meta.url))
  );
  const archived = await archiveSources(f.root, [f.source], {
    home: f.directory,
  });
  f.build.sources = archived.sources;
  f.build.units = unitsFor(archived.sources[0]!, archived.pdfs);
  const file = f.build.sources[0]!.files.find((entry) => entry.kind === "pdf")!;
  const path = join(f.root, "archive/pdf-text", file.hash, "text.json");
  const pdf = await loadPdf(path);
  pdf.pages[0]!.image_count = 1;
  await writeFile(path, JSON.stringify(pdf));
  f.build.plan = planFor(f.build);
  f.build.models.checker.images = false;
  const notice = await checkerImageNotice(f.root, f.build);
  assert.match(notice!, /text input only.*cannot see them/u);
  f.build.checkerImageNotice = notice!;
  f.build.estimate = estimateCost(f.build, f.build.plan);
  assert.match(renderStop(f.build), /Figures and tables notice/u);
  f.build.models.checker.images = true;
  assert.equal(await checkerImageNotice(f.root, f.build), undefined);
});
