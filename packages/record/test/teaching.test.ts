import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { reveal } from "@learning-harness/questions";
import { decodeFile } from "../src/file.ts";
import {
  openStore,
  planFromMermaid,
  type RecordHandle,
  type TurnId,
} from "../src/index.ts";
import { repair } from "../src/repair.ts";
import {
  assistant,
  call,
  createHistorical,
  end,
  labsDirectory,
  probeArgs,
  removeLabs,
  result,
  send,
  settle,
  submit,
} from "./support.ts";

const tagPattern = /save-time plan tag/u;
async function conclusion(record: RecordHandle) {
  const turn = await send(record, "opening", "Understand dependencies.");
  const done = call("probe_done", { assessment: { strands: [] } }, "done");
  await end(record, turn, "conclusion-call", assistant([done]));
  await end(
    record,
    turn,
    "conclusion-result",
    result(done, {
      details: {
        event: {
          assessment: { strands: [] },
          id: "assessment",
          source: { assistantId: "conclusion-call", ordinal: 0 },
          type: "probe-concluded",
        },
        ok: true,
      },
    })
  );
  return turn;
}
async function consume(record: RecordHandle): Promise<TurnId> {
  const saved = await record.commit({ kind: "teacher-handoff", now: 70 });
  assert.equal(saved.kind, "committed");
  const { turn } = record.view();
  assert.equal(turn.kind, "unfinished");
  assert.ok(turn.kind === "unfinished");
  return turn.id;
}
async function map(
  record: RecordHandle,
  turn: TurnId,
  id = "map",
  mermaid = "graph TD\na[First] --> b[Second]"
) {
  const tool = call("plan_init", { mermaid }, id);
  await end(record, turn, id, assistant([tool]));
  await end(
    record,
    turn,
    `${id}-result`,
    result(tool, { details: planFromMermaid(mermaid) })
  );
}
async function fixture(
  t: { after: (fn: () => Promise<unknown>) => void },
  mechanics: "choice" | "recall" = "choice"
) {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await createHistorical(store, root, {
    createId: "teacher",
    mechanics,
  });
  const path = join(root, "../learning", "lessons", `${record.view().id}.json`);
  return { path, record, root, store };
}

test("handoff intent is saved only at settlement; consumption is exactly once", async (t) => {
  const { record, path } = await fixture(t);
  const turn = await conclusion(record);
  assert.deepEqual(record.view().teacherHandoff, { kind: "none" });
  const early = await record.commit({ kind: "teacher-handoff", now: 40 });
  assert.equal(early.kind, "committed");
  assert.equal(record.view().turn.kind, "unfinished");
  await settle(record, turn);
  assert.deepEqual(record.view().teacherHandoff, {
    automatic: true,
    conclusionId: "assessment",
    kind: "pending",
  });
  const durable = decodeFile(JSON.parse(await readFile(path, "utf8")));
  assert.equal(durable.teacherHandoff?.kind, "pending");
  const teacher = await consume(record);
  const before = record.view().revision;
  const twice = await record.commit({ kind: "teacher-handoff", now: 80 });
  assert.equal(twice.kind, "committed");
  assert.equal(record.view().revision, before);
  assert.deepEqual(record.view().turn, {
    command: "teacher-handoff:assessment",
    id: teacher,
    kind: "unfinished",
  });
  assert.equal(
    record.view().entries.filter((e) => e.kind === "probe-handoff").length,
    1
  );
});

