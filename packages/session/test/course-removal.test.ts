import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fsp, {
  cp,
  link,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { withBuildLock } from "@learning-harness/course-builder";
import { faux } from "@learning-harness/models";
import {
  attemptCreateId,
  type CourseRemovalFault,
  learningSessionIdFor,
  openStore,
} from "@learning-harness/record";
import { LEARNING_MARKER, learningRoot } from "@learning-harness/storage";
import { courseAttemptResponse } from "../../../scripts/fixtures/course-attempt.ts";
import {
  courseFixtureDirectory,
  courseFixtureId,
} from "../../../scripts/fixtures/course-fixture.ts";
import {
  type Session,
  SessionNotFoundError,
  type Sessions,
} from "../src/index.ts";
import {
  answer,
  id,
  labsDirectory,
  promptsDirectory,
  record,
  send,
  settled,
  startSessions,
} from "./support.ts";

const siblingId = "tides-ffff0001";
const missingBuilderMarker = /non-empty and lacks the builder's mark/u;

async function fixture(t: TestContext) {
  const labs = await labsDirectory(t);
  const root = join(dirname(labs), "learning");
  const courses = join(root, "courses");
  const course = join(courses, courseFixtureId);
  const sibling = join(courses, siblingId);
  await learningRoot(root);
  await mkdir(courses);
  await Promise.all([
    cp(courseFixtureDirectory, course, { recursive: true }),
    cp(courseFixtureDirectory, sibling, { recursive: true }),
    cp(join(courseFixtureDirectory, "../../archive"), join(root, "archive"), {
      recursive: true,
    }),
  ]);
  // Publish a distinct sibling while preserving the checked-in bytes for the target.
  for (const name of ["course.json", "build.json"]) {
    // biome-ignore lint/performance/noAwaitInLoops: Only the fixture's two sibling manifests are retargeted.
    const original = await readFile(join(sibling, name), "utf8");
    await writeFile(
      join(sibling, name),
      original.replaceAll(courseFixtureId, siblingId)
    );
  }
  async function launch(
    fault?: CourseRemovalFault,
    hold?: Promise<void>,
    learningDirectory = root
  ) {
    const script = faux(
      Array.from({ length: 16 }, () => async (context) => {
        await hold;
        return (
          courseAttemptResponse(context) ??
          fauxAssistantMessage(
            JSON.stringify({
              reason: "Supported by the supplied material.",
              support: [1],
              verdict: "accept",
            })
          )
        );
      })
    );
    const sessions = await startSessions({
      ...(fault === undefined ? {} : { courseRemovalFault: fault }),
      labsDirectory: labs,
      learningDirectory,
      models: script.runtime,
      pdf: { modelDirectory: join(root, "../pdf-models") },
      promptsDirectory,
      web: null,
    });
    t.after(() => sessions.close());
    return sessions;
  }
  return { course, courses, labs, launch, root, sibling };
}

test("a closed learning root can be copied without losing attempted course history", async (t) => {
  const f = await fixture(t);
  const original = await f.launch();
  const attempt = await startAttempt(original);
  const dated = await original.finishCourseLesson(
    courseFixtureId,
    "c1-l1",
    attempt.id,
    attempt.view().record.revision
  );
  assert.ok(dated);
  const openId = await original.retakeCourseLesson(
    courseFixtureId,
    "c1-l1",
    attempt.id
  );
  assert.ok(openId);
  await settled(await original.open(openId));
  const claimInput = await claim(original);
  const before = await original.coursePage(courseFixtureId);
  const detail = await original.courseLesson(courseFixtureId, "c1-l1");
  assert.ok(before?.progressAvailable && detail?.progressAvailable);
  assert.equal(detail.action, "carry-on");
  assert.equal(detail.standing, "finished-with-gaps");
  assert.equal(detail.results?.[0]?.session, attempt.id);
  const token = await prepare(original, "delete");
  await original.close();
  const source = await treeHash(f.root);
  await assert.rejects(stat(join(f.root, ".course-removal.json")), {
    code: "ENOENT",
  });

  const restored = join(dirname(f.root), "restored");
  await cp(f.root, restored, { recursive: true });
  const [archive, sibling, course] = [
    join(restored, "archive"),
    join(restored, "courses", siblingId),
    join(restored, "courses", courseFixtureId),
  ];
  for (const [a, b] of [
    [f.root, restored],
    [f.courses, join(restored, "courses")],
    [f.course, course],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each pair checks a different copied directory.
    const [originalStat, copyStat] = await Promise.all([stat(a), stat(b)]);
    assert.notEqual(originalStat.ino, copyStat.ino);
  }
  const retained = await Promise.all([archive, sibling].map(treeHash));
  const copy = await f.launch(undefined, undefined, restored);
  const current = await version(copy);
  assert.notEqual(current, before.courseVersion);
  await assert.rejects(copy.removeCourse(courseFixtureId, "delete", token), {
    code: "stale-confirmation",
  });
  await assert.rejects(
    copy.prepareCourseRemoval(courseFixtureId, "delete", before.courseVersion),
    { reason: "stale-course" }
  );
  await assert.rejects(
    copy.attemptCourseLesson(courseFixtureId, "c1-l1", before.courseVersion),
    { reason: "stale-course" }
  );
  await assert.rejects(
    copy.setCourseLessonClaim(courseFixtureId, "c1-l2", claimInput),
    {
      reason: "stale-course",
    }
  );
  assert.deepEqual(
    await copy.courseAttemptResult(courseFixtureId, "c1-l1", attempt.id),
    dated
  );
  assert.deepEqual(await copy.coursePage(courseFixtureId), {
    ...before,
    courseVersion: current,
  });
  assert.deepEqual(await copy.courseLesson(courseFixtureId, "c1-l1"), {
    ...detail,
    courseVersion: current,
  });
  assert.equal((await startAttempt(copy)).id, openId);
  assert.equal(
    await copy.retakeCourseLesson(courseFixtureId, "c1-l1", attempt.id),
    openId
  );

  const reset = await copy.removeCourse(
    courseFixtureId,
    "reset",
    await prepare(copy, "reset")
  );
  assert.equal(reset.action, "reset");
  assert.notEqual(await version(copy), current);
  assert.equal(
    await copy.courseAttemptResult(courseFixtureId, "c1-l1", attempt.id),
    undefined
  );
  assert.notEqual((await startAttempt(copy)).id, attempt.id);
  const deletion = await copy.removeCourse(
    courseFixtureId,
    "delete",
    await prepare(copy, "delete")
  );
  assert.equal(deletion.action, "delete");
  await assert.rejects(stat(course), { code: "ENOENT" });
  assert.deepEqual(
    await Promise.all([archive, sibling].map(treeHash)),
    retained
  );
  assert.equal(await treeHash(f.root), source);
});

test("a session command during slow prepare is busy, and is missing only after removal", {
  timeout: 10_000,
}, async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const session = await startAttempt(sessions);
  const courseVersion = await version(sessions);
  const command = {
    action: { kind: "continue" },
    id: id("course-attempt-start"),
  } as const;
  const readingMarker = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const originalRead = fsp.readFile;
  const read = t.mock.method(
    fsp,
    "readFile",
    async (...args: Parameters<typeof originalRead>) => {
      if (args[0] === join(f.course, ".attempt-epoch")) {
        readingMarker.resolve();
        await resume.promise;
      }
      return originalRead(...args);
    }
  );
  syncBuiltinESMExports();
  const preparing = sessions.prepareCourseRemoval(
    courseFixtureId,
    "delete",
    courseVersion
  );
  try {
    await Promise.race([
      readingMarker.promise,
      preparing.then(() =>
        assert.fail("Prepare never reached the fenced read")
      ),
    ]);
    await assert.rejects(session.submit(command), { code: "course-busy" });
    await assert.rejects(session.commandStatus(command), {
      code: "course-busy",
    });
  } finally {
    resume.resolve();
    read.mock.restore();
    syncBuiltinESMExports();
  }
  const prepared = await preparing;
  assert.ok(prepared);
  const replay = await session.submit(command);
  assert.equal(replay.kind === "accepted" && replay.replay, true);
  await sessions.removeCourse(courseFixtureId, "delete", prepared.confirmation);
  await assert.rejects(session.submit(command), SessionNotFoundError);
  await assert.rejects(sessions.open(session.id), SessionNotFoundError);
});

test("an intact course folder copied without its learning root is a foreign owner", async (t) => {
  const f = await fixture(t);
  const original = await f.launch();
  await startAttempt(original);
  await original.close();

  const foreign = await fixture(t);
  await rename(foreign.course, join(foreign.root, "empty-original"));
  await cp(f.course, foreign.course, { recursive: true });
  const copy = await foreign.launch();
  const page = await copy.coursePage(courseFixtureId);
  assert.ok(page);
  assert.equal(page.progressAvailable, false);
  await assert.rejects(
    copy.attemptCourseLesson(courseFixtureId, "c1-l1", page.courseVersion),
    { code: "course-layout" }
  );
  await assert.rejects(prepare(copy, "delete"), { code: "course-layout" });
  await assert.rejects(stat(join(foreign.root, ".course-attempt-root")), {
    code: "ENOENT",
  });
  assert.equal(await treeHash(foreign.course), await treeHash(f.course));
});

test("missing history markers are not regenerated around existing namespaced records", async (t) => {
  const f = await fixture(t);
  const original = await f.launch();
  const attempt = await startAttempt(original);
  await original.close();
  const path = recordPath(f.course, attempt);
  const before = await readFile(path, "utf8");
  const filenames = [
    join(f.course, ".attempt-epoch"),
    join(f.root, ".course-attempt-root"),
  ];
  await Promise.all(
    filenames.map((name, index) =>
      rename(name, join(dirname(f.root), `held-marker-${index}`))
    )
  );

  const sessions = await f.launch();
  const page = await sessions.coursePage(courseFixtureId);
  assert.ok(page);
  assert.equal(page.progressAvailable, false);
  await assert.rejects(sessions.open(attempt.id), { reason: "corrupt-record" });
  await assert.rejects(
    sessions.attemptCourseLesson(courseFixtureId, "c1-l1", page.courseVersion),
    { reason: "corrupt-record" }
  );
  await assert.rejects(prepare(sessions, "reset"), { code: "course-layout" });
  const sibling = await sessions.coursePage(siblingId);
  assert.ok(sibling?.progressAvailable);
  await assert.rejects(
    sessions.attemptCourseLesson(siblingId, "c1-l1", sibling.courseVersion),
    { code: "course-layout" }
  );
  await Promise.all(
    filenames.map((name) => assert.rejects(stat(name), { code: "ENOENT" }))
  );
  assert.equal(await readFile(path, "utf8"), before);
});

test("starting a course cannot adopt a populated learning root without the builder mark", async (t) => {
  const f = await fixture(t);
  await rm(join(f.root, LEARNING_MARKER));
  const sessions = await f.launch();
  const versionBefore = await version(sessions);
  const before = await treeHash(f.root);
  await assert.rejects(
    sessions.attemptCourseLesson(courseFixtureId, "c1-l1", versionBefore),
    missingBuilderMarker
  );
  await assert.rejects(stat(join(f.root, ".course-attempt-root")), {
    code: "ENOENT",
  });
  await assert.rejects(stat(join(f.course, ".attempt-epoch")), {
    code: "ENOENT",
  });
  await assert.rejects(stat(join(f.course, "lessons")), { code: "ENOENT" });
  assert.equal(await treeHash(f.root), before);
});

test("unreadable history cannot authorize initialization, even for a different course", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const ordinary = await sessions.createLearning({
    createId: "unreadable-history",
    mechanics: "choice",
  });
  const path = join(f.root, "lessons", `${ordinary.id}.json`);
  await writeFile(path, "{");
  const before = await treeHash(f.root);

  await assert.rejects(
    sessions.attemptCourseLesson(
      courseFixtureId,
      "c1-l1",
      await version(sessions)
    ),
    { reason: "corrupt-record" }
  );
  assert.equal(await treeHash(f.root), before);
  await assert.rejects(stat(join(f.root, ".course-attempt-root")), {
    code: "ENOENT",
  });
  await assert.rejects(stat(join(f.course, ".attempt-epoch")), {
    code: "ENOENT",
  });
});

