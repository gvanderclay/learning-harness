import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { openStore } from "../src/index.ts";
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
  submit,
} from "./support.ts";

const assessment = { strands: [] };
test("automatic handoff chooses a deterministic unused suffix when a learner receipt owns its candidate", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await createHistorical(store, root, {
    createId: "collision-before",
    mechanics: "choice",
  });
  const base = "teacher-handoff:assessment";
  const first = await send(record, base, "Start from my goal.");
  await end(
    record,
    first,
    "intro",
    assistant("I'll probe your understanding.")
  );
  await settle(record, first);
  const second = await send(record, `${base}:1`, "Ready.");
  await end(record, second, "intro-2", assistant("One more clarification."));
  await settle(record, second);
  const prober = await send(record, "conclude", "Please conclude.");
  const tool = call("probe_done", { assessment }, "done");
  await end(record, prober, "done", assistant([tool]));
  await end(
    record,
    prober,
    "done-result",
    result(tool, {
      details: {
        event: {
          assessment,
          id: "assessment",
          source: { assistantId: "done", ordinal: 0 },
          type: "probe-concluded",
        },
        ok: true,
      },
    })
  );
  await settle(record, prober);
  await record.commit({ kind: "teacher-handoff", now: 80 });
  const { turn } = record.view();
  assert.ok(turn.kind === "unfinished");
  assert.equal(turn.id, `turn:${base}:2`);
  const handoff = record.view().teacherHandoff;
  assert.ok(handoff.kind === "consumed");
  assert.equal(handoff.turn, turn.id);
  assert.equal(
    record.view().entries.filter((entry) => entry.kind === "probe-handoff")
      .length,
    1
  );
  const before = record.view().revision;
  await record.commit({ kind: "teacher-handoff", now: 90 });
  assert.equal(record.view().revision, before);
});

test("a future learner input cannot reuse the consumed internal turn, including use-lab before any material read", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await createHistorical(store, root, {
    createId: "collision-after",
    mechanics: "choice",
  });
  const prober = await send(record, "opening", "Understand dependencies.");
  const tool = call("probe_done", { assessment }, "done");
  await end(record, prober, "done", assistant([tool]));
  await end(
    record,
    prober,
    "done-result",
    result(tool, {
      details: {
        event: {
          assessment,
          id: "assessment",
          source: { assistantId: "done", ordinal: 0 },
          type: "probe-concluded",
        },
        ok: true,
      },
    })
  );
  await settle(record, prober);
  await record.commit({ kind: "teacher-handoff", now: 80 });
  const { turn } = record.view();
  assert.ok(turn.kind === "unfinished");
  await end(record, turn.id, "teacher", assistant("Let's plan a route."));
  await settle(record, turn.id);
  const before = record.view();
  for (const input of [
    { kind: "message", text: "Do not alias." },
    { kind: "use-lab", lab: "missing-spec" },
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: verify both payloads independently against the unchanged state.
    const rejected = await submit(record, "teacher-handoff:assessment", input);
    assert.deepEqual(rejected, { kind: "conflict", reason: "id-reused" });
    assert.equal(record.view(), before);
  }
  const explicit = await submit(record, "fresh", {
    kind: "message",
    text: "Approve route.",
  });
  assert.ok(explicit.kind === "accepted" && explicit.startTurn);
  assert.notEqual(explicit.startTurn, turn.id);
});
