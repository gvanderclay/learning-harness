import assert from "node:assert/strict";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { decodeFile } from "../src/file.ts";
import { isSessionId, learningSessionIdFor, sessionIdFor } from "../src/ids.ts";
import {
  openStore,
  RecordAccessError,
  RecordFileError,
  RecordSaveError,
} from "../src/index.ts";
import {
  assistant,
  call,
  createRecord,
  end,
  labsDirectory,
  probeArgs,
  removeLabs,
  send,
  submit,
} from "./support.ts";

const learningIdPattern = /^learning_[a-f0-9]{32}$/u;
const leaseHeld = /Another backend/u;
const input = { createId: "goal-1", mechanics: "choice" as const };
const pathFor = (root: string, id: string) =>
  join(root, ".learning-harness", "sessions", `${id}.json`);

test("learning identity is tagged and stable, empty creation is neutral and durable under the same lease", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root);
  t.after(() => store.close());
  const record = await store.createLearning(input);
  const id = learningSessionIdFor(input.createId);
  assert.equal(record.view().id, id);
  assert.equal(id, "learning_d9f83f6453a3d751ccaf2b9d632b6109");
  assert.match(id, learningIdPattern);
  assert.ok(isSessionId(id));
  assert.notEqual(id, sessionIdFor("learning", input.createId));
  assert.deepEqual(record.view().entries, []);
  assert.equal(record.view().lab, undefined);
  assert.equal(record.view().title, "New learning");
  const raw = JSON.parse(await readFile(pathFor(root, id), "utf8"));
  assert.equal(raw.kind, "learning");
  assert.equal(raw.version, 2);
  assert.ok(!("lab" in raw));
  assert.deepEqual(raw.entries, []);
  assert.equal(await store.createLearning(input), record);
  await assert.rejects(
    store.createLearning({ ...input, mechanics: "recall" }),
    RecordAccessError
  );
  await assert.rejects(openStore(root), leaseHeld);
  const legacy = await createRecord(store);
  assert.notEqual(legacy.view().id, id);
  assert.ok(legacy.view().lab);
  assert.equal((await store.listLearning()).learningSessions.length, 1);
  await store.close();
  const reopened = await openStore(root);
  t.after(() => reopened.close());
  const replay = await reopened.createLearning(input);
  assert.equal(replay.view().revision, 1);
  await assert.rejects(
    reopened.createLearning({ ...input, mechanics: "recall" }),
    RecordAccessError
  );
  assert.equal(
    (await reopened.open(legacy.view().id))?.record.view().lab,
    "cache-stampede"
  );
});

test("learning question crash repair, exact ordinary opening and receipt replay reuse the original semantics", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root);
  const record = await store.createLearning(input);
  const goal = "  Understand cache expiry\nwithout a lab.  ";
  const turn = await send(record, "opening", goal);
  await end(
    record,
    turn,
    "question",
    assistant([call("probe", probeArgs, "q")])
  );
  const { id } = record.view();
  assert.equal(record.view().title, "Understand cache expiry without a lab.");
  await store.close();
  const path = pathFor(root, id);
  const raw = JSON.parse(await readFile(path, "utf8"));
  raw.entries[1].questions = [];
  await writeFile(path, JSON.stringify(raw));
  const reopened = await openStore(root);
  t.after(() => reopened.close());
  const loaded = await reopened.open(id);
  assert.ok(loaded);
  assert.equal(
    loaded.repair.reposed.length,
    1,
    "missing card is durably reposed"
  );
  assert.equal(loaded.record.view().turn.kind, "settled");
  assert.equal(loaded.record.view().questions[0]?.kind, "pending");
  const [opening] = loaded.record.view().entries;
  assert.ok(opening?.kind === "user");
  assert.equal(opening.origin, "learner");
  assert.equal(opening.message.content, goal);
  const { revision } = loaded.record.view();
  assert.equal(
    (await submit(loaded.record, "opening", { kind: "message", text: goal }))
      .kind,
    "accepted"
  );
  assert.equal(loaded.record.view().revision, revision);
  assert.deepEqual(
    await submit(loaded.record, "opening", {
      kind: "message",
      text: "different",
    }),
    { kind: "conflict", reason: "id-reused" }
  );
});

test("neutral discovery counts invalid and unsupported records without repair; open rejects identity and fake material", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  let store = await openStore(root);
  const record = await store.createLearning(input);
  const { id } = record.view();
  const path = pathFor(root, id);
  await send(record, "opening", "Learn how caches work");
  await store.close();
  const text = await readFile(path, "utf8");
  const raw = JSON.parse(text);
  const variants = [
    { ...raw, id: learningSessionIdFor("other") },
    { ...raw, createId: "other" },
    { ...raw, lab: "cache-stampede" },
    { ...raw, version: 3 },
    {
      ...raw,
      entries: [
        {
          id: "fake",
          kind: "user",
          message: { content: "fake spec", role: "user", timestamp: 1 },
          origin: "lab-material",
        },
      ],
    },
  ];
  const checkVariant = async (candidate: unknown) => {
    await writeFile(path, JSON.stringify(candidate));
    store = await openStore(root);
    const before = await readFile(path, "utf8");
    assert.deepEqual(await store.listLearning(), {
      learningSessions: [],
      unavailableLearningSessions: 1,
    });
    assert.equal(await readFile(path, "utf8"), before);
    await assert.rejects(store.open(id), RecordFileError);
    await assert.rejects(store.createLearning(input), RecordFileError);
    await store.close();
  };
  for (const candidate of variants) {
    // biome-ignore lint/performance/noAwaitInLoops: cases mutate one record under its exclusive store lease.
    await checkVariant(candidate);
  }
  await writeFile(path, text);
  store = await openStore(root);
  t.after(() => store.close());
  const listing = await store.listLearning();
  assert.equal(listing.learningSessions.length, 1);
  assert.equal(
    await readFile(path, "utf8"),
    text,
    "browse did not repair unfinished turn"
  );
  assert.throws(
    () => decodeFile({ ...raw, id: sessionIdFor("x", "y") }),
    RecordFileError
  );
});