for (const boundary of ["conclusion", "intent", "consumed"] as const) {
  test(`crash at ${boundary} restores explicit continuation, never another automatic teacher launch`, async (t) => {
    const { record, store, root, path } = await fixture(t);
    const turn = await conclusion(record);
    if (boundary !== "conclusion") {
      await settle(record, turn);
    }
    if (boundary === "consumed") {
      await consume(record);
    }
    await store.close();
    const reopenedStore = await openStore(root, join(root, "../learning"));
    t.after(() => reopenedStore.close());
    const reopened = await reopenedStore.open(record.view().id);
    assert.ok(reopened);
    const view = reopened.record.view();
    if (boundary === "consumed") {
      assert.equal(view.teacherHandoff.kind, "consumed");
      assert.equal(view.turn.kind, "interrupted");
    } else {
      assert.deepEqual(view.teacherHandoff, {
        automatic: false,
        conclusionId: "assessment",
        kind: "pending",
      });
    }
    const before = view.revision;
    await reopened.record.commit({ kind: "teacher-handoff", now: 90 });
    assert.equal(reopened.record.view().revision, before);
    const explicit = await submit(reopened.record, "explicit", {
      kind: "continue",
    });
    assert.ok(explicit.kind === "accepted" && explicit.startTurn);
    assert.equal(reopened.record.view().teacherHandoff.kind, "consumed");
    const raw = decodeFile(JSON.parse(await readFile(path, "utf8")));
    const repaired = repair(raw, 100);
    assert.equal(repair(repaired.next, 101).next, repaired.next);
  });
}

for (const outcome of ["aborted", "failed"] as const) {
  test(`a concluded ${outcome} prober has a durable nonautomatic handoff and explicit message consumes it`, async (t) => {
    const { record } = await fixture(t);
    const turn = await conclusion(record);
    await settle(record, turn, outcome);
    assert.deepEqual(record.view().teacherHandoff, {
      automatic: false,
      conclusionId: "assessment",
      kind: "pending",
    });
    const before = record.view().revision;
    await record.commit({ kind: "teacher-handoff", now: 80 });
    assert.equal(record.view().revision, before);
    await send(record, "retry", "Please continue.");
    assert.equal(record.view().teacherHandoff.kind, "consumed");
  });
}

for (const mechanics of ["choice", "recall"] as const) {
  test(`teacher ${mechanics} cards, answers and immutable keys survive crash and removal of their map node`, async (t) => {
    const { record, store, root, path } = await fixture(t, mechanics);
    const probe = await conclusion(record);
    await settle(record, probe);
    const teacher = await consume(record);
    await map(record, teacher);
    const name = mechanics === "choice" ? "quiz" : "explain";
    const args =
      mechanics === "choice"
        ? { ...probeArgs, nodeId: "a", type: "predict" }
        : {
            correctAnswer: "Immutable A reasoning",
            nodeId: "a",
            question: "Explain A",
            type: "predict",
          };
    await end(
      record,
      teacher,
      "teacher-question",
      assistant([call(name, args, "q")])
    );
    const [pending] = record.view().questions;
    assert.ok(pending?.kind === "pending");
    assert.equal(pending.entry.face.nodeId, "a");
    assert.equal(pending.entry.face.type, "predict");
    await store.close();
    const second = await openStore(root, join(root, "../learning"));
    t.after(() => second.close());
    const reopened = await second.open(record.view().id);
    assert.ok(reopened);
    const target = reopened.record;
    assert.equal(target.view().questions[0]?.kind, "pending");
    assert.equal(target.view().turn.kind, "settled");
    assert.equal(
      (await second.listLearning()).learningSessions[0]?.phase,
      "teach"
    );
    const answered = await submit(target, "answer", {
      answer: {
        confidence: 90,
        kind: "submit",
        text: "My reasoning",
        thinkingWhileReading: "Noted",
        values: ["Mercury"],
      },
      kind: "answer",
      question: pending.entry.id,
    });
    assert.ok(answered.kind === "accepted" && answered.startTurn);
    const [saved] = target.view().questions;
    assert.ok(saved?.kind === "answered");
    const originalReveal = reveal(saved.entry, saved.answer);
    const answerFile = decodeFile(JSON.parse(await readFile(path, "utf8")));
    assert.equal(repair(answerFile, 500).next.turn.kind, "interrupted");
    await map(
      target,
      answered.startTurn,
      "rewrite",
      "graph TD\nb[Renamed second]\nc[New]"
    );
    await settle(target, answered.startTurn);
    assert.equal(target.view().plans.length, 2);
    assert.deepEqual(
      target.view().currentPlan?.tree.nodes.map((n) => n.id),
      ["b", "c"]
    );
    await second.close();
    const third = await openStore(root, join(root, "../learning"));
    t.after(() => third.close());
    const final = await third.open(target.view().id);
    assert.ok(final);
    const [preserved] = final.record.view().questions;
    assert.ok(preserved?.kind === "answered");
    assert.deepEqual(preserved, saved);
    assert.deepEqual(reveal(preserved.entry, preserved.answer), originalReveal);
    // Historical tag validation is against the OLD map, never the rewrite.
    decodeFile(JSON.parse(await readFile(path, "utf8")));
    const invalidTurn = await send(final.record, "invalid", "Ask another.");
    await end(
      final.record,
      invalidTurn,
      "invalid-tag",
      assistant([call(name, args, "bad")])
    );
    assert.equal(final.record.view().questions.length, 1);
    await settle(final.record, invalidTurn);
    assert.equal(final.record.view().questions.length, 1);
  });
}

