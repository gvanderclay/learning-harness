import assert from "node:assert/strict";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { learningSessionIdFor } from "../src/ids.ts";
import { openStore } from "../src/index.ts";
import {
  labsDirectory,
  removeLabs,
  send,
  sessionPath,
  settle,
} from "./support.ts";

const leaseHeld = /Another backend holds the session store/u;
const multipleOwners = /more than one owner/u;

test("the learning folder owns the lease, independently of the labs folder", async (t) => {
  const labs = await labsDirectory();
  const otherLabs = await labsDirectory();
  t.after(() => Promise.all([removeLabs(labs), removeLabs(otherLabs)]));
  const learning = join(labs, "../learning");
  const otherLearning = join(otherLabs, "../learning");
  const first = await openStore(labs, learning);
  const second = await openStore(labs, otherLearning);
  t.after(() => Promise.all([first.close(), second.close()]));
  await assert.rejects(openStore(otherLabs, learning), leaseHeld);
  const one = await first.createLearning({
    createId: "shared-goal",
    mechanics: "choice",
  });
  assert.deepEqual(await second.listLearning(), {
    learningSessions: [],
    unavailableLearningSessions: 0,
  });
  assert.equal(await second.open(one.view().id), null);
  await second.createLearning({ createId: "shared-goal", mechanics: "choice" });
  assert.equal((await second.listLearning()).learningSessions.length, 1);
});

test("lessons are private through atomic rewrites; old labs records and review bytes remain untouched", async (t) => {
  const labs = await labsDirectory();
  t.after(() => removeLabs(labs));
  const learning = join(labs, "../learning");
  const oldId = learningSessionIdFor("old-goal");
  const legacyDirectory = join(labs, ".learning-harness", "sessions");
  await mkdir(legacyDirectory, { recursive: true });
  const oldPath = join(legacyDirectory, `${oldId}.json`);
  const oldText = JSON.stringify({
    commands: [],
    createdAt: 1,
    createId: "old-goal",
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
  const oldProgress = join(labs, ".learning-harness", "progress.json");
  await writeFile(oldProgress, "old private review bytes\n");
  const before = await readdir(labs);
  const store = await openStore(labs, learning);
  t.after(() => store.close());
  assert.deepEqual(await store.listLearning(), {
    learningSessions: [],
    unavailableLearningSessions: 0,
  });
  assert.equal(await store.open(oldId), null);
  assert.equal(await store.deleteLearning(oldId), false);
  const record = await store.createLearning({
    createId: "fresh-goal",
    mechanics: "choice",
  });
  const path = sessionPath(labs, record.view().id);
  assert.equal((await stat(path)).mode % 0o1000, 0o600);
  const turn = await send(record, "goal", "Learn something new");
  await settle(record, turn);
  assert.equal((await stat(path)).mode % 0o1000, 0o600);
  assert.deepEqual(await readdir(join(learning, "lessons")), [
    `${record.view().id}.json`,
  ]);
  assert.deepEqual((await store.reviewInbox()).items, []);
  assert.equal((await store.listLearning()).unavailableLearningSessions, 0);
  assert.equal(await store.deleteLearning(record.view().id), true);
  assert.equal(await readFile(oldPath, "utf8"), oldText);
  assert.equal(
    await readFile(oldProgress, "utf8"),
    "old private review bytes\n"
  );
  assert.deepEqual(await readdir(labs), before);
});

test("the same id in typed-goal and course folders is refused without decoding or repairing either owner", async (t) => {
  const labs = await labsDirectory();
  t.after(() => removeLabs(labs));
  const learning = join(labs, "../learning");
  const first = await openStore(labs, learning);
  const record = await first.createLearning({
    createId: "two-owners",
    mechanics: "choice",
  });
  const { id } = record.view();
  const path = sessionPath(labs, id);
  const before = await readFile(path, "utf8");
  await first.close();
  const directory = join(learning, "courses", "course-1234abcd", "lessons");
  await mkdir(directory, { recursive: true });
  const duplicate = join(directory, `${id}.json`);
  await writeFile(duplicate, "not JSON: existence alone conflicts");
  const store = await openStore(labs, learning);
  t.after(() => store.close());
  await assert.rejects(store.open(id), multipleOwners);
  await assert.rejects(
    store.createLearning({ createId: "two-owners", mechanics: "choice" }),
    multipleOwners
  );
  await assert.rejects(store.deleteLearning(id), multipleOwners);
  assert.deepEqual(await store.listLearning(), {
    learningSessions: [],
    unavailableLearningSessions: 1,
  });
  assert.equal(await readFile(path, "utf8"), before);
  assert.equal(
    await readFile(duplicate, "utf8"),
    "not JSON: existence alone conflicts"
  );
});
