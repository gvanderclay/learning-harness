import assert from "node:assert/strict";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { isSessionId, learningSessionIdFor } from "../src/ids.ts";
import {
  decodeFile,
  openStore,
  RecordFileError,
  type SessionId,
} from "../src/index.ts";
import { labsDirectory, removeLabs } from "./support.ts";

test("on-disk v1 records are unsupported at the learning path and ignored in the retired lab namespace without rewriting", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const id = learningSessionIdFor("old");
  const legacyId = "a".repeat(32) as SessionId;
  const legacy = {
    commands: [],
    createdAt: 1,
    createId: "old",
    entries: [],
    id: legacyId,
    lab: "cache-stampede",
    mechanics: "choice",
    revision: 1,
    turn: { kind: "none" },
    updatedAt: 1,
    version: 1,
  };
  const unsupported = (error: unknown) =>
    error instanceof RecordFileError && error.reason === "unsupported-record";
  await mkdir(join(root, "cache-stampede", "sessions"));
  await writeFile(join(root, "cache-stampede", "spec.md"), "# Lab");
  const oldPath = join(root, "cache-stampede", "sessions", `${legacyId}.json`);
  const text = JSON.stringify(legacy);
  await writeFile(oldPath, text);
  await mkdir(join(root, "../learning", "lessons"), { recursive: true });
  const learningPath = join(root, "../learning", "lessons", `${id}.json`);
  await writeFile(learningPath, text);
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  assert.equal(isSessionId(legacyId), false);
  assert.throws(() => decodeFile(legacy), unsupported);
  assert.equal(await store.open(legacyId), null);
  await assert.rejects(store.open(id), unsupported);
  await assert.rejects(
    store.createLearning({ createId: "old", mechanics: "choice" }),
    unsupported
  );
  assert.deepEqual(await store.listLearning(), {
    learningSessions: [],
    unavailableLearningSessions: 1,
  });
  assert.deepEqual(await store.list(), [
    { id: "cache-stampede", spec: "# Lab" },
  ]);
  assert.equal(await readFile(oldPath, "utf8"), text);
  assert.equal(await readFile(learningPath, "utf8"), text);
});

test("catalog never traverses a retired sessions symlink, even when its target is outside the store", async (t) => {
  const root = await labsDirectory();
  const outside = await labsDirectory();
  t.after(() => Promise.all([removeLabs(root), removeLabs(outside)]));
  await writeFile(join(root, "cache-stampede", "spec.md"), "# Contained spec");
  const sentinel = join(outside, "sentinel.json");
  await writeFile(sentinel, "not a session");
  await symlink(outside, join(root, "cache-stampede", "sessions"));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  assert.deepEqual(await store.list(), [
    { id: "cache-stampede", spec: "# Contained spec" },
  ]);
  assert.deepEqual(await store.listLearning(), {
    learningSessions: [],
    unavailableLearningSessions: 0,
  });
  assert.equal(await readFile(sentinel, "utf8"), "not a session");
});
