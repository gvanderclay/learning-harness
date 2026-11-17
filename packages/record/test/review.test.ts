import assert from "node:assert/strict";
import { mkdir, open, readFile, rmdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { it, type TestContext } from "node:test";
import { ReviewError } from "@learning-harness/review";
import { openStore, RecordSaveError } from "../src/index.ts";
import {
  assistant,
  call,
  createRecord,
  end,
  labsDirectory,
  probeArgs,
  removeLabs,
  send,
  sessionPath,
  settle,
  submit,
} from "./support.ts";

const privateReview = /explanation|correctValues|Mercury is|dontKnow/u;

async function setup(t: TestContext) {
  const labs = await labsDirectory();
  let store = await openStore(labs, join(labs, "../learning"));
  t.after(async () => {
    await store.close();
    await removeLabs(labs);
  });
  const a = await createRecord(store, labs, "A");
  const turn = await send(a, "m", "start");
  await end(a, turn, "a1", assistant([call("probe", probeArgs, "p")]));
  await settle(a, turn);
  const [question] = a.view().questions;
  assert.ok(question);
  await submit(a, "answer", {
    answer: { dontKnow: true, kind: "submit" },
    kind: "answer",
    question: question.entry.id,
  });
  const path = sessionPath(labs, a.view().id);
  const original = await readFile(path, "utf8");
  const enroll = {
    id: "enroll",
    kind: "enroll",
    questionId: question.entry.id,
    sessionId: a.view().id,
  } as const;
  return {
    enroll,
    labs,
    original,
    path,
    restart: async () => {
      await store.close();
      store = await openStore(labs, join(labs, "../learning"));
      return store;
    },
    store,
  };
}
it("review survives restart across sessions, enrollment/submission are atomic and source bytes never change", async (t) => {
  const f = await setup(t);
  const enrolled = await f.store.review(f.enroll, 100);
  assert.equal(enrolled.kind, "item");
  if (enrolled.kind !== "item") {
    return;
  }
  await createRecord(f.store, f.labs, "B");
  const store = await f.restart();
  const [duplicate, another] = await Promise.all([
    store.review({ ...f.enroll, id: "again" }, 500),
    store.review({ ...f.enroll, id: "concurrent" }, 600),
  ]);
  assert.deepEqual(duplicate, enrolled);
  assert.deepEqual(another, enrolled);
  const inbox = await store.reviewInbox();
  assert.equal(inbox.items.length, 1);
  assert.equal(inbox.items[0]?.dueAt, 86_400_100);
  const start = {
    id: "start",
    itemId: enrolled.item.id,
    kind: "start",
    version: 0,
  } as const;
  const pending = await store.review(start, 86_400_100);
  assert.equal(pending.kind, "pending");
  if (pending.kind !== "pending") {
    return;
  }
  assert.doesNotMatch(JSON.stringify(await store.reviewInbox()), privateReview);
  const answer = {
    answer: { dontKnow: true, kind: "submit" },
    attemptId: pending.attempt.id,
    id: "review-answer",
    kind: "answer",
    version: pending.attempt.version,
  } as const;
  const results = await Promise.all([
    store.review(answer, 86_400_101),
    store.review(answer, 86_400_101),
  ]);
  assert.deepEqual(results[0], results[1]);
  assert.equal((await store.reviewInbox()).items[0]?.reviewCount, 1);
  await assert.rejects(
    store.review({ ...answer, id: "different" }, 86_400_102),
    ReviewError
  );
  assert.equal(await readFile(f.path, "utf8"), f.original);
});
it("pre-replace failure preserves old progress and requires explicit reopen", async (t) => {
  const f = await setup(t);
  await f.store.review(f.enroll, 100);
  const path = join(f.labs, "../learning", "review", "progress.json");
  const original = await readFile(path, "utf8");
  const blocker = `${path}.${process.pid}.tmp`;
  await mkdir(blocker);
  const [item] = (await f.store.reviewInbox()).items;
  assert.ok(item);
  const cmd = {
    id: "s",
    itemId: item.id,
    kind: "suspend",
    reason: "Question ambiguous",
    version: 0,
  } as const;
  await assert.rejects(
    f.store.review(cmd),
    (e) => e instanceof RecordSaveError && e.outcome === "unchanged"
  );
  assert.equal(await readFile(path, "utf8"), original);
  await rmdir(blocker);
  await assert.rejects(f.store.review(cmd), ReviewError);
  await f.store.reviewInbox();
  await f.store.review(cmd);
  assert.ok((await f.store.reviewInbox()).items[0]?.suspension);
});
it("post-rename uncertainty blocks all mutations; reopen and exact receipt retry recover once", async (t) => {
  const f = await setup(t);
  await f.store.review(f.enroll, 100);
  const [item] = (await f.store.reviewInbox()).items;
  assert.ok(item);
  const directory = await open(f.labs, "r");
  const prototype = Object.getPrototypeOf(directory);
  const { sync } = prototype;
  await directory.close();
  t.mock.method(
    prototype,
    "sync",
    async function (this: Awaited<ReturnType<typeof open>>) {
      if ((await this.stat()).isDirectory()) {
        throw new Error("EIO");
      }
      return sync.call(this);
    }
  );
  const cmd = {
    id: "start",
    itemId: item.id,
    kind: "start",
    version: 0,
  } as const;
  await assert.rejects(
    f.store.review(cmd, 86_400_100),
    (e) => e instanceof RecordSaveError && e.outcome === "unknown"
  );
  t.mock.restoreAll();
  await assert.rejects(f.store.review(cmd, 86_400_100), ReviewError);
  const inbox = await f.store.reviewInbox();
  assert.equal(inbox.pending.length, 1);
  const retry = await f.store.review(cmd, 86_400_100);
  assert.equal(retry.kind, "pending");
  assert.equal((await f.store.reviewInbox()).pending.length, 1);
});
it("corrupt progress and missing/corrupt source are honest failures, never rewritten", async (t) => {
  const f = await setup(t);
  await writeFile(f.path, "{bad");
  await assert.rejects(f.store.review(f.enroll), ReviewError);
  assert.equal(await readFile(f.path, "utf8"), "{bad");
  const path = join(f.labs, "../learning", "review", "progress.json");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, "{broken");
  await assert.rejects(f.store.reviewInbox(), ReviewError);
  assert.equal(await readFile(path, "utf8"), "{broken");
  await assert.rejects(
    f.store.review({
      id: "after-corruption",
      kind: "enroll",
      questionId: f.enroll.questionId,
      sessionId: f.enroll.sessionId,
    }),
    ReviewError
  );
  assert.equal(await readFile(path, "utf8"), "{broken");
});
