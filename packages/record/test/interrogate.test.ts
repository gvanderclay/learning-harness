import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, it } from "node:test";
import { decodeFile } from "../src/file.ts";
import { openStore, type RecordStore } from "../src/index.ts";
import { repair } from "../src/repair.ts";
import {
  assistant,
  call,
  createRecord,
  end,
  labsDirectory,
  placeholderFor,
  removeLabs,
  result,
  send,
  sessionPath,
  settle,
  submit,
} from "./support.ts";

const stores: RecordStore[] = [];
const labsDirectories: string[] = [];
after(async () => {
  await Promise.all(stores.map((store) => store.close()));
  await Promise.all(labsDirectories.map(removeLabs));
});

async function fresh() {
  const labs = await labsDirectory();
  labsDirectories.push(labs);
  const store = await openStore(labs);
  stores.push(store);
  return { labs, record: await createRecord(store), store };
}

async function reopen(labs: string, store: RecordStore, id: string) {
  await store.close();
  if (process.env.KEEP) {
    console.log("file:", sessionPath(labs, id as never));
    labsDirectories.length = 0;
  }
  const next = await openStore(labs);
  stores.push(next);
  return { opened: await next.open(id as never), store: next };
}

const conclude = call("probe_done", {}, "d1");
const conclusion = (assistantId: string) => ({
  event: {
    assessment: { strands: [{ assessment: "solid", strand: "misses" }] },
    id: "conclusion-1",
    source: { assistantId, ordinal: 0 },
    type: "probe-concluded",
  },
  ok: true,
});
const ask = call("ask_user_question", { question: "Ready?" }, "q1");

async function questionAfterConclusion() {
  const ctx = await fresh();
  const turn = await send(ctx.record, "m1", "Start this lab.");
  await end(ctx.record, turn, "a1", assistant([conclude]));
  await end(
    ctx.record,
    turn,
    "r1",
    result(conclude, { details: conclusion("a1") })
  );
  await end(ctx.record, turn, "a2", assistant([ask]));
  await end(ctx.record, turn, "x1", placeholderFor(ask));
  return { ...ctx, turn };
}

it("F1: a question pending after a settled conclusion is closed as interrupted on reopen", async () => {
  const { labs, record, store, turn } = await questionAfterConclusion();
  await settle(record, turn);
  const id = record.view().id;
  console.log(
    "before reopen:",
    record.view().questions.map((q) => q.kind),
    "last entries:",
    record.view().entries.slice(-2).map((e) => `${e.kind}:${e.id}`)
  );
  const { opened } = await reopen(labs, store, id);
  assert.ok(opened);
  console.log(
    "after reopen:",
    opened.record.view().questions.map((q) => q.kind),
    "repair.interrupted:",
    JSON.stringify(opened.repair.interrupted)
  );
  assert.deepEqual(
    opened.record.view().questions.map((q) => q.kind),
    ["pending"],
    "a question pending when the app restarts is still pending after restart"
  );
});

it("F1b: repair is not idempotent when a crash leaves a question after a conclusion", async () => {
  const { labs, record, store } = await questionAfterConclusion();
  const id = record.view().id;
  await store.close();
  const crashed = decodeFile(
    JSON.parse(await readFile(sessionPath(labs, id), "utf8"))
  );
  const once = repair(crashed, 1000);
  const twice = repair(once.next, 2000);
  console.log("once.report:", JSON.stringify(once.report));
  console.log("twice.report:", JSON.stringify(twice.report));
  assert.equal(
    twice.next,
    once.next,
    "repairing a repaired file changes nothing"
  );
});

it("F2: an assistant message with a NaN usage number is saved, and the session can never be opened again", async () => {
  const { labs, record, store } = await fresh();
  const turn = await send(record, "m1", "Start this lab.");
  const reply = assistant("hi");
  reply.usage.cost.total = Number.NaN;
  const committed = await end(record, turn, "a1", reply);
  console.log("commit result:", committed.kind);
  await settle(record, turn);
  const id = record.view().id;
  const error = await reopen(labs, store, id).then(
    () => undefined,
    (e: unknown) => e
  );
  console.log("reopen error:", error instanceof Error ? error.message : error);
  assert.equal(error, undefined, "the file on disk is always decodable");
});

it("F3: a tool result whose toolName differs from its call is saved, and the session can never be opened again", async () => {
  const { labs, record, store } = await fresh();
  const turn = await send(record, "m1", "Start this lab.");
  const note = call("note", {}, "n1");
  await end(record, turn, "a1", assistant([note]));
  const committed = await end(record, turn, "r1", {
    ...result(note),
    toolName: "other",
  });
  console.log("commit result:", committed.kind);
  await settle(record, turn);
  const id = record.view().id;
  const error = await reopen(labs, store, id).then(
    () => undefined,
    (e: unknown) => e
  );
  console.log("reopen error:", error instanceof Error ? error.message : error);
  assert.equal(error, undefined, "the file on disk is always decodable");
});

it("F4: a message id equal to a later generated entry id is saved twice, and the session can never be opened again", async () => {
  const { labs, record, store } = await fresh();
  const turn = await send(record, "m1", "Start this lab.");
  await end(record, turn, "input:m2", assistant("hi"));
  await settle(record, turn);
  const accepted = await submit(record, "m2", { kind: "message", text: "x" });
  console.log("second command:", accepted.kind);
  const id = record.view().id;
  const error = await reopen(labs, store, id).then(
    () => undefined,
    (e: unknown) => e
  );
  console.log("reopen error:", error instanceof Error ? error.message : error);
  assert.equal(error, undefined, "the file on disk is always decodable");
});
