import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rmdir, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { after, describe, it } from "node:test";
import { questionFromCall, reveal } from "@learning-harness/questions";
import {
  openStore,
  type RecordHandle,
  type RecordStore,
} from "../src/index.ts";
import {
  HANDOFF_TEXT,
  QUESTION_INTERRUPTED_TEXT,
  TOOL_INTERRUPTED_TEXT,
} from "../src/texts.ts";
import {
  assistant,
  call,
  command,
  crashAndReopen,
  createRecord,
  end,
  invalidProbeArgs,
  labsDirectory,
  placeholderFor,
  probeArgs,
  type Reopened,
  removeLabs,
  result,
  send,
  sessionPath,
  settle,
  submit,
} from "./support.ts";

/** Saves the file as the code before ticket 06's review fix did: a card for a question asked after the conclusion. */
async function giveCard(path: string, assistantId: string): Promise<void> {
  const file = JSON.parse(await readFile(path, "utf8"));
  const asked = file.entries.find(
    (entry: { id: string }) => entry.id === assistantId
  );
  const built = questionFromCall(question, { assistantId, ordinal: 0 }, 10);
  assert.ok(built.kind === "valid");
  asked.questions = [built.entry];
  await writeFile(path, JSON.stringify(file));
}

const stores: RecordStore[] = [];
const labsDirectories: string[] = [];
after(async () => {
  await Promise.all(stores.map((store) => store.close()));
  await Promise.all(labsDirectories.map(removeLabs));
});

async function session(): Promise<{
  readonly crash: () => Promise<Reopened>;
  readonly labs: string;
  readonly record: RecordHandle;
}> {
  const labs = await labsDirectory();
  labsDirectories.push(labs);
  const store = await openStore(labs);
  const record = await createRecord(store);
  return {
    crash: async () => {
      const reopened = await crashAndReopen(store, labs, record.view().id);
      stores.push(reopened.store);
      return reopened;
    },
    labs,
    record,
  };
}

const note = call("note", { text: "first miss" }, "n1");
const question = call("probe", probeArgs, "p1");
const conclude = call(
  "probe_done",
  { assessment: { strands: [{ assessment: "solid", strand: "misses" }] } },
  "d1"
);
const conclusion = {
  event: {
    assessment: { strands: [{ assessment: "solid", strand: "misses" }] },
    id: "conclusion-1",
    source: { assistantId: "a1", ordinal: 0 },
    type: "probe-concluded",
  },
  ok: true,
};

