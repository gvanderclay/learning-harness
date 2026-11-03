import assert from "node:assert/strict";
import { mkdir, readFile, rmdir } from "node:fs/promises";
import { after, it } from "node:test";
import { openStore, type RecordStore } from "../src/index.ts";
import {
  assistant,
  call,
  command,
  createRecord,
  end,
  labsDirectory,
  removeLabs,
  result,
  send,
  sessionPath,
  settle,
} from "./support.ts";

const refusesCommits = /refuses commits until the session is reopened/u;
const notUnfinished = /not the record's unfinished turn/u;

const stores: RecordStore[] = [];
const labsDirectories: string[] = [];
after(async () => {
  await Promise.all(stores.map((store) => store.close()));
  await Promise.all(labsDirectories.map(removeLabs));
});

it("a failed write keeps the last saved state on disk and in memory, and the handle refuses every later commit; reopening repairs it like a crash", async () => {
  const labs = await labsDirectory();
  labsDirectories.push(labs);
  const store = await openStore(labs);
  stores.push(store);
  const record = await createRecord(store);
  const note = call("note", {}, "n1");
  const turn = await send(record, "m1", "Start this lab.");
  await end(record, turn, "a1", assistant([note]));
  const path = sessionPath(labs, record.view().id);
  const saved = await readFile(path, "utf8");
  const view = record.view();

  const blocker = `${path}.${process.pid}.tmp`;
  await mkdir(blocker);
  const failure = await end(record, turn, "r1", result(note)).then(
    () => assert.fail("the write should fail"),
    (error: unknown) => error
  );
  assert.ok(failure instanceof Error);
  assert.match(failure.message, refusesCommits);
  assert.equal(record.view(), view);
  assert.equal(await readFile(path, "utf8"), saved);

  await rmdir(blocker);
  await assert.rejects(settle(record, turn), (error) => error === failure);
  assert.deepEqual(
    record.receipt(command("m1"), { kind: "message", text: "Start this lab." }),
    { id: "m1", revision: 2, turn }
  );
  assert.equal(await readFile(path, "utf8"), saved);

  const reopened = await store.open(record.view().id);
  assert.ok(reopened);
  assert.notEqual(reopened.record, record);
  assert.deepEqual(reopened.repair.interrupted, [
    { assistantId: "a1", ordinal: 0 },
  ]);
  assert.deepEqual(reopened.record.view().entries.slice(0, -1), view.entries);
  assert.deepEqual(reopened.record.view().turn, {
    id: turn,
    kind: "interrupted",
  });
  await assert.rejects(
    end(reopened.record, turn, "r1", result(note)),
    notUnfinished
  );
});
