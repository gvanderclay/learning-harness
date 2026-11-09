import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import { openStore } from "../src/index.ts";
import { probeSuccessSchema } from "../src/schema.ts";
import {
  assistant,
  call,
  createRecord,
  end,
  labsDirectory,
  removeLabs,
  result,
  send,
  settle,
} from "./support.ts";

for (const learning of [false, true]) {
  for (const learnerList of [false, true]) {
    test(`assessment round-trips without changing tutor notes: learning=${learning}, learnerList=${learnerList}`, async (t) => {
      const root = await labsDirectory();
      t.after(() => removeLabs(root));
      const store = await openStore(root);
      t.after(() => store.close());
      const record = learning
        ? await store.createLearning({
            createId: "assessment",
            mechanics: "choice",
          })
        : await createRecord(store);
      const assessment = {
        strands: [
          {
            assessment:
              "Floor: independent reads (90%). Ceiling: process boundaries (70%). Build from fan-out.",
            strand: "Coordination",
          },
        ],
        summary: "Teach process-local coordination first.",
        ...(learnerList
          ? {
              forLearner:
                "- You can trace independent reads.\n- Sharing work across processes got shaky.\n- We'll start with one process.",
            }
          : {}),
      };
      const turn = await send(record, "start", "Understand caches.");
      const done = call("probe_done", { assessment }, "done");
      await end(record, turn, "done", assistant([done]));
      const details = {
        event: {
          assessment,
          id: "assessment",
          source: { assistantId: "done", ordinal: 0 },
          type: "probe-concluded",
        },
        ok: true,
      };
      assert.ok(Value.Check(probeSuccessSchema, details));
      assert.equal(
        Value.Check(probeSuccessSchema, {
          ...details,
          event: {
            ...details.event,
            assessment: { ...assessment, forLearner: 42 },
          },
        }),
        false
      );
      await end(record, turn, "done-result", result(done, { details }));
      await settle(record, turn);
      await store.close();
      const reopenedStore = await openStore(root);
      t.after(() => reopenedStore.close());
      const reopened = await reopenedStore.open(record.view().id);
      assert.ok(reopened);
      assert.deepEqual(
        reopened.record.view().phaseEvents[0]?.assessment,
        assessment
      );
      const entry = reopened.record
        .view()
        .entries.find((e) => e.kind === "assistant" && e.id === "done");
      assert.deepEqual(
        entry,
        record.view().entries.find((e) => e.id === "done")
      );
    });
  }
}
