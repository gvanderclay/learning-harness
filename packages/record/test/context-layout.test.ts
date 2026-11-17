import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { decodeFile } from "../src/file.ts";
import { learningSessionIdFor } from "../src/ids.ts";
import { openStore, RecordFileError } from "../src/index.ts";
import {
  createHistorical,
  labsDirectory,
  removeLabs,
  send,
  sessionPath,
} from "./support.ts";

/** B1: the immutable per-session context-layout stamp; absent means legacy. */
const stamp = { kind: "event-anchored", version: 1 };

/** A valid saved file carrying the stamp, written before any handle owns it. */
async function stampedFixture(
  labs: string,
  createId: string
): Promise<ReturnType<typeof learningSessionIdFor>> {
  const id = learningSessionIdFor(createId);
  const now = Date.now();
  await mkdir(join(labs, "../learning", "lessons"), { recursive: true });
  await writeFile(
    sessionPath(labs, id),
    JSON.stringify({
      commands: [],
      contextLayout: stamp,
      createdAt: now,
      createId,
      entries: [],
      id,
      kind: "learning",
      mechanics: "choice",
      revision: 1,
      turn: { kind: "none" },
      updatedAt: now,
      version: 2,
    })
  );
  return id;
}

test("creating with the layout option writes the stamp; without it the saved file has no key", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const stamped = await store.createLearning({
    contextLayout: "event-anchored",
    createId: "layout",
    mechanics: "choice",
  });
  const plain = await store.createLearning({
    createId: "plain",
    mechanics: "choice",
  });
  const stampedText = await readFile(
    sessionPath(root, stamped.view().id),
    "utf8"
  );
  const plainText = await readFile(sessionPath(root, plain.view().id), "utf8");
  assert.ok(stampedText.includes('"contextLayout": {'));
  assert.deepEqual(JSON.parse(stampedText).contextLayout, stamp);
  assert.equal(plainText.includes("contextLayout"), false);
  assert.equal(stamped.view().contextLayout, "event-anchored");
  assert.equal(plain.view().contextLayout, "legacy");
});

test("an existing file decodes as legacy without the stamp and event-anchored with it", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const legacy = await createHistorical(store, root, {
    createId: "legacy",
    mechanics: "choice",
  });
  assert.equal(legacy.view().contextLayout, "legacy");
  const id = await stampedFixture(root, "stamped");
  const opened = await store.open(id);
  assert.ok(opened);
  assert.equal(opened.record.view().contextLayout, "event-anchored");
});

test("a command keeps a stamped file's stamp and never adds one to an unstamped file", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const stamped = await store.createLearning({
    contextLayout: "event-anchored",
    createId: "kept",
    mechanics: "choice",
  });
  const plain = await createHistorical(store, root, {
    createId: "never-added",
    mechanics: "choice",
  });
  const stampedPath = sessionPath(root, stamped.view().id);
  const plainPath = sessionPath(root, plain.view().id);
  await send(stamped, "opening", "Explain cache expiry.");
  await send(plain, "opening", "Explain cache expiry.");
  assert.ok((await readFile(stampedPath, "utf8")).includes('"contextLayout"'));
  await store.close();
  const reopened = await openStore(root, join(root, "../learning"));
  t.after(() => reopened.close());
  const again = await reopened.open(stamped.view().id);
  assert.ok(again);
  assert.equal(again.record.view().contextLayout, "event-anchored");
  assert.ok((await readFile(stampedPath, "utf8")).includes('"contextLayout"'));
  const untouched = await reopened.open(plain.view().id);
  assert.ok(untouched);
  assert.equal(untouched.record.view().contextLayout, "legacy");
  assert.equal(
    (await readFile(plainPath, "utf8")).includes("contextLayout"),
    false
  );
});

test("the schema accepts only the event-anchored version 1 stamp", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await store.createLearning({
    createId: "rejected",
    mechanics: "choice",
  });
  const saved: unknown = JSON.parse(
    await readFile(sessionPath(root, record.view().id), "utf8")
  );
  assert.ok(typeof saved === "object" && saved !== null);
  assert.deepEqual(
    decodeFile({ ...saved, contextLayout: stamp }).contextLayout,
    stamp
  );
  for (const contextLayout of [
    { kind: "other", version: 1 },
    { kind: "event-anchored", version: 2 },
    "event-anchored",
  ]) {
    assert.throws(
      () => decodeFile({ ...saved, contextLayout }),
      RecordFileError,
      JSON.stringify(contextLayout)
    );
  }
});
