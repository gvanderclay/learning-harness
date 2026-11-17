import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { learningPhase, openStore } from "../src/index.ts";
import {
  assistant,
  call,
  createHistorical,
  end,
  labsDirectory,
  removeLabs,
  result,
  send,
  settle,
} from "./support.ts";

const assessment = { strands: [] };

test("late Abort amends only the same current completed turn and disables automatic handoff durably", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await createHistorical(store, root, {
    createId: "late-abort",
    mechanics: "choice",
  });
  const turn = await send(record, "opening", "Understand caching.");
  const tool = call("probe_done", { assessment }, "done");
  await end(record, turn, "done", assistant([tool]));
  await end(
    record,
    turn,
    "result",
    result(tool, {
      details: {
        event: {
          assessment,
          id: "conclusion",
          source: { assistantId: "done", ordinal: 0 },
          type: "probe-concluded",
        },
        ok: true,
      },
    })
  );
  await settle(record, turn);
  await record.commit({ kind: "settle", now: 80, outcome: "aborted", turn });
  assert.deepEqual(record.view().turn, {
    id: turn,
    kind: "settled",
    outcome: "aborted",
  });
  assert.deepEqual(record.view().teacherHandoff, {
    automatic: false,
    conclusionId: "conclusion",
    kind: "pending",
  });
  await record.commit({ kind: "teacher-handoff", now: 90 });
  assert.equal(record.view().turn.kind, "settled");
  const next = await send(record, "retry", "Continue explicitly.");
  await assert.rejects(
    record.commit({ kind: "settle", now: 100, outcome: "aborted", turn })
  );
  assert.deepEqual(record.view().turn, {
    command: "retry",
    id: next,
    kind: "unfinished",
  });
});

test("raw invalid tagged teacher call with no retry advances snapshot/discovery phase identically, even aborted", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await createHistorical(store, root, {
    createId: "raw-phase",
    mechanics: "choice",
  });
  const probe = await send(record, "opening", "Understand caching.");
  await end(
    record,
    probe,
    "premature",
    assistant([call("quiz", { nodeId: "before-conclusion" }, "pre")], "aborted")
  );
  assert.equal(learningPhase(record.view().entries), "probe");
  const tool = call("probe_done", { assessment }, "done");
  await end(record, probe, "done", assistant([tool]));
  await end(
    record,
    probe,
    "result",
    result(tool, {
      details: {
        event: {
          assessment,
          id: "conclusion",
          source: { assistantId: "done", ordinal: 0 },
          type: "probe-concluded",
        },
        ok: true,
      },
    })
  );
  await settle(record, probe);
  assert.equal(learningPhase(record.view().entries), "plan");
  await record.commit({ kind: "teacher-handoff", now: 70 });
  const { turn } = record.view();
  assert.ok(turn.kind === "unfinished");
  await end(
    record,
    turn.id,
    "invalid",
    assistant([call("quiz", { nodeId: "not-in-map" }, "invalid")], "aborted")
  );
  await settle(record, turn.id, "aborted");
  assert.equal(record.view().questions.length, 0);
  assert.equal(learningPhase(record.view().entries), "teach");
  assert.equal(
    (await store.listLearning()).learningSessions[0]?.phase,
    "teach"
  );
  await store.close();
  const reopenedStore = await openStore(root, join(root, "../learning"));
  t.after(() => reopenedStore.close());
  const reopened = await reopenedStore.open(record.view().id);
  assert.ok(reopened);
  assert.equal(learningPhase(reopened.record.view().entries), "teach");
  assert.equal(
    (await reopenedStore.listLearning()).learningSessions[0]?.phase,
    "teach"
  );
});
