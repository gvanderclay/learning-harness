import assert from "node:assert/strict";
import fsp, { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { createFauxCore } from "@earendil-works/pi-ai/providers/faux";
import type {
  CourseLessonWire,
  CourseListWire,
  CoursePageWire,
} from "@learning-harness/contract";
import {
  courseFixtureDirectory,
  courseFixtureId,
} from "../../../scripts/fixtures/course-fixture.ts";
import { createServer } from "../src/app.ts";
import {
  headers,
  promptsDirectory,
  rootScratch,
  startSessions,
} from "./support.ts";

async function copyCourse(learning: string, id: string): Promise<void> {
  const directory = join(learning, "courses", id);
  await mkdir(directory, { recursive: true });
  await Promise.all(
    ["course.json", "build.json"].map((name) =>
      copyFile(join(courseFixtureDirectory, name), join(directory, name))
    )
  );
}

async function learningFolder(t: TestContext): Promise<string> {
  await mkdir(rootScratch, { recursive: true });
  const learning = await mkdtemp(join(rootScratch, "courses-"));
  t.after(() => rm(learning, { force: true, recursive: true }));
  await copyCourse(learning, courseFixtureId);
  return learning;
}

async function fixture(t: TestContext) {
  const learning = await learningFolder(t);
  const labs = await mkdtemp(join(rootScratch, "courses-labs-"));
  t.after(() => rm(labs, { force: true, recursive: true }));
  const core = createFauxCore({ tokenSize: { max: 32, min: 32 } });
  core.setResponses([]);
  const sessions = await startSessions({
    labsDirectory: labs,
    learningDirectory: learning,
    models: {
      model: core.getModel(),
      stream: core.streamSimple,
      thinking: "off",
    },
    promptsDirectory,
  });
  const app = await createServer({
    bearerToken: "test-per-launch-secret",
    sessions,
  });
  t.after(() => app.close());
  return { app, learning };
}

test("the course list names built courses and counts unfinished and invalid folders", async (t) => {
  const { app, learning } = await fixture(t);
  const unfinished = join(learning, "courses", "unfinished-1234abcd");
  await mkdir(unfinished, { recursive: true });
  await copyFile(
    join(courseFixtureDirectory, "build.json"),
    join(unfinished, "build.json")
  );
  const invalid = join(learning, "courses", "invalid-1234abcd");
  await mkdir(invalid, { recursive: true });
  await writeFile(join(invalid, "course.json"), '{"version":99}\n');
  const notACourse = join(learning, "courses", "not a course");
  await mkdir(notACourse, { recursive: true });
  await writeFile(join(notACourse, "course.json"), "{}\n");

  const unauthorized = await app.inject({ url: "/v1/courses" });
  assert.equal(unauthorized.statusCode, 401);
  const response = await app.inject({ headers, url: "/v1/courses" });
  assert.equal(response.statusCode, 200, response.body);
  assert.deepEqual(response.json<CourseListWire>(), {
    courses: [
      {
        goal: "Understand how tides work",
        id: courseFixtureId,
        inProgress: 0,
        lessons: 8,
      },
    ],
    unavailable: 1,
  });
  assert.ok(!response.body.includes(learning));
});

test("the course page follows the recommended path and reports every build result", async (t) => {
  const { app } = await fixture(t);
  const response = await app.inject({
    headers,
    url: `/v1/courses/${courseFixtureId}`,
  });
  assert.equal(response.statusCode, 200, response.body);
  const page = response.json<CoursePageWire>();
  assert.equal(page.id, courseFixtureId);
  assert.equal(page.goal, "Understand how tides work");
  assert.equal(page.builtAt, "2026-11-17T09:30:00.000Z");
  assert.deepEqual(
    page.lessons.map((lesson) => lesson.id),
    ["c1-l1", "c1-l2", "c2-l2", "c2-l1", "c2-l3", "c3-l1", "c3-l2", "c3-l3"]
  );
  assert.deepEqual(
    page.lessons.map((lesson) => lesson.number),
    ["1.1", "1.2", "2.1", "2.2", "2.3", "3.1", "3.2", "3.3"]
  );
  assert.deepEqual(page.parts, [
    { id: "part-1", name: "Foundations" },
    { id: "part-2", name: "Prediction" },
    { id: "part-3", name: "Field practice" },
  ]);
  assert.deepEqual(
    page.milestones.map((milestone) => ({
      id: milestone.id,
      lessons: milestone.lessons,
      name: milestone.name,
      sentences: milestone.sentences,
    })),
    [
      {
        id: "m1",
        lessons: ["c1-l1", "c1-l2"],
        name: "Explain the causes",
        sentences: [
          "Explain how the Moon's gravity raises two tidal bulges.",
          "Distinguish spring and neap tides.",
        ],
      },
      {
        id: "m2",
        lessons: ["c2-l2", "c2-l1", "c2-l3", "c3-l1", "c3-l2", "c3-l3"],
        name: "Predict tides",
        sentences: ["Read a tide table and predict the next high water."],
      },
    ]
  );
  assert.equal(page.recommended, "c1-l1");
  assert.deepEqual(page.lessons[0], {
    failedCheck: false,
    hasLab: true,
    id: "c1-l1",
    milestone: "m1",
    number: "1.1",
    part: "part-1",
    state: "not-started",
    title: "The Moon and the ocean",
  });
  assert.equal(
    page.lessons.find((lesson) => lesson.id === "c2-l1")?.hasLab,
    false
  );
  assert.equal(
    page.lessons.find((lesson) => lesson.id === "c2-l2")?.failedCheck,
    true
  );
  assert.deepEqual(page.report, {
    checks: [
      {
        check: "References resolve",
        lesson: "c2-l2",
        reason: "The lab's reference does not name the outcome it shows.",
      },
      {
        check: "Units accounted for",
        lesson: null,
        reason:
          "The notes' appendix is neither in a lesson nor left out with a reason.",
      },
    ],
    dollars: 3.75,
    dollarsPartial: true,
    failed: [
      {
        lesson: "c2-l2",
        reason: "The lab shows only one of the two outcomes it names.",
      },
    ],
    gaps: ["The notes mention amphidromic points without explaining them."],
    leftOut: [
      {
        reason: "Not about Earth's tides.",
        units: [
          "notes/moon-phases.md (lines 1–25)",
          "notes/solar-system.md (lines 1–20)",
        ],
      },
      {
        reason: "Repeats the introduction.",
        units: ["notes/introduction.md (lines 1–30)"],
      },
      {
        reason: "Not built: the learner ended the build.",
        units: [
          "Chapter 1: The tidal cycle — book/tides-handbook.pdf (pages 1–24)",
        ],
      },
    ],
    moved: [
      {
        after: "c2-l2",
        lesson: "c2-l1",
        reason: "The tidal-day lesson needs the tide table first.",
      },
    ],
    notBuilt: [
      {
        chapter: 4,
        reason: "The learner ended the build with what was finished.",
        title: "Tides in the solar system",
      },
    ],
    sources: 1,
  });
});

test("a lesson with a lab carries its details, continuation and references", async (t) => {
  const { app } = await fixture(t);
  const response = await app.inject({
    headers,
    url: `/v1/courses/${courseFixtureId}/lessons/c1-l2`,
  });
  assert.equal(response.statusCode, 200, response.body);
  const lesson = response.json<CourseLessonWire>();
  assert.equal(lesson.id, "c1-l2");
  assert.equal(lesson.number, "1.2");
  assert.deepEqual(lesson.title, {
    origin: "source",
    text: "Spring and neap tides",
  });
  assert.deepEqual(lesson.goal, {
    origin: "builder",
    text: "Distinguish spring and neap tides.",
  });
  assert.deepEqual(lesson.outcomes, [
    { origin: "builder", text: "Explain why spring tides are larger." },
  ]);
  assert.deepEqual(lesson.milestone, {
    id: "m1",
    name: "Explain the causes",
    origin: "builder",
  });
  assert.deepEqual(lesson.part, { id: "part-1", name: "Foundations" });
  assert.deepEqual(lesson.goodPerformance, {
    sentence: "Distinguish spring and neap tides.",
    text: "You can explain the difference with the Sun's pull.",
  });
  assert.deepEqual(lesson.lab, {
    build: "Add the Sun's pull to the balloon model.",
    continues: {
      lesson: "c1-l1",
      number: "1.1",
      title: "The Moon and the ocean",
    },
    from: "The builder's own extension.",
    measure: "Compare the bulge at new and quarter moon.",
    origin: "builder",
    shows: [1],
    type: "lab",
  });
  assert.deepEqual(lesson.buildsOn, [
    { lesson: "c1-l1", number: "1.1", title: "The Moon and the ocean" },
  ]);
  assert.deepEqual(lesson.references, ["notes/foundations.md — lines 41–80"]);
  assert.equal(lesson.failedCheck, null);
  assert.equal(lesson.moved, null);
  assert.equal(lesson.state, "not-started");
  assert.ok(!("session" in lesson));
});

test("a lesson with no lab reports the builder's reason and its move", async (t) => {
  const { app } = await fixture(t);
  const response = await app.inject({
    headers,
    url: `/v1/courses/${courseFixtureId}/lessons/c2-l1`,
  });
  assert.equal(response.statusCode, 200, response.body);
  const lesson = response.json<CourseLessonWire>();
  assert.deepEqual(lesson.lab, {
    reason: "This lesson works from a table; there is nothing to build.",
    type: "none",
  });
  assert.equal(lesson.goodPerformance, null);
  assert.deepEqual(lesson.moved, {
    after: "c2-l2",
    reason: "The tidal-day lesson needs the tide table first.",
  });
  assert.deepEqual(lesson.buildsOn, [
    { lesson: "c2-l2", number: "2.1", title: "Reading a tide table" },
  ]);
});

test("the failed lesson keeps its reason", async (t) => {
  const { app } = await fixture(t);
  const response = await app.inject({
    headers,
    url: `/v1/courses/${courseFixtureId}/lessons/c2-l2`,
  });
  assert.equal(response.statusCode, 200, response.body);
  const lesson = response.json<CourseLessonWire>();
  assert.equal(
    lesson.failedCheck,
    "The lab shows only one of the two outcomes it names."
  );
  assert.equal(lesson.lab.type, "lab");
  assert.deepEqual(lesson.references, ["notes/prediction.md — lines 1–60"]);
});

test("unknown and malformed ids answer 404 and every course route needs the token", async (t) => {
  const { app, learning } = await fixture(t);
  const invalid = join(learning, "courses", "invalid-1234abcd");
  await mkdir(invalid, { recursive: true });
  await writeFile(join(invalid, "course.json"), "{}\n");
  const urls = [
    "/v1/courses/missing-1234abcd",
    "/v1/courses/Not_A_Course",
    `/v1/courses/${courseFixtureId}/lessons/c9-l9`,
    `/v1/courses/${courseFixtureId}/lessons/lesson-1`,
    "/v1/courses/invalid-1234abcd",
  ];
  for (const url of urls) {
    // biome-ignore lint/performance/noAwaitInLoops: Each route is checked on its own.
    const response = await app.inject({ headers, url });
    assert.equal(response.statusCode, 404, `${url}: ${response.body}`);
    assert.equal(response.json().code, "missing");
  }
  for (const url of ["/v1/courses", ...urls]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each route is checked on its own.
    const response = await app.inject({ url });
    assert.equal(response.statusCode, 401, url);
  }
});

test("an unchanged course is cached by size and modification time", async (t) => {
  const { app, learning } = await fixture(t);
  const original = fsp.readFile as unknown as (
    path: string,
    ...args: unknown[]
  ) => Promise<string | Buffer>;
  let reads = 0;
  fsp.readFile = ((file: string, ...args: unknown[]) => {
    if (file.endsWith("course.json")) {
      reads += 1;
    }
    return original(file, ...args);
  }) as typeof fsp.readFile;
  syncBuiltinESMExports();
  t.after(() => {
    fsp.readFile = original as typeof fsp.readFile;
    syncBuiltinESMExports();
  });

  const url = `/v1/courses/${courseFixtureId}`;
  const first = await app.inject({ headers, url });
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(reads, 1);
  const second = await app.inject({ headers, url });
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(reads, 1);
  const list = await app.inject({ headers, url: "/v1/courses" });
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(reads, 1);

  const coursePath = join(learning, "courses", courseFixtureId, "course.json");
  // Read through the unpatched function so the test's own edit is not counted.
  const course = JSON.parse((await original(coursePath, "utf8")) as string) as {
    goal: string;
  } & Record<string, unknown>;
  course.goal = "Understand how tides work, including local effects";
  await writeFile(coursePath, `${JSON.stringify(course, null, 2)}\n`);
  const changed = await app.inject({ headers, url });
  assert.equal(changed.statusCode, 200, changed.body);
  assert.equal(reads, 2);
  assert.equal(
    changed.json<CoursePageWire>().goal,
    "Understand how tides work, including local effects"
  );
});
