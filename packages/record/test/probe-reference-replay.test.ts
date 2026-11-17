import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { candidateFingerprint, candidateOf } from "@learning-harness/questions";
import {
  admitSourceGrounded,
  currentPreparation,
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
  probeArgs,
  removeLabs,
  result,
  send,
  sessionPath,
  settle,
} from "./support.ts";

const spliced = "probe-receipt:turn:1621ea98-60de-4f99-afea-70cb7f7d66c3:5:0";
async function seed(t: TestContext) {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await store.createLearning({
    createId: "opaque-references",
    mechanics: "choice",
  });
  const turn = await send(record, "goal", "Learn shared work");
  const [opening] = record.view().entries;
  assert.ok(opening);
  const prepare = call(
    "probe_prepare",
    { action: "commit", targetRevision: 1 },
    "prepare"
  );
  await end(record, turn, "prepare-call", assistant([prepare]));
  const briefId = `probe-brief:${record.view().entries.at(-1)?.id}:0`;
  await end(
    record,
    turn,
    "prepare-result",
    result(prepare, {
      details: {
        kind: "probe-preparation",
        ok: true,
        preparation: {
          acceptedAt: 1,
          anchors: [opening.id],
          coverage: { gaps: [], notes: [], supported: [] },
          criteria: [
            {
              ability: "Explain",
              evidence: [
                {
                  handle: "l1",
                  id: `learner:${opening.id}:0-5`,
                  kind: "learner",
                  quote: "Learn",
                  target: "learner message",
                },
              ],
              expectation: "Explains",
              id: "c1",
              mode: "sourced",
            },
          ],
          goal: "Learn shared work",
          id: briefId,
          protocol: 1,
          targetRevision: 1,
        },
      },
    })
  );
  const check = call(
    "probe_question_check",
    {
      ...probeArgs,
      briefId,
      criterionId: "c1",
      targetRevision: 1,
      tool: "probe",
    },
    "check"
  );
  await end(record, turn, "check-call", assistant([check]));
  const receiptId = `probe-receipt:${record.view().entries.at(-1)?.id}:0`;
  const built = candidateOf("probe", probeArgs);
  assert.ok("candidate" in built);
  await end(
    record,
    turn,
    "check-result",
    result(check, {
      details: {
        kind: "probe-question-check",
        ok: true,
        receipt: {
          briefId,
          criterionId: "c1",
          fingerprint: candidateFingerprint(built.candidate),
          id: receiptId,
          issuedAt: 1,
          mode: "sourced",
          protocol: 1,
          targetRevision: 1,
          verdict: { reason: "Supported", support: [1], verdict: "accept" },
        },
      },
    })
  );
  return { briefId, receiptId, record, root, store, turn };
}
test("a saved pre-repair card and receipt with literal newlines still decode unchanged", async (t) => {
  const state = await seed(t);
  await end(
    state.record,
    state.turn,
    "old-card",
    assistant([
      call(
        "probe",
        { ...probeArgs, supportReceipt: state.receiptId },
        "old-card"
      ),
    ])
  );
  await settle(state.record, state.turn, "complete");
  const path = sessionPath(state.root, state.record.view().id);
  const bytes = await readFile(path, "utf8");
  const rawQuestion = "A hot key expires.\\n\\nWhich statement?";
  // Build the pre-upgrade bytes independently of the new compatibility parser.
  const oldFile = JSON.parse(bytes, (_key, value: unknown) => {
    if (typeof value !== "string") {
      return value;
    }
    return value === probeArgs.question
      ? rawQuestion
      : value.replaceAll(
          JSON.stringify(probeArgs.question),
          JSON.stringify(rawQuestion)
        );
  });
  const decoded = decodeFile(oldFile);
  const replay = repair(decoded, 1000);
  assert.equal(replay.next, decoded);
  assert.deepEqual(replay.report, noRepair);
  assert.equal(JSON.stringify(decoded), JSON.stringify(oldFile));
  const [oldCard] = decoded.entries.flatMap((entry) =>
    entry.kind === "assistant" ? entry.questions : []
  );
  assert.equal(oldCard?.face.text, rawQuestion);
  assert.ok(
    savedReceipts(decoded.entries)[0]?.fingerprint.includes(
      JSON.stringify(rawQuestion)
    )
  );
  const before = decoded.entries.slice(0, -1);
  const freshPose = admitSourceGrounded({
    askedAt: 10,
    assistantId: "new-pose",
    before,
    mechanics: "choice",
    message: assistant([
      call(
        "probe",
        {
          ...probeArgs,
          question: rawQuestion,
          supportReceipt: state.receiptId,
        },
        "new-pose"
      ),
    ]),
  });
  assert.equal(
    freshPose.questions.length,
    0,
    "a new pose cannot opt into legacy receipt matching"
  );
});

