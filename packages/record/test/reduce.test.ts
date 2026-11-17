import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { compactForModel } from "@learning-harness/questions";
import {
  openStore,
  type RecordHandle,
  type RecordStore,
} from "../src/index.ts";
import { RESUME_TEXT } from "../src/texts.ts";
import {
  assistant,
  call,
  command,
  crashAndReopen,
  createRecord,
  end,
  labsDirectory,
  placeholderFor,
  probeArgs,
  removeLabs,
  result,
  send,
  settle,
  submit,
} from "./support.ts";

const unfinished = /unfinished/u;
const questionOpen = /question is open/u;
const otherCall = /a call other than its own/u;
const alreadyConcluded = /already concluded/u;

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

const hello = { kind: "message", text: "hello" } as const;
const first = call("probe", probeArgs, "p1");
const second = call("ask_user_question", { question: "Ready?" }, "p2");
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

async function askBoth(record: RecordHandle) {
  const turn = await send(record, "m1", "Start this lab.");
  await end(record, turn, "a1", assistant([first, second]));
  await end(record, turn, "x1", placeholderFor(first));
  await end(record, turn, "x2", placeholderFor(second));
  await settle(record, turn);
  return record.view().questions.map((state) => state.entry.id);
}

describe("commands", () => {
  it("an exact replay returns the saved receipt without another save; a changed payload is id-reused", async () => {
    const { record } = await fresh();
    const accepted = await submit(record, "m1", hello);
    assert.ok(accepted.kind === "accepted");
    const replay = await submit(record, "m1", hello);
    assert.deepEqual(replay, { ...accepted, startTurn: null });
    assert.equal(record.view().revision, accepted.receipt.revision);
    assert.deepEqual(record.receipt(command("m1"), hello), accepted.receipt);
    assert.deepEqual(
      await submit(record, "m1", { kind: "message", text: "other" }),
      { kind: "conflict", reason: "id-reused" }
    );
    assert.equal(
      record.receipt(command("m1"), { kind: "message", text: "other" }),
      "id-reused"
    );
    assert.equal(record.receipt(command("m2"), hello), null);
  });

  it("non-steering commands while the turn is unfinished remain a caller bug and do not save", async () => {
    const { record } = await fresh();
    await send(record, "m1", "first");
    const before = record.view();
    await assert.rejects(
      submit(record, "m2", { kind: "continue" }),
      unfinished
    );
    assert.equal(record.view(), before);
  });
});

describe("answers", () => {
  it("siblings defer the reaction until the last one is answered; each result joins its own batch", async () => {
    const { record } = await fresh();
    const [one, two] = await askBoth(record);
    assert.ok(one && two);
    const firstAnswer = await submit(record, "q2", {
      answer: { kind: "submit", values: ["anything"] },
      kind: "answer",
      question: two,
    });
    assert.ok(firstAnswer.kind === "accepted");
    assert.equal(firstAnswer.startTurn, null);
    assert.equal(firstAnswer.receipt.turn, null);
    assert.equal(record.view().turn.kind, "settled");

    const last = await submit(record, "q1", {
      answer: { kind: "skip" },
      kind: "answer",
      question: one,
    });
    assert.ok(last.kind === "accepted" && last.startTurn);
    assert.deepEqual(last.view.turn, {
      command: "q1",
      id: last.startTurn,
      kind: "unfinished",
    });
    const tools = last.view.entries.flatMap((entry) =>
      entry.kind === "tool" ? [entry] : []
    );
    assert.deepEqual(
      tools.map((entry) => [entry.source.ordinal, entry.message.toolCallId]),
      [
        [1, "p2"],
        [0, "p1"],
      ]
    );
    const [skipped] = last.view.questions;
    assert.ok(skipped?.kind === "answered");
    assert.equal(skipped.answer.kind, "skipped");
    assert.deepEqual(tools[1]?.message.content, [
      { text: compactForModel(skipped.answer), type: "text" },
    ]);
  });

  it("unknown and already-answered questions are refused", async () => {
    const { record } = await fresh();
    const [one] = await askBoth(record);
    assert.ok(one);
    const skip = { answer: { kind: "skip" }, kind: "answer" } as const;
    assert.deepEqual(
      await submit(record, "q0", { ...skip, question: "nope" as typeof one }),
      { kind: "unknown-question" }
    );
    await submit(record, "q1", { ...skip, question: one });
    assert.deepEqual(await submit(record, "q1b", { ...skip, question: one }), {
      kind: "conflict",
      reason: "already-answered",
    });
  });
});

