import assert from "node:assert/strict";
import { after, it } from "node:test";
import { openStore, type RecordStore } from "../src/index.ts";
import {
  assistant,
  call,
  createRecord,
  end,
  labsDirectory,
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