async function crashAfterQuarantine(root: string) {
  const worker = spawn(
    process.execPath,
    [
      join(
        import.meta.dirname,
        "../../../scripts/fixtures/course-removal-worker.ts"
      ),
      root,
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  let stderr = "";
  worker.stderr.setEncoding("utf8").on("data", (text: string) => {
    stderr += text;
  });
  const result = await new Promise<NodeJS.Signals | null>((resolve, reject) => {
    worker.once("error", reject);
    worker.once("close", (_code, signal) => resolve(signal));
  });
  assert.equal(result, "SIGKILL", stderr);
}

async function treeHash(path: string): Promise<string> {
  if ((await stat(path)).isFile()) {
    return createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
  }
  const entries = await Promise.all(
    (await readdir(path))
      .sort()
      .map(async (name) => [name, await treeHash(join(path, name))])
  );
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

async function version(sessions: Sessions) {
  const page = await sessions.coursePage(courseFixtureId);
  assert.ok(page, "Expected a built disposable course");
  return page.courseVersion;
}

async function startAttempt(sessions: Sessions, lesson = "c1-l1") {
  const session = await sessions.attemptCourseLesson(
    courseFixtureId,
    lesson,
    await version(sessions)
  );
  assert.ok(session);
  await settled(session);
  return session;
}

async function prepare(sessions: Sessions, action: "reset" | "delete") {
  const result = await sessions.prepareCourseRemoval(
    courseFixtureId,
    action,
    await version(sessions)
  );
  assert.ok(result);
  return result.confirmation;
}

async function claim(sessions: Sessions) {
  const detail = await sessions.courseLesson(courseFixtureId, "c1-l2");
  assert.ok(detail);
  const { build, courseVersion } = detail;
  assert.equal(
    (
      await sessions.setCourseLessonClaim(courseFixtureId, "c1-l2", {
        build,
        claimed: true,
        courseVersion,
      })
    )?.state,
    "claimed"
  );
  return { build, claimed: true, courseVersion } as const;
}

function recordPath(course: string, attempt: Session) {
  return join(course, "lessons", `${attempt.id}.json`);
}

test("reset erases the whole progress lineage, retires streams and rejects old Start, claim and attempt commands", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const before = await version(sessions);
  const attempt = await startAttempt(sessions);
  const seal = await sessions.finishCourseLesson(
    courseFixtureId,
    "c1-l1",
    attempt.id,
    attempt.view().record.revision
  );
  assert.ok(seal);
  const retake = await sessions.retakeCourseLesson(
    courseFixtureId,
    "c1-l1",
    attempt.id
  );
  assert.ok(retake);
  const open = await sessions.open(retake);
  await settled(open);
  const claimInput = await claim(sessions);
  const ordinary = await sessions.createLearning({
    createId: "unrelated",
    mechanics: "choice",
  });
  const retained = [
    join(f.root, "archive"),
    f.sibling,
    join(f.root, "lessons", `${ordinary.id}.json`),
    join(f.course, "build.json"),
    join(f.course, "course.json"),
  ];
  const hashes = await Promise.all(retained.map(treeHash));
  const watch = await open.watch();
  const events = record(watch);
  const token = await prepare(sessions, "reset");
  assert.deepEqual(await Promise.all(retained.map(treeHash)), hashes);
  assert.ok(
    await sessions.courseAttemptResult(courseFixtureId, "c1-l1", attempt.id)
  );

  const done = await sessions.removeCourse(courseFixtureId, "reset", token);
  assert.equal(done.action, "reset");
  assert.notEqual(done.action === "reset" && done.courseVersion, before);
  assert.equal(
    done.action === "reset" && done.courseVersion,
    await version(sessions)
  );
  assert.equal((await events).at(-1)?.type, "session_deleted");
  await assert.rejects(
    open.submit({
      action: { kind: "continue" },
      id: id("course-attempt-start"),
    }),
    SessionNotFoundError
  );
  await assert.rejects(
    open.commandStatus({
      action: { kind: "continue" },
      id: id("course-attempt-start"),
    }),
    SessionNotFoundError
  );
  await assert.rejects(sessions.open(retake), SessionNotFoundError);
  await assert.rejects(stat(join(f.course, "lessons")), { code: "ENOENT" });
  await assert.rejects(stat(join(f.course, "progress.json")), {
    code: "ENOENT",
  });
  assert.deepEqual(await Promise.all(retained.map(treeHash)), hashes);
  await assert.rejects(
    sessions.attemptCourseLesson(courseFixtureId, "c1-l1", before),
    { reason: "stale-course" }
  );
  await assert.rejects(
    sessions.setCourseLessonClaim(courseFixtureId, "c1-l2", claimInput),
    { reason: "stale-course" }
  );

  await sessions.close();
  const restarted = await f.launch();
  const next = await startAttempt(restarted);
  assert.notEqual(next.id, attempt.id);
  assert.notEqual(next.id, retake);
  assert.equal(next.view().record.courseAttempt?.number, 1);
  assert.equal(
    await restarted.courseAttemptResult(courseFixtureId, "c1-l1", attempt.id),
    undefined
  );
  assert.equal(
    await restarted.finishCourseLesson(
      courseFixtureId,
      "c1-l1",
      attempt.id,
      seal.attempt
    ),
    undefined
  );
  assert.equal(
    await restarted.retakeCourseLesson(courseFixtureId, "c1-l1", attempt.id),
    undefined
  );
  await assert.rejects(
    restarted.removeCourse(courseFixtureId, "reset", token),
    { code: "stale-confirmation" }
  );
});

test("Reset without attempt markers keeps the publication and starts a fresh history", async (t) => {
  const cases = [
    { name: "empty course" },
    { name: "legacy history" },
    { cut: "intent", name: "legacy history, recovery from intent" },
    { cut: "cleanup", name: "legacy history, recovery during cleanup" },
    { cut: "epoch", name: "legacy history, recovery after rotation" },
  ] as const;
  for (const trial of cases) {
    // biome-ignore lint/performance/noAwaitInLoops: Each case owns a disposable root and its own restart.
    await t.test(trial.name, async (child) => {
      const f = await fixture(child);
      const anchorPath = join(f.root, ".course-attempt-root");
      const epochPath = join(f.course, ".attempt-epoch");
      const cut = "cut" in trial ? trial.cut : undefined;
      let legacy: ReturnType<typeof learningSessionIdFor> | undefined;
      if (trial.name !== "empty course") {
        // Synthesize the old path-based, unstamped record in a closed fixture.
        const seed = await f.launch();
        const attempt = await startAttempt(seed);
        await seed.close();
        const createId = attemptCreateId(courseFixtureId, "c1-l1", 1);
        legacy = learningSessionIdFor(createId);
        const latest = recordPath(f.course, attempt);
        const saved = JSON.parse(
          (await readFile(latest, "utf8")).replaceAll(attempt.id, legacy)
        );
        saved.createId = createId;
        saved.courseBuild = undefined;
        saved.courseEvidencePolicy = undefined;
        await writeFile(
          join(dirname(latest), `${legacy}.json`),
          JSON.stringify(saved)
        );
        await Promise.all(
          [latest, anchorPath, epochPath].map((path) => rm(path))
        );
      }

      let injected = false;
      const sessions = await f.launch((step) => {
        if (step === cut) {
          injected = true;
          throw new Error("interrupted reset");
        }
      });
      const before = await version(sessions);
      if (legacy) {
        const open = await sessions.open(legacy);
        assert.equal(open.view().record.courseAttempt?.build, undefined);
        assert.equal(open.view().record.courseAttempt?.number, 1);
      }
      await assert.rejects(stat(anchorPath), { code: "ENOENT" });
      await assert.rejects(stat(epochPath), { code: "ENOENT" });
      const retained = [
        join(f.root, "archive"),
        f.sibling,
        join(f.course, "build.json"),
        join(f.course, "course.json"),
      ];
      const hashes = await Promise.all(retained.map(treeHash));
      const confirmation = await prepare(sessions, "reset");
      const resetting = sessions.removeCourse(
        courseFixtureId,
        "reset",
        confirmation
      );
      let resetVersion: string | undefined;
      if (cut) {
        await assert.rejects(resetting, { code: "course-recovery" });
        assert.ok(injected);
      } else {
        const result = await resetting;
        assert.equal(result.action, "reset");
        resetVersion =
          result.action === "reset" ? result.courseVersion : undefined;
      }
      await sessions.close();

      const next = await f.launch();
      const after = await version(next);
      assert.notEqual(after, before);
      if (resetVersion) {
        assert.equal(after, resetVersion);
      }
      const anchor = (await readFile(anchorPath, "utf8")).trim();
      const [phase, scope, slug] = (await readFile(epochPath, "utf8"))
        .trim()
        .split(" ");
      assert.deepEqual(
        [phase, scope, slug],
        ["reset", anchor, courseFixtureId]
      );
      assert.deepEqual(await Promise.all(retained.map(treeHash)), hashes);
      await assert.rejects(stat(join(f.course, "lessons")), { code: "ENOENT" });
      await assert.rejects(
        next.attemptCourseLesson(courseFixtureId, "c1-l1", before),
        { reason: "stale-course" }
      );
      if (legacy) {
        await assert.rejects(next.open(legacy), SessionNotFoundError);
      }
      const fresh = await startAttempt(next);
      assert.notEqual(fresh.id, legacy);
      assert.equal(fresh.view().record.courseAttempt?.number, 1);
    });
  }
});

test("old confirmation refuses new attempts, later saved commands and action swaps", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const empty = await prepare(sessions, "delete");
  await assert.rejects(sessions.removeCourse(courseFixtureId, "reset", empty), {
    code: "stale-confirmation",
  });
  const attempt = await startAttempt(sessions);
  await assert.rejects(
    sessions.removeCourse(courseFixtureId, "delete", empty),
    { code: "stale-confirmation" }
  );
  const token = await prepare(sessions, "reset");
  await sessions.finishCourseLesson(
    courseFixtureId,
    "c1-l1",
    attempt.id,
    attempt.view().record.revision
  );
  const saved = await treeHash(f.course);
  await assert.rejects(sessions.removeCourse(courseFixtureId, "reset", token), {
    code: "stale-confirmation",
  });
  assert.equal(await treeHash(f.course), saved);
});

test("delete removes only the selected course; an identical replacement refuses page and confirmation replays", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const prior = await startAttempt(sessions);
  const seen = await version(sessions);
  const token = await prepare(sessions, "delete");
  const stale = await prepare(sessions, "reset");
  const keep = [f.sibling, join(f.root, "archive")];
  const before = await Promise.all(keep.map(treeHash));
  assert.deepEqual(
    await sessions.removeCourse(courseFixtureId, "delete", token),
    { action: "delete" }
  );
  await assert.rejects(stat(f.course), { code: "ENOENT" });
  assert.equal(await sessions.coursePage(courseFixtureId), undefined);
  assert.deepEqual(await Promise.all(keep.map(treeHash)), before);

  await withBuildLock(f.root, () =>
    cp(courseFixtureDirectory, f.course, { recursive: true })
  );
  assert.notEqual(await version(sessions), seen);
  await assert.rejects(
    sessions.prepareCourseRemoval(courseFixtureId, "delete", seen),
    { reason: "stale-course" }
  );
  await assert.rejects(sessions.removeCourse(courseFixtureId, "reset", stale), {
    code: "stale-confirmation",
  });
  await assert.rejects(
    sessions.attemptCourseLesson(courseFixtureId, "c1-l1", seen),
    { reason: "stale-course" }
  );
  assert.notEqual((await startAttempt(sessions)).id, prior.id);
});

