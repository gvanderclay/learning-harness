import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  currentPreparation,
  currentTarget,
  decodeFile,
  openStore,
  savedReceipts,
} from "../src/index.ts";
import { noRepair, repair } from "../src/repair.ts";
import {
  assistant,
  call,
  end,
  labsDirectory,
  removeLabs,
  result,
  send,
  sessionPath,
  settle,
} from "./support.ts";

test("pre-alias refused preparation/check calls and end-turn copy replay without new state, cards or rewritten bytes", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await store.createLearning({
    createId: "old-alias-refusals",
    mechanics: "choice",
  });
  const turn = await send(record, "opening", "Learn shared work");
  // A canonical saved report makes the separate source-gap alias refusal meaningful:
  // broadening its admission would retroactively create a question from this old call.
  const report = call(
    "probe_prepare",
    {
      action: "report_gap",
      priorAnchors: [],
      scope: "Unsupported",
      targetRevision: 1,
    },
    "report"
  );
  await end(record, turn, "report-call", assistant([report]));
  await end(
    record,
    turn,
    "report-result",
    result(report, {
      details: {
        gap: {
          at: 1,
          criterionIds: [],
          id: "gap:earlier",
          note: "",
          priorAnchors: [],
          scope: "Unsupported",
          targetRevision: 1,
        },
        kind: "probe-gap",
        ok: true,
      },
    })
  );
  // These are pre-feature saved refusals, not newly executing the more permissive tools.
  // prepare/check folds consume canonical successful result details, not raw call args.
  const calls = [
    call(
      "probe_prepare",
      {
        action: "commit",
        brief: {
          anchors: ["l1"],
          coverage: {},
          criteria: [
            {
              ability: "Explain",
              evidence: [{ handle: "l1", quote: "Learn" }],
              expectation: "Explains",
              id: "c1",
              mode: "sourced",
            },
          ],
          goal: "Learn shared work",
        },
        expectedRevision: 1,
      },
      "commit"
    ),
    call(
      "probe_prepare",
      {
        action: "report_gap",
        expectedRevision: 1,
        priorAnchors: [],
        scope: "Another gap",
      },
      "gap"
    ),
    call(
      "probe_prepare",
      { action: "reopen", anchor: "l1", goal: "A new goal", targetRevision: 1 },
      "reopen"
    ),
    call(
      "probe_question_check",
      { briefId: "old", criterionId: "c1", expectedRevision: 1, tool: "probe" },
      "check"
    ),
    call(
      "probe_source_gap",
      { expectedRevision: 1, gapId: "gap:earlier" },
      "gap-question"
    ),
    call("probe_source_gap", { gapId: "g1", targetRevision: 1 }, "gap-handle"),
    call("probe", {}, "graded"),
  ];
  const oldEndTurn =
    "A graded question cannot be posed in a batch that changes preparation. End the turn, then pose it after the accepted result is saved.";
  await end(record, turn, "old-calls", assistant(calls));
  await Promise.all(
    calls.map((c, index) =>
      end(
        record,
        turn,
        `old-result-${index}`,
        result(c, {
          isError: true,
          text: c.name === "probe" ? oldEndTurn : "Old revision refusal",
        })
      )
    )
  );
  await settle(record, turn, "failed");
  const { id } = record.view();
  const path = sessionPath(root, id);
  const originalBytes = await readFile(path, "utf8");
  const original = decodeFile(JSON.parse(originalBytes));
  assert.equal(currentPreparation(original.entries), null);
  assert.deepEqual(savedReceipts(original.entries), []);
  assert.equal(currentTarget(original.entries).revision, 1);
  assert.equal(currentTarget(original.entries).goal, "Learn shared work");
  assert.deepEqual(
    original.entries.flatMap((e) =>
      e.kind === "assistant" ? e.questions : []
    ),
    []
  );
  const repaired = repair(original, 1000);
  assert.equal(repaired.next, original);
  assert.deepEqual(repaired.report, noRepair);
  await store.close();
  const reopened = await openStore(root, join(root, "../learning"));
  t.after(() => reopened.close());
  const loaded = await reopened.open(id);
  assert.ok(loaded);
  assert.deepEqual(loaded.repair, noRepair);
  assert.deepEqual(loaded.record.view().entries, original.entries);
  assert.equal(await readFile(path, "utf8"), originalBytes);
  assert.ok(
    originalBytes.includes(oldEndTurn),
    "old error copy remains saved verbatim"
  );
});
