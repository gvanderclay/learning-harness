import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { openStore, type RecordStore } from "../src/index.ts";
import {
  assistant,
  call,
  crashAndReopen,
  createRecord,
  end,
  labsDirectory,
  removeLabs,
  result,
  send,
  settle,
} from "./support.ts";

const noOpenCall = /no open call/u;
const repeatedCallId = /repeats a tool call id/u;

const stores: RecordStore[] = [];
const labsDirectories: string[] = [];
after(async () => {
  await Promise.all(stores.map((store) => store.close()));
  await Promise.all(labsDirectories.map(removeLabs));
});

async function fresh() {
  const labs = await labsDirectory();
  labsDirectories.push(labs);
  const store = await openStore(labs, join(labs, "../learning"));
  stores.push(store);
  return { labs, record: await createRecord(store, labs), store };
}

const first = call("note", { text: "one" }, "call-1");
const reused = call("note", { text: "two" }, "call-1");

describe("results match calls within their own batch", () => {
  it("a reused provider call id gets its own message's call, not the older one", async () => {
    const { record } = await fresh();
    const one = await send(record, "m1", "first");
    await end(record, one, "a1", assistant([first]));
    await end(record, one, "r1", result(first));
    await end(record, one, "a2", assistant("Done."));
    await settle(record, one);
    const two = await send(record, "m2", "second");
    await end(record, two, "a3", assistant([reused]));
    await end(record, two, "r3", result(reused, { text: "second ok" }));

    const sources = record
      .view()
      .entries.flatMap((entry) =>
        entry.kind === "tool" ? [[entry.id, entry.source]] : []
      );
    assert.deepEqual(sources, [
      ["r1", { assistantId: "a1", ordinal: 0 }],
      ["r3", { assistantId: "a3", ordinal: 0 }],
    ]);
  });

  it("repair closes a reused id's dangling call even though an older call with that id has a result", async () => {
    const { labs, record, store } = await fresh();
    const one = await send(record, "m1", "first");
    await end(record, one, "a1", assistant([first]));
    await end(record, one, "r1", result(first));
    await end(record, one, "a2", assistant("Done."));
    await settle(record, one);
    const two = await send(record, "m2", "second");
    await end(record, two, "a3", assistant([reused]));

    const reopened = await crashAndReopen(store, labs, record.view().id);
    stores.push(reopened.store);
    assert.deepEqual(reopened.repair.interrupted, [
      { assistantId: "a3", ordinal: 0 },
    ]);
    const closed = reopened.record.view().entries.at(-1);
    assert.ok(closed?.kind === "tool" && closed.message.isError);
    assert.equal(closed.message.toolCallId, "call-1");
  });

  it("a result whose id matches only an older batch's call is refused", async () => {
    const { record } = await fresh();
    const one = await send(record, "m1", "first");
    await end(record, one, "a1", assistant([first]));
    await end(record, one, "r1", result(first));
    await end(record, one, "a2", assistant([call("note", {}, "call-2")]));
    const before = record.view();
    await assert.rejects(end(record, one, "r-late", result(first)), noOpenCall);
    assert.equal(record.view(), before);
  });

  it("a call the next assistant message superseded cannot take a late result", async () => {
    const { record } = await fresh();
    const one = await send(record, "m1", "first");
    await end(record, one, "a1", assistant([first]));
    await end(record, one, "a2", assistant("Moving on."));
    const closed = record.view().entries.at(-2);
    assert.ok(closed?.kind === "tool" && closed.message.isError);
    await assert.rejects(end(record, one, "r-late", result(first)), noOpenCall);
  });

  it("an assistant message that repeats a call id is refused, since its results could not be matched", async () => {
    const { record } = await fresh();
    const one = await send(record, "m1", "first");
    await assert.rejects(
      end(record, one, "a1", assistant([first, reused])),
      repeatedCallId
    );
    assert.equal(record.view().entries.length, 1);
  });
});