// These bytes are one offline `buildAll` run with faux models, produced by the
// builder's own chapter and joining writers. Keep the fixture in the shape the
// builder wrote it rather than hand-writing a simplified run file.
const courseRunArtifacts = join(import.meta.dirname, "fixtures", "course-runs");

async function copyBuilderRuns(course: string): Promise<string[]> {
  const names = (await readdir(courseRunArtifacts))
    .filter((name) => name.endsWith(".json"))
    .sort();
  assert.ok(names.some((name) => name.startsWith("chapter-")));
  assert.ok(names.some((name) => name.startsWith("join-")));
  await Promise.all(
    names.map((name) => cp(join(courseRunArtifacts, name), join(course, name)))
  );
  return names;
}

test("builder chapter and join run transcripts survive Reset, and Delete removes only their course", async (t) => {
  const f = await fixture(t);
  const runs = await copyBuilderRuns(f.course);
  const chapter = runs.find((name) => name.startsWith("chapter-"));
  const joining = runs.find((name) => name.startsWith("join-"));
  assert.ok(chapter);
  assert.ok(joining);
  const temps = [
    [
      `chapter-2-${randomUUID()}.json.${randomUUID()}.tmp`,
      await readFile(join(f.course, chapter)),
    ],
    [
      `join-${randomUUID()}.json.${randomUUID()}.tmp`,
      await readFile(join(f.course, joining)),
    ],
  ] as const;
  await Promise.all(
    temps.map(([name, bytes]) => writeFile(join(f.course, name), bytes))
  );
  const sessions = await f.launch();
  const attempt = await startAttempt(sessions);
  const retained = [f.sibling, join(f.root, "archive")];
  const retainedHashes = await Promise.all(retained.map(treeHash));
  const artifacts = [...runs, ...temps.map(([name]) => name)].sort();
  const artifactHashes = await Promise.all(
    artifacts.map((name) => treeHash(join(f.course, name)))
  );

  const reset = await prepare(sessions, "reset");
  await assert.rejects(stat(join(f.root, ".course-removal.json")), {
    code: "ENOENT",
  });
  assert.deepEqual(
    await Promise.all(artifacts.map((name) => treeHash(join(f.course, name)))),
    artifactHashes
  );
  const removed = await sessions.removeCourse(courseFixtureId, "reset", reset);
  assert.equal(removed.action, "reset");
  assert.equal(
    await sessions.courseAttemptResult(courseFixtureId, "c1-l1", attempt.id),
    undefined
  );
  assert.deepEqual(
    await Promise.all(artifacts.map((name) => treeHash(join(f.course, name)))),
    artifactHashes
  );
  assert.deepEqual(await Promise.all(retained.map(treeHash)), retainedHashes);

  const deletion = await prepare(sessions, "delete");
  assert.deepEqual(
    await sessions.removeCourse(courseFixtureId, "delete", deletion),
    { action: "delete" }
  );
  await assert.rejects(stat(f.course), { code: "ENOENT" });
  assert.deepEqual(await Promise.all(retained.map(treeHash)), retainedHashes);
  await assert.rejects(stat(join(f.root, ".course-removal.json")), {
    code: "ENOENT",
  });
});