describe("message ends", () => {
  it("question placeholders and system messages are never saved", async () => {
    const { record } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([first]));
    const { revision } = record.view();
    await end(record, turn, "x1", placeholderFor(first));
    await record.commit({
      kind: "message-end",
      message: { content: "phase prompt", role: "system", timestamp: 1 },
      messageId: "s1",
      turn,
    });
    assert.equal(record.view().revision, revision);
    assert.deepEqual(
      record.view().questions.map((state) => state.kind),
      ["pending"]
    );
  });

  it("a probe_done refusal is saved without a conclusion", async () => {
    const { record } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([conclude]));
    await end(
      record,
      turn,
      "r1",
      result(conclude, { details: { error: "A question is open.", ok: false } })
    );
    assert.deepEqual(record.view().phaseEvents, []);
    await settle(record, turn);
    assert.equal(
      record.view().entries.some((entry) => entry.kind === "probe-handoff"),
      false
    );
  });

  it("a conclusion while a question of the same batch is open is refused", async () => {
    const { record } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([first, conclude]));
    const success = conclusion("a1");
    await assert.rejects(
      end(
        record,
        turn,
        "r1",
        result(conclude, {
          details: {
            ...success,
            event: {
              ...success.event,
              source: { assistantId: "a1", ordinal: 1 },
            },
          },
        })
      ),
      questionOpen
    );
  });

  it("a conclusion that names another call is refused", async () => {
    const { record } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([conclude]));
    await assert.rejects(
      end(record, turn, "r1", result(conclude, { details: conclusion("a0") })),
      otherCall
    );
  });

  it("settling a concluded turn appends exactly one handoff, which a second conclusion cannot follow", async () => {
    const { record } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([conclude]));
    await end(
      record,
      turn,
      "r1",
      result(conclude, { details: conclusion("a1") })
    );
    const again = call("probe_done", {}, "d2");
    await end(record, turn, "a2", assistant([again]));
    await assert.rejects(
      end(record, turn, "r2", result(again, { details: conclusion("a2") })),
      alreadyConcluded
    );
    await settle(record, turn);
    const handoffs = record
      .view()
      .entries.filter((entry) => entry.kind === "probe-handoff");
    assert.equal(handoffs.length, 1);
    assert.deepEqual(record.view().turn, {
      id: turn,
      kind: "settled",
      outcome: "complete",
    });
  });
});

describe("continue", () => {
  it("after a completed reply in an interrupted turn, Continue adds a resume marker so the model has input to answer", async () => {
    const { labs, record, store } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant("Here is the lab."));
    const { record: reopened, store: next } = await crashAndReopen(
      store,
      labs,
      record.view().id
    );
    stores.push(next);
    const resumed = await submit(reopened, "c1", { kind: "continue" });
    assert.ok(resumed.kind === "accepted" && resumed.startTurn);
    const marker = resumed.view.entries.at(-1);
    assert.ok(marker?.kind === "user" && marker.origin === "resume");
    assert.equal(marker.message.content, RESUME_TEXT);
  });

  it("after a completed reply in a settled turn, there is nothing to continue", async () => {
    const { record } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant("Here is the lab."));
    await settle(record, turn);
    assert.deepEqual(await submit(record, "c1", { kind: "continue" }), {
      kind: "conflict",
      reason: "cannot-continue",
    });
  });

  it("after a failed response, Continue starts from the learner's saved input without a marker", async () => {
    const { record } = await fresh();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant("partial", "error"));
    await settle(record, turn, "failed");
    const resumed = await submit(record, "c1", { kind: "continue" });
    assert.ok(resumed.kind === "accepted");
    assert.equal(resumed.view.entries.at(-1)?.id, "a1");
  });
});
