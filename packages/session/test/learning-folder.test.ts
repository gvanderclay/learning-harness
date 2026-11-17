import assert from "node:assert/strict";
import {
  mkdir,
  readdir,
  readFile,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { learningSessionIdFor } from "@learning-harness/record";
import {
  askArgs,
  labsDirectory,
  promptsDirectory,
  send,
  startSessions,
} from "./support.ts";

const leaseHeld = /Another backend holds the session store/u;

test("a typed-goal question and answer save only in learning; deleting it leaves the old labs store untouched", async (t) => {
  const labs = await labsDirectory(t);
  const learning = join(labs, "../learning");
  const oldId = learningSessionIdFor("old-lesson");
  const oldDirectory = join(labs, ".learning-harness/sessions");
  await mkdir(oldDirectory, { recursive: true });
  const oldPath = join(oldDirectory, `${oldId}.json`);
  const oldText = JSON.stringify({
    commands: [],
    createdAt: 1,
    createId: "old-lesson",
    entries: [],
    id: oldId,
    kind: "learning",
    mechanics: "choice",
    revision: 1,
    turn: { kind: "none" },
    updatedAt: 1,
    version: 2,
  });
  await writeFile(oldPath, oldText);
  const oldProgress = join(labs, ".learning-harness/progress.json");
  await writeFile(oldProgress, "private old inbox\n");
  const before = await readdir(labs);
  const scripted = faux([
    fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(
      fauxToolCall("ask_user_question", {
        ...askArgs,
        question: "What should we examine next?",
      }),
      { stopReason: "toolUse" }
    ),
  ]);
  const sessions = await startSessions({
    labsDirectory: labs,
    learningDirectory: learning,
    models: scripted.runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  assert.deepEqual(await sessions.listLearning(), {
    learningSessions: [],
    unavailableLearningSessions: 0,
  });
  await assert.rejects(sessions.open(oldId));
  const session = await sessions.createLearning({
    createId: "new-lesson",
    mechanics: "choice",
  });
  assert.equal(
    (
      await send(session, "goal", {
        kind: "message",
        text: "Understand a new idea",
      })
    ).kind,
    "accepted"
  );
  const pending = session
    .view()
    .record.questions.find((q) => q.kind === "pending");
  assert.ok(pending);
  assert.equal(pending.entry.face.kind, "ask");
  assert.ok("options" in pending.entry.face);
  const [option] = pending.entry.face.options;
  assert.ok(option);
  assert.equal(
    (
      await send(session, "answer", {
        answer: {
          kind: "submit",
          values: [option.value],
        },
        kind: "answer",
        question: pending.entry.id,
      })
    ).kind,
    "accepted"
  );
  assert.equal(scripted.remainingResponses(), 0);
  const path = join(learning, "lessons", `${session.id}.json`);
  assert.equal((await stat(path)).mode % 0o1000, 0o600);
  assert.deepEqual(await readdir(join(learning, "lessons")), [
    `${session.id}.json`,
  ]);
  assert.equal((await sessions.listLearning()).learningSessions.length, 1);
  await sessions.delete(session.id);
  assert.equal(await readFile(oldPath, "utf8"), oldText);
  assert.equal(await readFile(oldProgress, "utf8"), "private old inbox\n");
  assert.deepEqual(await readdir(labs), before);
});

test("Start scope follows the canonical learning folder, not the shared labs folder", async (t) => {
  const labs = await labsDirectory(t);
  const learning = join(labs, "../learning");
  const otherLearning = join(labs, "../other-learning");
  await mkdir(otherLearning);
  const options = {
    labsDirectory: labs,
    models: faux([]).runtime,
    promptsDirectory,
  };
  const first = await startSessions({
    ...options,
    learningDirectory: learning,
  });
  const second = await startSessions({
    ...options,
    learningDirectory: otherLearning,
  });
  t.after(() => Promise.all([first.close(), second.close()]));
  assert.notEqual(first.storeId, second.storeId);
  await assert.rejects(
    startSessions({ ...options, learningDirectory: learning }),
    leaseHeld
  );
  const scope = first.storeId;
  await first.close();
  const alias = join(labs, "../learning-alias");
  await symlink(learning, alias);
  const reopened = await startSessions({
    ...options,
    learningDirectory: alias,
  });
  t.after(() => reopened.close());
  assert.equal(reopened.storeId, scope);
});