test("near-miss chapter and join run names fail closed without touching siblings or the archive", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  await startAttempt(sessions);
  const retained = [f.sibling, join(f.root, "archive")];
  const retainedHashes = await Promise.all(retained.map(treeHash));
  const seen = await version(sessions);
  const runId = randomUUID();
  const compact = runId.replaceAll("-", "");
  const cases = [
    `chapter-0-${runId}.json`,
    `chapter-01-${runId}.json`,
    `chapter-1-${compact}.json`,
    `chapter-1-${runId.toUpperCase()}.json`,
    `chapter-1-${runId}.md`,
    `chapter-1-${runId}.json.bak`,
    `join-${compact}.json`,
    `join-${runId.toUpperCase()}.json`,
    `join-${runId}.json.tmp`,
    `join-${runId}.json.${compact}.tmp`,
  ];
  for (const name of cases) {
    const path = join(f.course, name);
    // biome-ignore lint/performance/noAwaitInLoops: Each near miss must be observed alone before the next file.
    await writeFile(path, "{}");
    try {
      await assert.rejects(
        sessions.prepareCourseRemoval(courseFixtureId, "reset", seen),
        { code: "course-layout" }
      );
    } finally {
      await rm(path);
    }
  }
  assert.deepEqual(await Promise.all(retained.map(treeHash)), retainedHashes);
  await assert.rejects(stat(join(f.root, ".course-removal.json")), {
    code: "ENOENT",
  });
  assert.ok(await prepare(sessions, "delete"));
});

