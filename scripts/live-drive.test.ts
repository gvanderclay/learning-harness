import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { defaultAppPaths } from "@learning-harness/storage";
import {
  courseFixtureDirectory,
  courseFixtureId,
} from "./fixtures/course-fixture.ts";

const execute = promisify(execFile);
const root = resolve(import.meta.dirname, "..");
const patterns = {
  abort: /Abort accepted/u,
  alreadyRunning: /already running/u,
  answer: /answer accepted/u,
  choice: /Session created.*choice/u,
  continued: /continue accepted/u,
  ended: /Turn ended/u,
  layoutError: /LH_CONTEXT_LAYOUT.*event-anchored.*legacy/u,
  learner: /learner.*understand cache misses/u,
  lesson: /Course lesson started/u,
  message: /message accepted.*command=/u,
  noPending: /No pending question/u,
  noSession: /No session.*new/u,
  pending: /question ask.*PENDING/u,
  phaseEnd: /Turn ended.*phase=probe/u,
  question: /question ask.*What should we explore/u,
  recall: /Session created.*recall/u,
  recovery: /phase=probe.*recovery=none/u,
  restarted: /Backend started/u,
  started: /Backend started.*pid=/u,
  stopped: /Backend stopped/u,
  toolCall: /Tool call ls/u,
  toolResult: /Tool result ls/u,
};

test("headless live-drive survives command exit and drives the real backend offline", {
  timeout: 30_000,
}, async (t) => {
  await mkdir(join(root, ".scratch/tmp"), { recursive: true });
  const directory = await mkdtemp(join(root, ".scratch/tmp/live-drive-"));
  const command = async (...args: string[]) => {
    const { stdout } = await execute(
      process.execPath,
      [
        join(import.meta.dirname, "fixtures/live-drive-command.ts"),
        directory,
        ...args,
      ],
      {
        env: {
          ...process.env,
          LH_ALLOWED_FOLDERS_FILE: "must-not-use",
          OPENAI_API_KEY: "must-not-cross",
        },
        timeout: 10_000,
      }
    );
    return stdout;
  };
  t.after(async () => {
    await command("stop").catch(() => undefined);
    await rm(directory, { force: true, recursive: true });
  });
  assert.match(await command("start"), patterns.started);
  await assert.rejects(command("show"), patterns.noSession);
  const state = JSON.parse(
    await readFile(join(directory, "state.json"), "utf8")
  );
  assert.ok(state.port > 0);
  assert.ok(state.pid > 0);
  assert.ok(state.supervisorPid > 0);
  assert.ok(!state.token.includes("must-not-cross"));
  assert.equal(
    (await stat(join(directory, "state.json"))).mode % 0o1000,
    0o600
  );
  assert.equal((await stat(directory)).mode % 0o1000, 0o700);
  await assert.rejects(command("start"), patterns.alreadyRunning);
  assert.match(await command("new"), patterns.choice);
  const message = join(directory, "goal.txt");
  await writeFile(message, "I want to understand cache misses.\n");
  assert.match(await command("say", message), patterns.message);
  const waited = await command("wait", "5");
  assert.match(waited, patterns.phaseEnd);
  assert.match(waited, patterns.toolCall);
  assert.match(waited, patterns.toolResult);
  assert.match(waited, patterns.question);
  assert.ok(!waited.includes("text_delta"));
  const shown = await command("show", "4");
  assert.match(shown, patterns.recovery);
  assert.match(shown, patterns.learner);
  assert.match(shown, patterns.pending);
  const recordState = JSON.parse(
    await readFile(join(directory, "state.json"), "utf8")
  );
  const record = JSON.parse(
    await readFile(
      join(directory, "learning/lessons", `${recordState.sessionId}.json`),
      "utf8"
    )
  );
  assert.equal(record.mechanics, "choice");
  const child = JSON.parse(
    await readFile(join(directory, "child.json"), "utf8")
  );
  assert.equal(child.pid, state.pid);
  assert.equal(
    child.credentialsFile,
    defaultAppPaths(homedir()).credentialsFile
  );
  assert.equal(child.environment.OPENAI_API_KEY, undefined);
  assert.equal(child.environment.LH_ALLOWED_FOLDERS_FILE, undefined);
  assert.equal(child.foldersFile, join(directory, "allowed-folders.json"));
  assert.equal(child.modelsFile, join(directory, "models.json"));
  assert.equal(child.modelOverride, undefined);
  assert.equal(child.labsDirectory, join(directory, "labs"));
  assert.equal(child.learningDirectory, join(directory, "learning"));
  assert.notEqual(child.learningDirectory, join(homedir(), ".learningharness"));
  assert.equal(
    await readFile(
      join(child.learningDirectory, ".course-builder-root"),
      "utf8"
    ),
    "learning-harness course builder v1\n"
  );
  assert.equal((await stat(child.learningDirectory)).mode % 0o1000, 0o700);
  assert.equal(child.debugCaptureDirectory, join(directory, "debug"));
  assert.deepEqual(JSON.parse(await readFile(child.foldersFile, "utf8")), {
    folders: [],
  });
  const answer = join(directory, "answer.json");
  await writeFile(
    answer,
    JSON.stringify({ kind: "submit", text: "Cache misses." })
  );
  assert.match(await command("answer", answer), patterns.answer);
  assert.match(await command("wait", "5"), patterns.ended);
  assert.match(await command("continue"), patterns.continued);
  assert.match(await command("wait", "5"), patterns.ended);
  assert.match(await command("abort"), patterns.abort);
  await assert.rejects(command("answer", answer), patterns.noPending);
  assert.match(await command("new", "recall"), patterns.recall);
  const courses = join(directory, "learning", "courses");
  const fixture = join(courses, courseFixtureId);
  await mkdir(courses);
  await Promise.all([
    cp(courseFixtureDirectory, fixture, { recursive: true }),
    cp(
      join(courseFixtureDirectory, "../../archive"),
      join(directory, "learning", "archive"),
      { recursive: true }
    ),
  ]);
  assert.match(
    await command("lesson", `${courseFixtureId}/c1-l1`),
    patterns.lesson
  );
  const lessonState = JSON.parse(
    await readFile(join(directory, "state.json"), "utf8")
  );
  const attempt = JSON.parse(
    await readFile(
      join(fixture, "lessons", `${lessonState.sessionId}.json`),
      "utf8"
    )
  );
  assert.equal(attempt.entries[0].origin, "lesson-material");
  assert.equal(
    JSON.parse(attempt.entries[0].message.content).course,
    courseFixtureId
  );
  assert.match(await command("stop"), patterns.stopped);
  assert.throws(() => process.kill(state.pid, 0), { code: "ESRCH" });
  assert.throws(() => process.kill(child.pid, 0), { code: "ESRCH" });
  assert.throws(() => process.kill(state.supervisorPid, 0), { code: "ESRCH" });
  await assert.rejects(readFile(join(directory, "state.json")), {
    code: "ENOENT",
  });
  assert.match(
    await command("start", "mistral/mistral-medium-latest"),
    patterns.restarted
  );
  const overridden = JSON.parse(
    await readFile(join(directory, "child.json"), "utf8")
  );
  assert.deepEqual(overridden.modelOverride, {
    id: "mistral-medium-latest",
    provider: "mistral",
  });
  assert.equal(overridden.modelsFile, join(directory, "models.json"));
  assert.match(await command("stop"), patterns.stopped);
});