test("learning IDs route only to their neutral owner; misplaced records never shadow or leak", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  let store = await openStore(root);
  const neutral = await store.createLearning(input);
  const legacy = await createRecord(store);
  const learningId = neutral.view().id;
  const legacyId = legacy.view().id;
  await store.close();
  await writeFile(join(root, "cache-stampede", "spec.md"), "# Lab");
  const learningText = await readFile(pathFor(root, learningId), "utf8");
  const legacyPath = join(
    root,
    "cache-stampede",
    "sessions",
    `${legacyId}.json`
  );
  const legacyText = await readFile(legacyPath, "utf8");
  await writeFile(
    join(root, "cache-stampede", "sessions", `${learningId}.json`),
    learningText
  );
  await writeFile(pathFor(root, legacyId), legacyText);
  await rm(pathFor(root, learningId));
  store = await openStore(root);
  t.after(() => store.close());
  assert.equal(
    await store.open(learningId),
    null,
    "does not fall back to lab storage"
  );
  assert.equal(
    (await store.open(legacyId))?.record.view().lab,
    "cache-stampede"
  );
  assert.deepEqual(await store.listLearning(), {
    learningSessions: [],
    unavailableLearningSessions: 1,
  });
  assert.equal((await store.list())[0]?.sessions.length, 1);
});

test("neutral commits revalidate canonical parents and refuse a temp-file symlink without changing outside content", async (t) => {
  const root = await labsDirectory();
  const outside = await labsDirectory();
  t.after(() => Promise.all([removeLabs(root), removeLabs(outside)]));
  const store = await openStore(root);
  t.after(() => store.close());
  const record = await store.createLearning(input);
  const { id } = record.view();
  const path = pathFor(root, id);
  const victim = join(outside, "victim");
  await writeFile(victim, "outside content");
  await symlink(victim, `${path}.${process.pid}.tmp`);
  await assert.rejects(
    send(record, "opening", "Learn caching"),
    RecordSaveError
  );
  assert.equal(await readFile(victim, "utf8"), "outside content");
  assert.equal(record.view().entries.length, 0);
  await store.close();
  const next = await openStore(root);
  t.after(() => next.close());
  const loaded = await next.open(id);
  assert.ok(loaded);
  await rename(
    join(root, ".learning-harness", "sessions"),
    join(root, ".learning-harness", "saved")
  );
  await symlink(outside, join(root, ".learning-harness", "sessions"));
  await assert.rejects(
    send(loaded.record, "opening", "Learn caching"),
    RecordAccessError
  );
  assert.equal(await readFile(victim, "utf8"), "outside content");
  assert.deepEqual(await readdir(outside), ["cache-stampede", "victim"]);
});

test("legacy and learning creations can share the exact hash suffix without sharing a record", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  await mkdir(join(root, "learning"));
  const store = await openStore(root);
  t.after(() => store.close());
  const learning = await store.createLearning(input);
  const legacy = await store.create({
    ...input,
    initialMaterial: () => Promise.resolve("Legacy supplied spec."),
    lab: "learning",
  });
  assert.equal(learning.view().id, `learning_${legacy.view().id}`);
  await store.close();
  const next = await openStore(root);
  t.after(() => next.close());
  assert.equal(
    (await next.open(learning.view().id))?.record.view().lab,
    undefined
  );
  assert.equal(
    (await next.open(legacy.view().id))?.record.view().lab,
    "learning"
  );
});

for (const component of [".learning-harness", "sessions", "record"] as const) {
  test(`neutral ${component} symlink escape is refused before reads or writes`, async (t) => {
    const root = await labsDirectory();
    const outside = await labsDirectory();
    t.after(() => Promise.all([removeLabs(root), removeLabs(outside)]));
    const reserved = join(root, ".learning-harness");
    const directory = join(reserved, "sessions");
    const id = learningSessionIdFor(input.createId);
    if (component === ".learning-harness") {
      await symlink(outside, reserved);
    } else {
      await mkdir(reserved);
      if (component === "sessions") {
        await symlink(outside, directory);
      } else {
        await mkdir(directory);
        await writeFile(join(outside, "victim.json"), "do not overwrite");
        await symlink(join(outside, "victim.json"), pathFor(root, id));
      }
    }
    const before = await readdir(outside);
    const store = await openStore(root);
    t.after(() => store.close());
    await assert.rejects(store.createLearning(input), RecordAccessError);
    await assert.rejects(store.open(id), RecordAccessError);
    if (component === "record") {
      assert.deepEqual(await store.listLearning(), {
        learningSessions: [],
        unavailableLearningSessions: 1,
      });
      assert.equal(
        await readFile(join(outside, "victim.json"), "utf8"),
        "do not overwrite"
      );
    } else {
      await assert.rejects(store.listLearning(), RecordAccessError);
    }
    assert.deepEqual(await readdir(outside), before);
  });
}