test("first Start, later Start, Carry On and Take Again work while an unrelated build holds the real lock", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const seen = await version(sessions);
  await assert.rejects(stat(join(f.root, ".course-attempt-root")), {
    code: "ENOENT",
  });

  // Own the same lock as a long-running build, without running its model.
  await withBuildLock(f.root, async () => {
    const before = await treeHash(f.sibling);
    const first = await startAttempt(sessions);
    assert.equal(await version(sessions), seen);
    assert.equal(
      (await sessions.attemptCourseLesson(courseFixtureId, "c1-l1", seen))?.id,
      first.id
    );
    const other = await startAttempt(sessions, "c1-l2");
    assert.notEqual(other.id, first.id);
    const sealed = await sessions.finishCourseLesson(
      courseFixtureId,
      "c1-l1",
      first.id,
      first.view().record.revision
    );
    assert.ok(sealed);
    const retake = await sessions.retakeCourseLesson(
      courseFixtureId,
      "c1-l1",
      first.id
    );
    assert.ok(retake);
    const successor = await sessions.open(retake);
    await settled(successor);
    assert.equal(successor.view().record.courseAttempt?.number, 2);
    assert.deepEqual(
      successor.view().record.lesson,
      first.view().record.lesson
    );
    assert.equal(await treeHash(f.sibling), before);
  });
});