test("the launcher defaults new sessions to event-anchored and accepts an explicit legacy rollback", {
  timeout: 30_000,
}, async (t) => {
  await mkdir(join(root, ".scratch/tmp"), { recursive: true });
  const directory = await mkdtemp(
    join(root, ".scratch/tmp/live-drive-layout-")
  );
  const command = async (environment: NodeJS.ProcessEnv, ...args: string[]) => {
    const { stdout } = await execute(
      process.execPath,
      [
        join(import.meta.dirname, "fixtures/live-drive-command.ts"),
        directory,
        ...args,
      ],
      { env: { ...process.env, ...environment }, timeout: 10_000 }
    );
    return stdout;
  };
  const layout = async () =>
    JSON.parse(await readFile(join(directory, "child.json"), "utf8"))
      .contextLayout;
  t.after(async () => {
    await command({}, "stop").catch(() => undefined);
    await rm(directory, { force: true, recursive: true });
  });
  assert.match(
    await command({ LH_CONTEXT_LAYOUT: "event-anchored" }, "start"),
    patterns.started
  );
  assert.equal(await layout(), "event-anchored");
  assert.match(await command({}, "stop"), patterns.stopped);
  assert.match(
    await command({ LH_CONTEXT_LAYOUT: "legacy" }, "start"),
    patterns.started
  );
  assert.equal(await layout(), undefined);
  assert.match(await command({}, "stop"), patterns.stopped);
  assert.match(
    await command({ LH_CONTEXT_LAYOUT: undefined }, "start"),
    patterns.started
  );
  assert.equal(await layout(), "event-anchored");
  assert.match(await command({}, "new"), patterns.choice);
  const state = JSON.parse(
    await readFile(join(directory, "state.json"), "utf8")
  );
  const saved = JSON.parse(
    await readFile(
      join(directory, "learning/lessons", `${state.sessionId}.json`),
      "utf8"
    )
  );
  assert.deepEqual(saved.contextLayout, { kind: "event-anchored", version: 1 });
  assert.match(await command({}, "stop"), patterns.stopped);
  assert.match(
    await command({ LH_CONTEXT_LAYOUT: "" }, "start"),
    patterns.started
  );
  assert.equal(await layout(), "event-anchored");
  assert.match(await command({}, "stop"), patterns.stopped);
  await assert.rejects(
    command({ LH_CONTEXT_LAYOUT: "bogus" }, "start"),
    patterns.layoutError
  );
  await assert.rejects(readFile(join(directory, "state.json")), {
    code: "ENOENT",
  });
});
