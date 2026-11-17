import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { openStore } from "../src/index.ts";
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

for (const scenario of [
  { name: "open question", waiting: "answer" },
  { name: "aborted last reply", waiting: "reply" },
  { name: "interrupted turn", waiting: "reply" },
  { name: "settled record", waiting: undefined },
  { name: "answered question", waiting: undefined },
  { name: "failed reply", waiting: "retry" },
  { name: "failed turn with an open question", waiting: "answer" },
  { name: "aborted after a completed reply", waiting: undefined },
  { name: "pending teacher handoff", waiting: "reply" },
  { name: "question missing its saved card", waiting: "answer" },
  { name: "question beside an interrupted tool", waiting: "answer" },
  { name: "aborted turn with an open question", waiting: "answer" },
] as const) {
  test(`learning summary waiting: ${scenario.name} matches open without writing repairs`, async (t) => {
    const root = await labsDirectory();
    t.after(() => removeLabs(root));
    const store = await openStore(root, join(root, "../learning"));
    t.after(() => store.close());
    const record = await createHistorical(store, root, {
      createId: "waiting",
      mechanics: "choice",
    });
    const turn = await send(record, "opening", "Understand cache misses.");
    const hasQuestion =
      scenario.name.includes("question") || scenario.name.includes("card");
    if (hasQuestion) {
      await end(
        record,
        turn,
        "question",
        assistant([
          call("probe", probeArgs, "q"),
          ...(scenario.name === "question beside an interrupted tool"
            ? [call("read", { path: "/reference" }, "read")]
            : []),
        ])
      );
    }
    switch (scenario.name) {
      case "open question":
        await settle(record, turn);
        break;
      case "aborted last reply":
        await end(
          record,
          turn,
          "stopped",
          assistant("Partial reply.", "aborted")
        );
        await settle(record, turn, "aborted");
        break;
      case "aborted turn with an open question":
        await settle(record, turn, "aborted");
        break;
      case "failed turn with an open question":
        await settle(record, turn, "failed");
        break;
      case "aborted after a completed reply":
        await end(
          record,
          turn,
          "response",
          assistant("A complete reply before Abort arrived.")
        );
        await settle(record, turn, "aborted");
        break;
      case "pending teacher handoff": {
        const done = call(
          "probe_done",
          { assessment: { strands: [] } },
          "done"
        );
        await end(record, turn, "conclusion", assistant([done]));
        await end(
          record,
          turn,
          "conclusion-result",
          result(done, {
            details: {
              event: {
                assessment: { strands: [] },
                id: "assessment",
                source: { assistantId: "conclusion", ordinal: 0 },
                type: "probe-concluded",
              },
              ok: true,
            },
          })
        );
        await settle(record, turn);
        break;
      }
      case "failed reply":
        await end(record, turn, "failed", assistant("Partial reply.", "error"));
        await settle(record, turn, "failed");
        break;
      case "answered question": {
        await settle(record, turn);
        const [question] = record.view().questions;
        assert.ok(question?.kind === "pending");
        const answer = await submit(record, "answer", {
          answer: { kind: "skip" },
          kind: "answer",
          question: question.entry.id,
        });
        assert.ok(answer.kind === "accepted" && answer.startTurn);
        await end(
          record,
          answer.startTurn,
          "response",
          assistant("Thanks for your answer.")
        );
        await settle(record, answer.startTurn);
        break;
      }
      case "settled record":
        await end(record, turn, "response", assistant("A settled reply."));
        await settle(record, turn);
        break;
      default:
        // Leave the durable turn ticket unfinished, just as a process crash would.
        break;
    }
    await store.close();
    const path = join(
      root,
      "../learning",
      "lessons",
      `${record.view().id}.json`
    );
    if (scenario.name === "question missing its saved card") {
      const raw = JSON.parse(await readFile(path, "utf8"));
      raw.entries[1].questions = [];
      await writeFile(path, JSON.stringify(raw));
    }
    const before = await readFile(path, "utf8");
    const saved = JSON.parse(before);
    const reopened = await openStore(root, join(root, "../learning"));
    t.after(() => reopened.close());
    const [summary] = (await reopened.listLearning()).learningSessions;
    assert.ok(summary);
    if (scenario.waiting) {
      assert.equal(summary.waiting, scenario.waiting);
    } else {
      assert.ok(!("waiting" in summary));
    }
    assert.equal(summary.revision, saved.revision);
    assert.equal(summary.updatedAt, saved.updatedAt);
    assert.equal(
      await readFile(path, "utf8"),
      before,
      "listing never saves repair"
    );
    const opened = await reopened.open(record.view().id);
    assert.ok(opened);
    assert.equal(
      opened.record.view().questions.some((q) => q.kind === "pending"),
      scenario.waiting === "answer"
    );
    const [afterOpen] = (await reopened.listLearning()).learningSessions;
    assert.ok(afterOpen);
    assert.equal(
      afterOpen.waiting,
      scenario.waiting,
      "opening preserves the projected status"
    );
  });
}

test("learning summary does not label a live unfinished reply as stopped", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await createHistorical(store, root, {
    createId: "running",
    mechanics: "choice",
  });
  await send(record, "opening", "Understand cache misses.");
  const [summary] = (await store.listLearning()).learningSessions;
  assert.ok(summary && !("waiting" in summary));
  assert.equal(record.view().turn.kind, "unfinished");
});