test("first Start revalidates the selected publication and physical owner after the bootstrap scan", async (t) => {
  for (const change of [
    "in-place publication",
    "identical replacement",
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each race uses its own test-scoped fs mock and root.
    await t.test(change, { timeout: 10_000 }, async (child) => {
      const f = await fixture(child);
      const sessions = await f.launch();
      const other = await sessions.createLearning({
        createId: "pause-at-bootstrap",
        mechanics: "choice",
      });
      const path = join(f.root, "lessons", `${other.id}.json`);
      const seen = await version(sessions);
      const scanning = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      const originalRead = fsp.readFile;
      const read = child.mock.method(
        fsp,
        "readFile",
        async (...args: Parameters<typeof originalRead>) => {
          if (args[0] === path) {
            scanning.resolve();
            await resume.promise;
          }
          return originalRead(...args);
        }
      );
      syncBuiltinESMExports();
      const starting = sessions.attemptCourseLesson(
        courseFixtureId,
        "c1-l1",
        seen
      );
      const refused = assert.rejects(
        starting,
        change === "in-place publication"
          ? { reason: "stale-course" }
          : { code: "stale-course" }
      );
      try {
        await Promise.race([
          scanning.promise,
          starting.then(() =>
            assert.fail("Start did not reach the bootstrap scan")
          ),
        ]);
        await withBuildLock(f.root, async () => {
          if (change === "in-place publication") {
            const manifest = join(f.course, "course.json");
            const amended = JSON.parse(await readFile(manifest, "utf8"));
            amended.at = "2000-01-01T00:00:00.000Z";
            const temp = `${manifest}.temp`;
            await writeFile(temp, JSON.stringify(amended));
            await rename(temp, manifest);
          } else {
            await rename(f.course, join(f.root, "old-owner"));
            await cp(courseFixtureDirectory, f.course, { recursive: true });
          }
        });
      } finally {
        resume.resolve();
        read.mock.restore();
        syncBuiltinESMExports();
        await refused;
      }
      await assert.rejects(stat(join(f.course, ".attempt-epoch")), {
        code: "ENOENT",
      });
      await assert.rejects(stat(join(f.course, "lessons")), { code: "ENOENT" });
      assert.notEqual(await version(sessions), seen);
      await assert.rejects(
        sessions.attemptCourseLesson(courseFixtureId, "c1-l1", seen),
        { reason: "stale-course" }
      );
      assert.equal(
        (await startAttempt(sessions)).view().record.courseAttempt?.number,
        1
      );
    });
  }
});

test("an in-place publication after the final check does not restamp the saved packet", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const detail = await sessions.courseLesson(courseFixtureId, "c1-l1");
  assert.ok(detail);
  const originalRename = fsp.rename;
  let published = false;
  const replace = t.mock.method(
    fsp,
    "rename",
    async (...args: Parameters<typeof originalRename>) => {
      if (
        !published &&
        typeof args[1] === "string" &&
        dirname(args[1]) === join(f.course, "lessons")
      ) {
        await withBuildLock(f.root, async () => {
          const path = join(f.course, "course.json");
          const amended = JSON.parse(await readFile(path, "utf8"));
          amended.at = "2000-01-02T00:00:00.000Z";
          amended.lessons[0].checked.lesson.title.text =
            "New publication title";
          const temp = `${path}.temp`;
          await writeFile(temp, JSON.stringify(amended));
          await originalRename(temp, path);
          published = true;
        });
      }
      return originalRename(...args);
    }
  );
  syncBuiltinESMExports();
  try {
    const first = await sessions.attemptCourseLesson(
      courseFixtureId,
      "c1-l1",
      detail.courseVersion
    );
    assert.ok(first);
    await settled(first);
    assert.ok(published);
    const { record: saved } = first.view();
    assert.ok(saved.courseAttempt?.build?.endsWith(`:${detail.build}`));
    assert.equal(saved.lesson?.title, detail.title.text);
    const current = await sessions.courseLesson(courseFixtureId, "c1-l1");
    assert.ok(current);
    assert.equal(current.title.text, "New publication title");
    assert.notEqual(current.courseVersion, detail.courseVersion);
    const carry = await sessions.attemptCourseLesson(
      courseFixtureId,
      "c1-l1",
      current.courseVersion
    );
    assert.equal(carry?.id, first.id);
    assert.deepEqual(carry?.view().record.lesson, saved.lesson);
  } finally {
    replace.mock.restore();
    syncBuiltinESMExports();
  }
});

test("an admitted Start and the official external builder lock both refuse concurrent removal", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const seen = await version(sessions);
  const token = await prepare(sessions, "delete");
  const starting = sessions.attemptCourseLesson(courseFixtureId, "c1-l1", seen);
  await assert.rejects(
    sessions.removeCourse(courseFixtureId, "delete", token),
    { code: "course-busy" }
  );
  assert.ok(await starting);
  await settled((await starting) as Session);
  await withBuildLock(f.root, async () => {
    await assert.rejects(
      sessions.prepareCourseRemoval(courseFixtureId, "delete", seen),
      { code: "course-busy" }
    );
    await assert.rejects(
      sessions.removeCourse(courseFixtureId, "delete", token),
      { code: "course-busy" }
    );
  });
  assert.ok(await sessions.coursePage(courseFixtureId));
});