test("teacher ask questions survive settlement; prober questions after conclusion never open", async (t) => {
  const { record } = await fixture(t);
  const probe = await conclusion(record);
  await end(
    record,
    probe,
    "late-prober",
    assistant([call("probe", probeArgs, "late")])
  );
  assert.deepEqual(record.view().questions, []);
  await settle(record, probe);
  const turn = await consume(record);
  await end(
    record,
    turn,
    "confirm",
    assistant([
      call("ask_user_question", { question: "Approve this route?" }, "confirm"),
    ])
  );
  await settle(record, turn);
  assert.equal(record.view().questions[0]?.kind, "pending");
});

test("map save validates its result; a bare map call cannot fabricate a plan after crash", async (t) => {
  const { record, path } = await fixture(t);
  const probe = await conclusion(record);
  await settle(record, probe);
  const teacher = await consume(record);
  const tool = call("plan_init", { mermaid: "graph TD\na[A]" }, "map");
  await end(record, teacher, "map", assistant([tool]));
  await assert.rejects(
    end(
      record,
      teacher,
      "bad-result",
      result(tool, {
        details: {
          ok: true,
          tree: {
            edges: [],
            nodes: [{ id: "wrong", title: "Wrong" }],
            version: 1,
          },
        },
      })
    )
  );
  assert.equal(record.view().plans.length, 0);
  const raw = decodeFile(JSON.parse(await readFile(path, "utf8")));
  const repaired = repair(raw, 100);
  assert.equal(repaired.next.turn.kind, "interrupted");
  assert.equal(repaired.next.entries.at(-1)?.kind, "tool");
  assert.equal(repair(repaired.next, 101).next, repaired.next);
});

test("a same-batch map cannot validate a teacher question that was saved before its result", async (t) => {
  const { record } = await fixture(t);
  const probe = await conclusion(record);
  await settle(record, probe);
  const teacher = await consume(record);
  const tool = call("plan_init", { mermaid: "graph TD\na[A]" }, "map");
  await end(
    record,
    teacher,
    "batch",
    assistant([
      tool,
      call("quiz", { ...probeArgs, nodeId: "a", type: "check" }, "q"),
    ])
  );
  assert.equal(record.view().questions.length, 0);
  await end(
    record,
    teacher,
    "map-result",
    result(tool, { details: planFromMermaid("graph TD\na[A]") })
  );
  assert.equal(record.view().plans.length, 1);
  assert.equal(record.view().questions.length, 0);
});

test("repair reposes a lost teacher entry using the prefix map and rejects tampered historical tags", async (t) => {
  const { record, path } = await fixture(t);
  const probe = await conclusion(record);
  await settle(record, probe);
  const teacher = await consume(record);
  await map(record, teacher);
  await end(
    record,
    teacher,
    "q",
    assistant([call("quiz", { ...probeArgs, nodeId: "a", type: "check" }, "q")])
  );
  const raw = JSON.parse(await readFile(path, "utf8"));
  raw.entries.at(-1).questions = [];
  await writeFile(path, JSON.stringify(raw));
  const repaired = repair(decodeFile(raw), 100);
  assert.equal(repaired.report.reposed.length, 1);
  decodeFile(repaired.next);
  // An authored tag and its saved card must agree.
  const good = structuredClone(repaired.next);
  const last = good.entries.at(-1);
  assert.ok(last?.kind === "assistant");
  const corrupt = JSON.parse(JSON.stringify(good));
  corrupt.entries.at(-1).questions[0].face.nodeId = "b";
  assert.throws(() => decodeFile(corrupt), tagPattern);
});
