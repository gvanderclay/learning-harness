import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fsp, {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import {
  createFauxCore,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type {
  CourseLessonWire,
  CourseListWire,
  CoursePageWire,
} from "@learning-harness/contract";
import type { Session, Sessions } from "@learning-harness/session";
import {
  courseAttemptResponse,
  courseBrief,
} from "../../../scripts/fixtures/course-attempt.ts";
import {
  courseFixtureDirectory,
  courseFixtureId,
  courseFixtureWeb,
} from "../../../scripts/fixtures/course-fixture.ts";

import { createServer } from "../src/app.ts";
import {
  headers,
  promptsDirectory,
  rootScratch,
  settled,
  startSessions,
} from "./support.ts";

type LessonPacket = Parameters<typeof courseBrief>[0];
type SessionId = Parameters<Sessions["open"]>[0];
function preparationOf(view: ReturnType<Session["view"]>["record"]) {
  const entry = view.entries.findLast(
    (item) =>
      item.kind === "tool" &&
      item.message.toolName === "probe_prepare" &&
      !item.message.isError
  );
  assert.ok(entry?.kind === "tool");
  return (
    entry.message.details as {
      preparation: {
        goal: string;
        targetRevision: number;
        criteria: {
          ability: string;
          evidence: { kind: string; snapshotHash?: string }[];
        }[];
      };
    }
  ).preparation;
}

async function copyCourse(learning: string, id: string): Promise<void> {
  await cp(
    join(courseFixtureDirectory, "../../archive"),
    join(learning, "archive"),
    { recursive: true }
  );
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
  return { app, core, learning, sessions };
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

const attemptUrl = `/v1/courses/${courseFixtureId}/lessons/c1-l1/attempt`;
const acceptedChecker = () =>
  fauxAssistantMessage(
    JSON.stringify({
      reason: "Supported by the supplied material.",
      support: [1],
      verdict: "accept",
    })
  );

test("HTTP course attempt opens once, freezes its packet, starts a question and projects progress without sidebar or deletion", async (t) => {
  const { app, learning, core, sessions } = await fixture(t);
  let requests = 0;
  core.setResponses(
    Array.from({ length: 8 }, () => (context) => {
      requests += 1;
      return courseAttemptResponse(context) ?? acceptedChecker();
    })
  );
  const response = await app.inject({
    headers,
    method: "POST",
    url: attemptUrl,
  });
  assert.equal(response.statusCode, 200, response.body);
  const { id } = response.json<{ id: SessionId }>();
  assert.equal(
    id,
    `learning_${createHash("sha256")
      .update(
        JSON.stringify([
          "learning",
          `course:${courseFixtureId}:lesson:c1-l1:attempt:1`,
        ])
      )
      .digest("hex")
      .slice(0, 32)}`
  );
  await settled(sessions, id);
  const directory = join(learning, "courses", courseFixtureId, "lessons");
  assert.deepEqual(await readdir(directory), [`${id}.json`]);
  const path = join(directory, `${id}.json`);
  const saved = await readFile(path, "utf8");
  const { record } = (await sessions.open(id)).view();
  const packet = record.lesson;
  assert.ok(packet);
  assert.equal(record.entries[0]?.kind, "user");
  assert.ok(
    !record.entries.some(
      (entry) => entry.kind === "user" && entry.origin === "learner"
    )
  );
  assert.equal(preparationOf(record).goal, packet.goal);
  assert.deepEqual(
    preparationOf(record).criteria.map((item) => item.ability),
    packet.outcomes
  );
  assert.ok(
    record.entries.some(
      (entry) =>
        entry.kind === "assistant" &&
        entry.questions.some((question) => question.face.kind === "probe")
    )
  );
  assert.deepEqual(
    record.entries.flatMap((entry) =>
      entry.kind === "assistant"
        ? entry.message.content.flatMap((block) =>
            block.type === "toolCall" ? [block.name] : []
          )
        : []
    ),
    ["probe_prepare", "probe_question_check", "probe"]
  );
  assert.equal(packet.otherLessons.length, 7);
  assert.equal(packet.material.length, 2);
  assert.deepEqual(packet.material[1], {
    hash: createHash("sha256").update(courseFixtureWeb.section).digest("hex"),
    label: `${courseFixtureWeb.url} — heading: ${courseFixtureWeb.heading}`,
    text: courseFixtureWeb.section,
  });
  assert.ok(packet.goodPerformance?.sentence);
  const coursePath = join(learning, "courses", courseFixtureId, "course.json");
  const course = JSON.parse(await readFile(coursePath, "utf8"));
  course.lessons[0].checked.lesson.title.text = "Changed after start";
  await writeFile(coursePath, JSON.stringify(course));
  const count = requests;
  const repeat = await app.inject({ headers, method: "POST", url: attemptUrl });
  assert.deepEqual(repeat.json(), { id });
  assert.equal(requests, count);
  assert.equal(await readFile(path, "utf8"), saved);
  const snapshot = await app.inject({ headers, url: `/v1/sessions/${id}` });
  assert.equal(snapshot.json().lesson.title, packet.title);
  assert.ok(
    !snapshot.body.includes(packet.material[0]?.text ?? "missing material")
  );
  const list = await app.inject({ headers, url: "/v1/labs" });
  assert.ok(
    !list.json().learningSessions.some((item: { id: string }) => item.id === id)
  );
  const page = (
    await app.inject({ headers, url: `/v1/courses/${courseFixtureId}` })
  ).json<CoursePageWire>();
  assert.equal(page.lessons[0]?.state, "in-progress");
  assert.equal(page.lessons[0]?.session, id);
  assert.equal(page.recommended, "c1-l1");
  const courses = (
    await app.inject({ headers, url: "/v1/courses" })
  ).json<CourseListWire>();
  assert.equal(courses.courses[0]?.inProgress, 1);
  const deleted = await app.inject({
    headers,
    method: "DELETE",
    url: `/v1/sessions/${id}`,
  });
  assert.equal(deleted.statusCode, 409, deleted.body);
  assert.equal(await readFile(path, "utf8"), saved);
  // Replay does not even need the course file or archive after creation.
  await rm(coursePath);
  assert.deepEqual(
    (await app.inject({ headers, method: "POST", url: attemptUrl })).json(),
    { id }
  );
});

test("an archived web heading supplies only its subtree and its quote supports a brief without grants", async (t) => {
  const { app, core, sessions } = await fixture(t);
  core.setResponses(
    Array.from({ length: 8 }, () => (context) => {
      const response = courseAttemptResponse(context);
      if (!response) {
        return acceptedChecker();
      }
      for (const block of response.content) {
        if (block.type === "toolCall" && block.name === "probe_prepare") {
          const brief = block.arguments.brief as ReturnType<
            typeof courseBrief
          >["brief"];
          for (const criterion of brief.criteria) {
            criterion.evidence = [
              { handle: "m2", quote: courseFixtureWeb.quote },
            ];
          }
        }
      }
      return response;
    })
  );
  const response = await app.inject({
    headers,
    method: "POST",
    url: attemptUrl,
  });
  assert.equal(response.statusCode, 200, response.body);
  const { id } = response.json<{ id: SessionId }>();
  await settled(sessions, id);
  const { record } = (await sessions.open(id)).view();
  const evidence = preparationOf(record).criteria[0]?.evidence[0];
  assert.equal(evidence?.kind, "lesson");
  assert.equal(
    evidence?.snapshotHash,
    createHash("sha256").update(courseFixtureWeb.section).digest("hex")
  );
});

test("missing archived web pages and headings name the reference and create no attempt", async (t) => {
  await Promise.all(
    (["page", "heading"] as const).map((fault) =>
      t.test(fault, async (subtest) => {
        const { app, learning } = await fixture(subtest);
        const coursePath = join(
          learning,
          "courses",
          courseFixtureId,
          "course.json"
        );
        const course = JSON.parse(await readFile(coursePath, "utf8"));
        const reference = course.lessons[0].checked.lesson.references.find(
          (item: { heading?: string }) => item.heading
        );
        assert.ok(reference);
        if (fault === "page") {
          await rm(join(learning, "archive/web"), { recursive: true });
        } else {
          reference.heading = "Missing heading";
          await writeFile(coursePath, JSON.stringify(course));
        }
        const response = await app.inject({
          headers,
          method: "POST",
          url: attemptUrl,
        });
        assert.equal(response.statusCode, 422, response.body);
        assert.ok(
          response.json().message.includes(reference.path),
          response.body
        );
        assert.ok(
          response.json().message.includes(reference.heading),
          response.body
        );
        await assert.rejects(
          readdir(join(learning, "courses", courseFixtureId, "lessons")),
          { code: "ENOENT" }
        );
      })
    )
  );
});

test("a typed-goal creation cannot preempt a course attempt identity", async (t) => {
  const { app, learning } = await fixture(t);
  const ordinary = await app.inject({
    headers,
    method: "POST",
    payload: {
      createId: `course:${courseFixtureId}:lesson:c1-l1:attempt:1`,
      mechanics: "choice",
    },
    url: "/v1/learning-sessions",
  });
  assert.equal(ordinary.statusCode, 201, ordinary.body);
  const { id } = ordinary.json<{ id: string }>();
  const ordinaryPath = join(learning, "lessons", `${id}.json`);
  const before = await readFile(ordinaryPath, "utf8");
  const attempt = await app.inject({
    headers,
    method: "POST",
    url: attemptUrl,
  });
  assert.equal(attempt.statusCode, 409, attempt.body);
  assert.equal(await readFile(ordinaryPath, "utf8"), before);
  await assert.rejects(
    readdir(join(learning, "courses", courseFixtureId, "lessons")),
    { code: "ENOENT" }
  );
});

test("attempt creation refuses unknown identities and over-bound outcomes before creating any record", async (t) => {
  const { app, learning } = await fixture(t);
  for (const url of [
    `/v1/courses/${courseFixtureId}/lessons/c99-l99/attempt`,
    "/v1/courses/missing-1234abcd/lessons/c1-l1/attempt",
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: each refusal is checked separately.
    const response = await app.inject({ headers, method: "POST", url });
    assert.equal(response.statusCode, 404, response.body);
  }
  const path = join(learning, "courses", courseFixtureId, "course.json");
  const course = JSON.parse(await readFile(path, "utf8"));
  course.lessons[0].checked.lesson.outcomes = Array.from(
    { length: 9 },
    (_, index) => ({ origin: "builder", text: `Outcome ${index + 1}` })
  );
  await writeFile(path, JSON.stringify(course));
  const response = await app.inject({
    headers,
    method: "POST",
    url: attemptUrl,
  });
  assert.equal(response.statusCode, 422, response.body);
  assert.ok(response.json().message.includes("c1-l1"));
  assert.ok(response.json().message.includes("8 outcomes"));
  await assert.rejects(
    readdir(join(learning, "courses", courseFixtureId, "lessons")),
    { code: "ENOENT" }
  );
});

test("course preparation refuses missing, extra, reordered and reworded outcomes, a misquote and target reopen; exact support needs no grant", async (t) => {
  const { app, learning, core, sessions } = await fixture(t);
  const course = JSON.parse(
    await readFile(
      join(learning, "courses", courseFixtureId, "course.json"),
      "utf8"
    )
  );
  const { lesson } = course.lessons[0].checked;
  const packet = {
    goal: lesson.goal.text,
    outcomes: lesson.outcomes.map((item: { text: string }) => item.text),
  } as LessonPacket;
  const drafts = Array.from({ length: 5 }, (_, index) => {
    const draft = courseBrief(packet);
    const [first] = draft.brief.criteria;
    assert.ok(first);
    if (index === 0) {
      draft.brief.criteria.pop();
    }
    if (index === 1) {
      draft.brief.criteria.push({ ...first, id: "extra" });
    }
    if (index === 2) {
      draft.brief.criteria.reverse();
    }
    if (index === 3) {
      first.ability = "Reworded outcome";
    }
    if (index === 4) {
      const [evidence] = first.evidence;
      assert.ok(evidence);
      evidence.quote = "An invented quote";
    }
    return draft;
  });
  core.setResponses([
    ...drafts.map((draft) =>
      fauxAssistantMessage(fauxToolCall("probe_prepare", draft), {
        stopReason: "toolUse",
      })
    ),
    fauxAssistantMessage(
      fauxToolCall("probe_prepare", {
        action: "reopen",
        anchor: "lesson",
        goal: "A different goal",
        targetRevision: 1,
      }),
      { stopReason: "toolUse" }
    ),
    ...Array.from(
      { length: 8 },
      () => (context: Parameters<typeof courseAttemptResponse>[0]) =>
        courseAttemptResponse(context) ?? acceptedChecker()
    ),
  ]);
  const response = await app.inject({
    headers,
    method: "POST",
    url: attemptUrl,
  });
  assert.equal(response.statusCode, 200, response.body);
  const { id } = response.json<{ id: SessionId }>();
  await settled(sessions, id);
  const view = (await sessions.open(id)).view().record;
  const results = view.entries.flatMap((entry) =>
    entry.kind === "tool" && entry.message.toolName === "probe_prepare"
      ? [entry.message]
      : []
  );
  assert.equal(results.length, 7);
  const errors = results
    .filter((result) => result.isError)
    .map((result) => JSON.stringify(result.content));
  assert.equal(errors.length, 6);
  for (const text of errors.slice(0, 4)) {
    assert.ok(text.includes("outcome") || text.includes("Outcome"), text);
  }
  assert.ok(errors[4]?.includes("exact quote"));
  assert.ok(errors[5]?.includes("cannot be reopened"));
  assert.equal(preparationOf(view).targetRevision, 1);
  assert.deepEqual(
    preparationOf(view).criteria.map((item) => item.ability),
    packet.outcomes
  );
  assert.equal(preparationOf(view).criteria[0]?.evidence[0]?.kind, "lesson");
});