test("spliced receipts remain refused and print the matching unused strict value on its own line", async (t) => {
  const state = await seed(t);
  for (const receipt of [spliced, "r1"]) {
    const admitted = admitSourceGrounded({
      askedAt: 10,
      assistantId: "next",
      before: state.record.view().entries,
      mechanics: "choice",
      message: assistant([
        call("probe", { ...probeArgs, supportReceipt: receipt }, "bad"),
      ]),
    });
    assert.equal(admitted.questions.length, 0);
    assert.equal(
      admitted.refusals.get(0),
      `Set supportReceipt to the exact unused receipt for this question:\n${state.receiptId}\nReceipt handles are labels only; this parameter remains exact.`
    );
  }
});
test("saved failed bN/current/consent authoring and rN/spliced graded calls preserve decode, repair and reopen bytes", async (t) => {
  const state = await seed(t);
  const oldCalls = [
    call(
      "probe_prepare",
      { action: "commit", predecessor: "current", targetRevision: 1 },
      "old-current"
    ),
    call(
      "probe_prepare",
      { action: "commit", predecessor: "b1", targetRevision: 1 },
      "old-b1"
    ),
    call(
      "probe_prepare",
      {
        action: "commit",
        brief: { criteria: [{ consent: "c1", mode: "consented-unsourced" }] },
        predecessor: state.briefId,
        targetRevision: 1,
      },
      "old-consent"
    ),
    call(
      "probe_question_check",
      {
        ...probeArgs,
        briefId: "current",
        criterionId: "c1",
        targetRevision: 1,
        tool: "probe",
      },
      "old-check"
    ),
  ];
  await end(state.record, state.turn, "old-authoring", assistant(oldCalls));
  await Promise.all(
    oldCalls.map((c, index) =>
      end(
        state.record,
        state.turn,
        `old-authoring-result-${index}`,
        result(c, { isError: true, text: "Old refusal" })
      )
    )
  );
  // Separate from the preparation batch: its mutation guard must not mask receipt alias admission.
  const graded = [
    call("probe", { ...probeArgs, supportReceipt: "r1" }, "old-r1"),
    call("probe", { ...probeArgs, supportReceipt: spliced }, "old-spliced"),
  ];
  await end(state.record, state.turn, "old-graded", assistant(graded));
  await Promise.all(
    graded.map((c, index) =>
      end(
        state.record,
        state.turn,
        `old-graded-result-${index}`,
        result(c, { isError: true, text: "Old strict receipt refusal" })
      )
    )
  );
  assert.equal(
    currentPreparation(state.record.view().entries)?.id,
    state.briefId
  );
  assert.deepEqual(
    savedReceipts(state.record.view().entries).map((r) => r.id),
    [state.receiptId]
  );
  assert.deepEqual(state.record.view().questions, []);
  const longIdStillWorks = admitSourceGrounded({
    askedAt: 10,
    assistantId: "valid",
    before: state.record.view().entries,
    mechanics: "choice",
    message: assistant([
      call("probe", { ...probeArgs, supportReceipt: state.receiptId }, "valid"),
    ]),
  });
  assert.equal(longIdStillWorks.questions.length, 1);
  await settle(state.record, state.turn, "failed");
  const path = sessionPath(state.root, state.record.view().id);
  const bytes = await readFile(path, "utf8");
  const decoded = decodeFile(JSON.parse(bytes));
  const replay = repair(decoded, 1000);
  assert.equal(replay.next, decoded);
  assert.deepEqual(replay.report, noRepair);
  await state.store.close();
  const reopened = await openStore(state.root, join(state.root, "../learning"));
  t.after(() => reopened.close());
  const loaded = await reopened.open(decoded.id);
  assert.ok(loaded);
  assert.deepEqual(loaded.repair, noRepair);
  assert.deepEqual(loaded.record.view().entries, decoded.entries);
  assert.equal(await readFile(path, "utf8"), bytes);
});