test("an active tutor turn cannot be interrupted by either destruction command", async (t) => {
  const f = await fixture(t);
  const hold = Promise.withResolvers<void>();
  const sessions = await f.launch(undefined, hold.promise);
  const seen = await version(sessions);
  const token = await prepare(sessions, "delete");
  const attempt = await sessions.attemptCourseLesson(
    courseFixtureId,
    "c1-l1",
    seen
  );
  assert.ok(attempt);
  try {
    await assert.rejects(
      sessions.prepareCourseRemoval(courseFixtureId, "reset", seen),
      { code: "course-busy" }
    );
    await assert.rejects(
      sessions.removeCourse(courseFixtureId, "delete", token),
      { code: "course-busy" }
    );
  } finally {
    hold.resolve();
  }
  await settled(attempt);
  assert.ok(await sessions.open(attempt.id));
});

test("an expired or cross-course confirmation cannot run", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const target = await treeHash(f.course);
  const sibling = await treeHash(f.sibling);
  const token = await prepare(sessions, "delete");
  await assert.rejects(sessions.removeCourse(siblingId, "delete", token), {
    code: "stale-confirmation",
  });
  const expired = performance.now() + 5 * 60_000 + 1;
  t.mock.method(performance, "now", () => expired);
  await assert.rejects(
    sessions.removeCourse(courseFixtureId, "delete", token),
    { code: "stale-confirmation" }
  );
  assert.equal(await treeHash(f.course), target);
  assert.equal(await treeHash(f.sibling), sibling);
});

test("a missing manifest cannot authorize creation or cross-generation replay", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const old = await version(sessions);
  const original = await startAttempt(sessions);
  const manifest = join(f.course, "course.json");
  const bytes = await readFile(manifest);
  await rename(manifest, join(f.root, "held-manifest"));
  assert.equal(
    (await sessions.attemptCourseLesson(courseFixtureId, "c1-l1", old))?.id,
    original.id
  );
  await writeFile(manifest, bytes);
  await sessions.removeCourse(
    courseFixtureId,
    "reset",
    await prepare(sessions, "reset")
  );
  const current = await version(sessions);
  const fresh = await startAttempt(sessions);
  await writeFile(manifest, "not JSON");
  assert.equal(
    await sessions.attemptCourseLesson(courseFixtureId, "c1-l1", current),
    undefined
  );
  await rename(manifest, join(f.root, "bad-manifest"));
  await assert.rejects(
    sessions.attemptCourseLesson(courseFixtureId, "c1-l1", old),
    { reason: "stale-course" }
  );
  assert.equal(
    (await sessions.attemptCourseLesson(courseFixtureId, "c1-l1", current))?.id,
    fresh.id
  );
  assert.equal(
    await sessions.attemptCourseLesson(courseFixtureId, "c1-l2", current),
    undefined
  );
});

