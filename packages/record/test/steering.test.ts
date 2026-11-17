import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { decodeFile } from "../src/file.ts";
import { openStore, recordRecovery } from "../src/index.ts";
import {
  assistant,
  command,
  crashAndReopen,
  createRecord,
  end,
  labsDirectory,
  removeLabs,
  send,
  sessionPath,
  settle,
  submit,
} from "./support.ts";

test("queue, dismiss and delivery have durable receipts across crash seams and delivery never duplicates a learner input", async (t) => {
  const labs = await labsDirectory();
  t.after(() => removeLabs(labs));
  const store = await openStore(labs, join(labs, "../learning"));
  t.after(() => store.close());
  const record = await createRecord(store, labs);
  const turn = await send(record, "m1", "Start.");
  const queued = await submit(record, "s1", {
    kind: "message",
    text: "Focus.",
  });
  assert.ok(queued.kind === "accepted");
  assert.equal(queued.startTurn, null);
  assert.deepEqual(
    record.view().entries.map((entry) => entry.id),
    ["input:m1"]
  );
  const reopened = await crashAndReopen(store, labs, record.view().id);
  t.after(() => reopened.store.close());
  assert.equal(
    recordRecovery(reopened.record.view()).kind,
    "continue-required"
  );
  assert.deepEqual(
    reopened.record.receipt(command("s1"), { kind: "message", text: "Focus." }),
    queued.receipt
  );
  const continued = await submit(reopened.record, "c1", { kind: "continue" });
  assert.ok(continued.kind === "accepted" && continued.startTurn);
  await reopened.record.commit({
    kind: "deliver-steers",
    now: 30,
    turn: continued.startTurn,
  });
  await reopened.record.commit({
    kind: "deliver-steers",
    now: 31,
    turn: continued.startTurn,
  });
  assert.equal(
    reopened.record.view().entries.filter((entry) => entry.id === "input:s1")
      .length,
    1
  );
  assert.deepEqual(reopened.record.view().queuedSteers, []);
  const delivered = await crashAndReopen(
    reopened.store,
    labs,
    record.view().id
  );
  t.after(() => delivered.store.close());
  assert.deepEqual(delivered.record.view().queuedSteers, []);
  assert.equal(
    delivered.record.view().entries.filter((entry) => entry.id === "input:s1")
      .length,
    1
  );
  const c2 = await submit(delivered.record, "c2", { kind: "continue" });
  assert.ok(c2.kind === "accepted" && c2.startTurn);
  await submit(delivered.record, "s2", { kind: "message", text: "Discard." });
  const dismissed = await submit(delivered.record, "d1", {
    kind: "dismiss-steer",
    steer: "input:s2",
  });
  assert.ok(dismissed.kind === "accepted");
  const final = await crashAndReopen(delivered.store, labs, record.view().id);
  t.after(() => final.store.close());
  assert.deepEqual(final.record.view().queuedSteers, []);
  assert.deepEqual(
    final.record.receipt(command("d1"), {
      kind: "dismiss-steer",
      steer: "input:s2",
    }),
    dismissed.receipt
  );
  assert.ok(
    !final.record.view().entries.some((entry) => entry.id === "input:s2")
  );
  assert.ok(turn);
});

test("a steer stranded at a final poll offers explicit Continue even after a complete prose reply", async (t) => {
  const labs = await labsDirectory();
  t.after(() => removeLabs(labs));
  const store = await openStore(labs, join(labs, "../learning"));
  t.after(() => store.close());
  const record = await createRecord(store, labs);
  const turn = await send(record, "m", "Start.");
  await end(record, turn, "reply", assistant("Done."));
  await submit(record, "s", { kind: "message", text: "One more." });
  await settle(record, turn);
  assert.equal(recordRecovery(record.view()).kind, "continue-required");
  const resumed = await submit(record, "c", { kind: "continue" });
  assert.ok(resumed.kind === "accepted" && resumed.startTurn);
  assert.equal(
    record.view().entries.at(-1)?.id,
    "reply",
    "no synthetic Continue competes with learner words"
  );
});

test("queued input is exclusive to its exact receipt; malformed/duplicated queue state is refused on decode", async (t) => {
  const labs = await labsDirectory();
  t.after(() => removeLabs(labs));
  const store = await openStore(labs, join(labs, "../learning"));
  t.after(() => store.close());
  const record = await createRecord(store, labs);
  await send(record, "m", "Start.");
  await submit(record, "s", { kind: "message", text: "Focus." });
  const file = JSON.parse(
    await readFile(sessionPath(labs, record.view().id), "utf8")
  );
  assert.doesNotThrow(() => decodeFile(file));
  const [steer] = file.queuedSteers;
  assert.throws(() => decodeFile({ ...file, queuedSteers: [steer, steer] }));
  assert.throws(() =>
    decodeFile({ ...file, queuedSteers: [{ ...steer, text: "Forged" }] })
  );
  assert.throws(() =>
    decodeFile({ ...file, queuedSteers: [{ ...steer, id: "input:missing" }] })
  );
});