describe("crash table", () => {
  it("before the acceptance rename: the command is absent, the dead temp is removed, and the same id is accepted on retry", async () => {
    const { crash, labs, record } = await session();
    const path = sessionPath(labs, record.view().id);
    const before = record.view();
    await writeFile(`${path}.4242.tmp`, '{"version":1,"entries":[');

    const { record: reopened, repair } = await crash();
    assert.deepEqual(repair.interrupted, []);
    assert.deepEqual(reopened.view().entries, before.entries);
    assert.equal(reopened.view().revision, before.revision);
    assert.deepEqual(await readdir(dirname(path)), [basename(path)]);
    const input = { kind: "message", text: "Start this lab." } as const;
    assert.equal(reopened.receipt(command("m1"), input), null);
    const retried = await submit(reopened, "m1", input);
    assert.ok(retried.kind === "accepted" && retried.startTurn);
  });

  it("after acceptance, before the agent request: the learner's message is saved and Continue is required", async () => {
    const { crash, record } = await session();
    const turn = await send(record, "m1", "Start this lab.");

    const { record: reopened } = await crash();
    const last = reopened.view().entries.at(-1);
    assert.ok(last?.kind === "user" && last.origin === "learner");
    assert.equal(last.message.content, "Start this lab.");
    assert.deepEqual(reopened.view().turn, { id: turn, kind: "interrupted" });
    const resumed = await submit(reopened, "c1", { kind: "continue" });
    assert.ok(resumed.kind === "accepted" && resumed.startTurn);
    assert.equal(resumed.view.entries.length, reopened.view().entries.length);
  });

  it("during assistant streaming: completed messages stay, the partial one is gone, and Continue is required", async () => {
    const { crash, record } = await session();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([note]));
    await end(record, turn, "r1", result(note));

    const { record: reopened, repair } = await crash();
    assert.deepEqual(repair.interrupted, []);
    assert.deepEqual(
      reopened.view().entries.map((entry) => entry.id),
      ["lab-material", "input:m1", "a1", "r1"]
    );
    assert.equal(reopened.view().turn.kind, "interrupted");
    const resumed = await submit(reopened, "c1", { kind: "continue" });
    assert.ok(resumed.kind === "accepted" && resumed.startTurn);
  });

  it("after the question-call commit, before its placeholder: the card is pending and nothing runs", async () => {
    const { crash, record } = await session();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([question]));

    const { record: reopened, repair } = await crash();
    assert.deepEqual(repair.interrupted, []);
    assert.deepEqual(
      reopened.view().questions.map((state) => state.kind),
      ["pending"]
    );
    assert.deepEqual(reopened.view().turn, {
      id: turn,
      kind: "settled",
      outcome: "complete",
    });
    assert.deepEqual(
      await submit(reopened, "m2", { kind: "message", text: "hi" }),
      { kind: "conflict", reason: "pending-question" }
    );
    assert.deepEqual(await submit(reopened, "c1", { kind: "continue" }), {
      kind: "conflict",
      reason: "cannot-continue",
    });
  });

  it("during a mixed batch: the error result cancels the invalid call, the missing sibling is interrupted, the valid final card survives", async () => {
    const { crash, record } = await session();
    const invalid = call("probe", invalidProbeArgs, "p2");
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([question, invalid, note]));
    await end(record, turn, "x1", placeholderFor(question));
    await end(
      record,
      turn,
      "r2",
      result(invalid, { isError: true, text: "Invalid tool input" })
    );

    const { record: reopened, repair } = await crash();
    assert.deepEqual(repair.interrupted, [{ assistantId: "a1", ordinal: 2 }]);
    const view = reopened.view();
    assert.deepEqual(
      view.questions.map((state) => [state.entry.source.ordinal, state.kind]),
      [[0, "pending"]]
    );
    const closed = view.entries.at(-1);
    assert.ok(closed?.kind === "tool" && closed.message.isError);
    assert.equal(closed.message.toolCallId, "n1");
    assert.equal(view.turn.kind, "settled");
  });

  it("during a mixed batch the model retried: the superseded card is interrupted and only the retry is pending", async () => {
    const { crash, record } = await session();
    const invalid = call("probe", invalidProbeArgs, "p2");
    const retry = call("probe", probeArgs, "p3");
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([question, invalid]));
    await end(record, turn, "x1", placeholderFor(question));
    await end(
      record,
      turn,
      "r2",
      result(invalid, { isError: true, text: "Invalid tool input" })
    );
    await end(record, turn, "a2", assistant([retry]));

    const { record: reopened, repair } = await crash();
    assert.deepEqual(repair.interrupted, []);
    assert.deepEqual(
      reopened
        .view()
        .questions.map((state) => [state.entry.source, state.kind]),
      [
        [{ assistantId: "a1", ordinal: 0 }, "rejected"],
        [{ assistantId: "a2", ordinal: 0 }, "pending"],
      ]
    );
    const [superseded] = reopened.view().questions;
    assert.ok(superseded?.kind === "rejected");
    assert.equal(superseded.reason, QUESTION_INTERRUPTED_TEXT);
  });

  it("after the answer commit, before the reaction: the exact answer and its reveal come back, and Continue is required", async () => {
    const { crash, record } = await session();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([question]));
    await settle(record, turn);
    const [pending] = record.view().questions;
    assert.ok(pending);
    const answered = await submit(record, "q1", {
      answer: {
        confidence: 80,
        kind: "submit",
        thinking: "Closest orbit.",
        values: ["Mercury"],
      },
      kind: "answer",
      question: pending.entry.id,
    });
    assert.ok(answered.kind === "accepted" && answered.startTurn);

    const { record: reopened } = await crash();
    const [state] = reopened.view().questions;
    assert.ok(state?.kind === "answered" && state.answer.kind === "probe");
    assert.deepEqual(state.answer.values, ["Mercury"]);
    assert.equal(state.answer.correct, true);
    assert.equal(state.answer.confidence, 80);
    assert.equal(state.answer.thinking, "Closest orbit.");
    assert.deepEqual(reveal(state.entry, state.answer), {
      correctValues: ["Mercury"],
      explanation: "Mercury is the innermost planet.",
      kind: "probe",
    });
    assert.deepEqual(reopened.view().turn, {
      id: answered.startTurn,
      kind: "interrupted",
    });
    const resumed = await submit(reopened, "c1", { kind: "continue" });
    assert.equal(resumed.kind, "accepted");
  });

  it("after a bare probe_done call: the call is closed as interrupted and the probe goes on", async () => {
    const { crash, record } = await session();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([conclude]));

    const { record: reopened, repair } = await crash();
    assert.deepEqual(repair, {
      addedHandoff: false,
      interrupted: [{ assistantId: "a1", ordinal: 0 }],
      reposed: [],
    });
    const view = reopened.view();
    const closed = view.entries.at(-1);
    assert.ok(closed?.kind === "tool" && closed.message.isError);
    assert.equal(closed.message.toolName, "probe_done");
    assert.deepEqual(closed.message.content, [
      { text: TOOL_INTERRUPTED_TEXT, type: "text" },
    ]);
    assert.deepEqual(view.phaseEvents, []);
    assert.equal(view.turn.kind, "interrupted");
  });

  it("after a successful conclusion, before the closing sentence: one handoff is added and the session is teacher-ready", async () => {
    const { crash, record } = await session();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([conclude]));
    await end(record, turn, "r1", result(conclude, { details: conclusion }));

    const { record: reopened, repair } = await crash();
    assert.equal(repair.addedHandoff, true);
    const view = reopened.view();
    assert.deepEqual(
      view.phaseEvents.map((event) => event.id),
      ["conclusion-1"]
    );
    const marker = view.entries.at(-1);
    assert.ok(marker?.kind === "probe-handoff");
    assert.equal(marker.conclusionId, "conclusion-1");
    assert.equal(marker.content, HANDOFF_TEXT);
    assert.deepEqual(view.turn, {
      id: turn,
      kind: "settled",
      outcome: "complete",
    });
  });

  it("during and after the marker save: both paths end at the same single marker", async () => {
    const settled = await session();
    const settledTurn = await send(settled.record, "m1", "Start this lab.");
    await end(settled.record, settledTurn, "a1", assistant([conclude]));
    await end(
      settled.record,
      settledTurn,
      "r1",
      result(conclude, { details: conclusion })
    );
    await end(
      settled.record,
      settledTurn,
      "a2",
      assistant("Thanks, that is enough.")
    );
    await settle(settled.record, settledTurn);
    const afterSave = await settled.crash();
    assert.equal(afterSave.repair.addedHandoff, false);

    const interrupted = await session();
    const turn = await send(interrupted.record, "m1", "Start this lab.");
    await end(interrupted.record, turn, "a1", assistant([conclude]));
    await end(
      interrupted.record,
      turn,
      "r1",
      result(conclude, { details: conclusion })
    );
    await end(
      interrupted.record,
      turn,
      "a2",
      assistant("Thanks, that is enough.")
    );
    const path = sessionPath(interrupted.labs, interrupted.record.view().id);
    await writeFile(`${path}.4242.tmp`, await readFile(path, "utf8"));
    const duringSave = await interrupted.crash();
    assert.equal(duringSave.repair.addedHandoff, true);

    const markers = [afterSave, duringSave].map(({ record: reopened }) =>
      reopened
        .view()
        .entries.flatMap((entry) =>
          entry.kind === "probe-handoff" ? [entry.id] : []
        )
    );
    assert.deepEqual(markers, [
      ["handoff:conclusion-1"],
      ["handoff:conclusion-1"],
    ]);
  });

  for (const written of ["this record", "a record that gave it a card"]) {
    it(`after a question asked past the conclusion, saved by ${written}: it gets no pending card and is closed before the one handoff, whether the turn settled or crashed`, async () => {
      const reopened = await Promise.all(
        [true, false].map(async (settles) => {
          const { crash, labs, record } = await session();
          const turn = await send(record, "m1", "Start this lab.");
          await end(record, turn, "a1", assistant([conclude]));
          await end(
            record,
            turn,
            "r1",
            result(conclude, { details: conclusion })
          );
          await end(record, turn, "a2", assistant([question]));
          if (settles) {
            await settle(record, turn);
          }
          if (written !== "this record") {
            await giveCard(sessionPath(labs, record.view().id), "a2");
          }
          return await crash();
        })
      );
      for (const { record } of reopened) {
        const view = record.view();
        assert.deepEqual(
          view.questions.map((state) => state.kind),
          written === "this record" ? [] : ["rejected"]
        );
        assert.deepEqual(view.entries.map((entry) => entry.id).slice(-3), [
          "a2",
          "interrupted:a2:0",
          "handoff:conclusion-1",
        ]);
        const closed = view.entries.at(-2);
        assert.ok(closed?.kind === "tool" && closed.message.isError);
        assert.deepEqual(closed.message.content, [
          { text: QUESTION_INTERRUPTED_TEXT, type: "text" },
        ]);
        assert.equal(view.turn.kind, "settled");
      }
    });
  }

  it("during an abort: completed facts stay, aborted calls are never closed, and the learner can continue", async () => {
    const { crash, record } = await session();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([note], "aborted"));
    await settle(record, turn, "aborted");

    const { record: reopened, repair } = await crash();
    assert.deepEqual(repair.interrupted, []);
    assert.deepEqual(
      reopened.view().entries.map((entry) => entry.kind),
      ["user", "user", "assistant"]
    );
    assert.deepEqual(reopened.view().turn, {
      id: turn,
      kind: "settled",
      outcome: "aborted",
    });
    const resumed = await submit(reopened, "c1", { kind: "continue" });
    assert.equal(resumed.kind, "accepted");
  });

  it("after a write failure: the saved call is closed as interrupted and Continue is required", async () => {
    const { crash, labs, record } = await session();
    const turn = await send(record, "m1", "Start this lab.");
    await end(record, turn, "a1", assistant([note]));
    const path = sessionPath(labs, record.view().id);
    await mkdir(`${path}.${process.pid}.tmp`);
    await assert.rejects(end(record, turn, "r1", result(note)));
    await rmdir(`${path}.${process.pid}.tmp`);

    const { record: reopened, repair } = await crash();
    assert.deepEqual(repair.interrupted, [{ assistantId: "a1", ordinal: 0 }]);
    const closed = reopened.view().entries.at(-1);
    assert.ok(closed?.kind === "tool" && closed.message.isError);
    assert.equal(reopened.view().turn.kind, "interrupted");
  });
});