test("unknown, linked, moved or duplicate entries fail closed before any commit", async (t) => {
  for (const mutation of [
    "nested",
    "symlink",
    "hardlink",
    "moved",
    "duplicate",
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each damage case has a new disposable course and lease.
    await t.test(mutation, async (child) => {
      const f = await fixture(child);
      const sessions = await f.launch();
      const attempt = await startAttempt(sessions);
      const path = recordPath(f.course, attempt);
      const standalone = join(f.root, "lessons");
      await mkdir(standalone);
      switch (mutation) {
        case "nested":
          await mkdir(join(f.course, "chapters", "unrecognised"), {
            recursive: true,
          });
          break;
        case "symlink":
          await symlink(join(f.root, "archive"), join(f.course, "chapters"));
          break;
        case "hardlink":
          await link(
            join(f.sibling, "build.json"),
            join(f.course, "course.md")
          );
          break;
        case "moved":
          await rename(path, join(standalone, `${attempt.id}.json`));
          break;
        case "duplicate":
          await cp(path, join(standalone, `${attempt.id}.json`));
          break;
        default:
          assert.fail(mutation);
      }
      const before = await Promise.all([
        treeHash(f.sibling),
        treeHash(join(f.root, "archive")),
      ]);
      for (const action of ["delete", "reset"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: Both commands must refuse the same damage.
        await assert.rejects(
          sessions.prepareCourseRemoval(
            courseFixtureId,
            action,
            await version(sessions)
          ),
          { code: "course-layout" }
        );
      }
      assert.deepEqual(
        await Promise.all([
          treeHash(f.sibling),
          treeHash(join(f.root, "archive")),
        ]),
        before
      );
      await assert.rejects(stat(join(f.root, ".course-removal.json")), {
        code: "ENOENT",
      });
    });
  }
});

test("an enrolled course Review item refuses both commands without modifying Review", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const attempt = await startAttempt(sessions);
  const q = attempt
    .view()
    .record.questions.find((state) => state.kind === "pending");
  assert.ok(q, "Fixture must actually publish a choice question.");
  await send(attempt, "answer-for-review", answer(q.entry.id, ["gravity"]));
  const confirmation = await prepare(sessions, "reset");
  const outcome = await sessions.review({
    id: "save-course-review",
    kind: "enroll",
    questionId: q.entry.id,
    sessionId: attempt.id,
  });
  assert.equal(outcome.kind, "item");
  const review = join(f.root, "review", "progress.json");
  const saved = await treeHash(review);
  await assert.rejects(
    sessions.removeCourse(courseFixtureId, "reset", confirmation),
    { code: "course-referenced" }
  );
  await assert.rejects(prepare(sessions, "reset"), {
    code: "course-referenced",
  });
  await assert.rejects(prepare(sessions, "delete"), {
    code: "course-referenced",
  });
  assert.equal(await treeHash(review), saved);
});

test("a saved practice snapshot referencing the course refuses both commands and remains readable", async (t) => {
  const f = await fixture(t);
  let sessions = await f.launch();
  const attempt = await startAttempt(sessions);
  // Seed the existing version-2 practice snapshot shape. It is a separate record,
  // not evidence that the synthetic tutor completed a teaching plan.
  const other = await sessions.createLearning({
    createId: "practice-from-target",
    mechanics: "choice",
  });
  await sessions.close();
  const path = join(f.root, "lessons", `${other.id}.json`);
  const seed = JSON.parse(await readFile(path, "utf8"));
  seed.kind = "practice";
  seed.probePolicy = undefined;
  seed.probeConclusionPolicy = undefined;
  seed.probeSessionPolicy = undefined;
  seed.practice = {
    assessment: "{}",
    edges: [],
    nodes: [{ id: "one", title: "One concept" }],
    source: attempt.id,
    taught: "",
    title: "Fixture",
  };
  await writeFile(path, JSON.stringify(seed));
  sessions = await f.launch();
  assert.equal(
    (await sessions.open(other.id)).view().record.practice?.source,
    attempt.id
  );
  const saved = await treeHash(path);
  await assert.rejects(prepare(sessions, "reset"), {
    code: "course-referenced",
  });
  await assert.rejects(prepare(sessions, "delete"), {
    code: "course-referenced",
  });
  assert.equal(await treeHash(path), saved);
});

test("a killed backend releases its lease; an independent builder may republish the slug before recovery", async (t) => {
  const f = await fixture(t);
  const sessions = await f.launch();
  const original = await startAttempt(sessions);
  const seen = await version(sessions);
  await sessions.close();
  const retained = [f.sibling, join(f.root, "archive")];
  const hashes = await Promise.all(retained.map(treeHash));
  await crashAfterQuarantine(f.root);
  assert.ok(
    await stat(join(f.root, "build.lock")),
    "The child never executed lock cleanup"
  );
  await assert.rejects(stat(f.course), { code: "ENOENT" });
  // Uses the real stale-PID lock recovery, not a fixture unlinked lock.
  await withBuildLock(f.root, () =>
    cp(courseFixtureDirectory, f.course, { recursive: true })
  );
  const restarted = await f.launch();
  assert.notEqual(await version(restarted), seen);
  await assert.rejects(restarted.open(original.id), SessionNotFoundError);
  assert.equal(
    await treeHash(f.course),
    await treeHash(courseFixtureDirectory)
  );
  assert.deepEqual(await Promise.all(retained.map(treeHash)), hashes);
  assert.ok(
    !(await readdir(f.courses)).some((name) => name.startsWith(".removed-"))
  );
  await assert.rejects(stat(join(f.root, ".course-removal.json")), {
    code: "ENOENT",
  });
});

test("restart reconciles intent, quarantine, halfway cleanup and lost replies without touching replacements or neighbours", async (t) => {
  const cuts = [
    ["reset", "intent"],
    ["reset", "cleanup"],
    ["reset", "epoch"],
    ["reset", "complete"],
    ["delete", "intent"],
    ["delete", "quarantined"],
    ["delete", "cleanup"],
    ["delete", "complete"],
  ] as const;
  for (const [action, cut] of cuts) {
    // biome-ignore lint/performance/noAwaitInLoops: Each injected fault has a separate disk, lock and restart.
    await t.test(`${action} at ${cut}`, async (child) => {
      const f = await fixture(child);
      let injected = false;
      const sessions = await f.launch((step) => {
        if (step === cut && !injected) {
          injected = true;
          throw new Error("interrupted before reply");
        }
      });
      const attempt = await startAttempt(sessions);
      await claim(sessions);
      const keep = [f.sibling, join(f.root, "archive")];
      const hashes = await Promise.all(keep.map(treeHash));
      const prior = await treeHash(f.course);
      const old = await version(sessions);
      const confirmation = await prepare(sessions, action);
      await assert.rejects(
        sessions.removeCourse(courseFixtureId, action, confirmation),
        { code: "course-recovery" }
      );
      assert.ok(injected);
      await assert.rejects(sessions.coursePage(courseFixtureId), {
        code: "course-recovery",
      });
      await sessions.close();
      if (cut !== "complete") {
        const store = await openStore(f.labs, f.root);
        try {
          assert.equal(store.courseRemovalPending, true);
          await assert.rejects(
            store.readCourseHistory(courseFixtureId, "c1-l1"),
            { code: "course-recovery" }
          );
        } finally {
          await store.close();
        }
      }
      const replaced = action === "delete" && cut !== "intent";
      if (replaced) {
        await withBuildLock(f.root, () =>
          cp(courseFixtureDirectory, f.course, { recursive: true })
        );
      }
      const next = await f.launch();
      const alive = await next.coursePage(courseFixtureId);
      assert.ok(alive);
      if (action === "delete" && cut === "intent") {
        assert.equal(alive.courseVersion, old, "Delete did not reach rename");
        assert.equal(await treeHash(f.course), prior);
        assert.equal((await next.open(attempt.id)).id, attempt.id);
      } else {
        assert.notEqual(alive.courseVersion, old);
        assert.equal(
          alive.lessons.find((lesson) => lesson.id === "c1-l1")?.state,
          "not-started"
        );
        assert.equal(
          alive.lessons.find((lesson) => lesson.id === "c1-l2")?.state,
          "not-started"
        );
        await assert.rejects(next.open(attempt.id), SessionNotFoundError);
        if (replaced) {
          assert.equal(
            await treeHash(f.course),
            await treeHash(courseFixtureDirectory)
          );
        }
      }
      assert.deepEqual(await Promise.all(keep.map(treeHash)), hashes);
      await assert.rejects(stat(join(f.root, ".course-removal.json")), {
        code: "ENOENT",
      });
      assert.ok(
        !(await readdir(f.courses)).some((name) => name.startsWith(".removed-"))
      );
      await assert.rejects(
        next.removeCourse(courseFixtureId, action, confirmation),
        { code: "stale-confirmation" }
      );
    });
  }
});
