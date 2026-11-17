import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  canContinue,
  NUDGE_TEXT,
  openStore,
  type RecordStore,
  recordRecovery,
} from "../src/index.ts";
import {
  assistant,
  call,
  crashAndReopen,
  createRecord,
  end,
  labsDirectory,
  placeholderFor,
  probeArgs,
  removeLabs,
  send,
  settle,
  submit,
} from "./support.ts";

const toolCalled = /reply that called no tool/u;
const unfinished = /unfinished/u;
const commitBrief = /commit the diagnostic brief with probe_prepare/u;
const concludeProbe = /probe_done/u;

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

describe("nudges", () => {
  it("a nudge after this turn's tool-less reply saves the hidden app note and keeps the turn running", async () => {
    const { record } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant("Next is where it gets hard."));
    const before = record.view().revision;
    const result = await record.commit({
      kind: "nudge",
      messageId: "n1",
      now: 30,
      reason: "probe-stalled",
      turn,
    });
    assert.equal(result.kind, "committed");
    const view = record.view();
    assert.equal(view.revision, before + 1);
    assert.deepEqual(view.entries.at(-1), {
      id: "n1",
      kind: "user",
      message: {
        content: NUDGE_TEXT["probe-stalled"],
        role: "user",
        timestamp: 30,
      },
      origin: "nudge",
    });
    assert.deepEqual(view.turn, {
      command: "m1",
      id: turn,
      kind: "unfinished",
    });
  });

  it("the preparation nudge survives a crash and Continue without changing its saved text", async () => {
    const { labs, record, store } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant(""));
    await record.commit({
      kind: "nudge",
      messageId: "n1",
      now: 30,
      reason: "probe-unprepared",
      turn,
    });
    const saved = record.view().entries.at(-1);
    assert.ok(
      saved?.kind === "user" && typeof saved.message.content === "string"
    );
    assert.match(saved.message.content, commitBrief);
    assert.doesNotMatch(saved.message.content, concludeProbe);
    const reopened = await crashAndReopen(store, labs, record.view().id);
    stores.push(reopened.store);
    assert.deepEqual(reopened.record.view().entries.at(-1), saved);
    assert.ok(canContinue(reopened.record.view()));
    const resumed = await submit(reopened.record, "c1", { kind: "continue" });
    assert.ok(resumed.kind === "accepted" && resumed.startTurn);
    assert.deepEqual(reopened.record.view().entries.at(-1), saved);
  });

  it("a nudge is refused after a reply that called a tool, before any reply, and outside the unfinished turn", async () => {
    const { record } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    const nudge = (messageId: string) =>
      record.commit({
        kind: "nudge",
        messageId,
        now: 30,
        reason: "empty-reply",
        turn,
      });
    await assert.rejects(nudge("n0"), toolCalled);
    const card = call("probe", probeArgs, "p1");
    await end(record, turn, "a1", assistant([card]));
    await end(record, turn, "x1", placeholderFor(card));
    await assert.rejects(nudge("n1"), toolCalled);
    await settle(record, turn);
    await assert.rejects(nudge("n2"), unfinished);
    assert.equal(
      record.view().entries.filter((entry) => entry.kind === "user").length,
      1
    );
  });

  it("a crash right after a nudge reopens to Continue, which answers the saved nudge without a resume marker", async () => {
    const { labs, record, store } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant(""));
    await record.commit({
      kind: "nudge",
      messageId: "n1",
      now: 30,
      reason: "probe-stalled",
      turn,
    });
    const reopened = await crashAndReopen(store, labs, record.view().id);
    stores.push(reopened.store);
    const view = reopened.record.view();
    assert.equal(view.entries.at(-1)?.id, "n1");
    assert.ok(canContinue(view));
    assert.equal(recordRecovery(view).kind, "continue-required");
    const resumed = await submit(reopened.record, "c1", { kind: "continue" });
    assert.ok(resumed.kind === "accepted" && resumed.startTurn);
    assert.deepEqual(
      reopened.record.view().entries.map((entry) => entry.id),
      view.entries.map((entry) => entry.id)
    );
  });
});
