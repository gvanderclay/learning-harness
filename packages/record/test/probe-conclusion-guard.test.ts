import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { candidateFingerprint, candidateOf } from "@learning-harness/questions";
import { openStore, type RecordHandle, type TurnId } from "../src/index.ts";
import { conclusionEvidence } from "../src/probe-conclusion.ts";
import {
  assistant,
  call,
  end,
  labsDirectory,
  probeArgs,
  removeLabs,
  result,
  send,
  settle,
} from "./support.ts";

const assessment = {
  forLearner: "- Start with reasoning.",
  strands: [{ assessment: "Measured", strand: "Reasoning" }],
};
async function seed(t: import("node:test").TestContext) {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await store.createLearning({
    createId: "evidence-guard",
    mechanics: "choice",
  });
  const turn = await send(record, "goal", "Learn");
  const prepare = call("probe_prepare", {}, "prepare");
  await end(record, turn, "prepare-call", assistant([prepare]));
  const [opening] = record.view().entries;
  assert.ok(opening);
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
                  id: "l1",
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
          goal: "Learn",
          id: "brief:1",
          protocol: 1,
          targetRevision: 1,
        },
      },
    })
  );
  return { record, root, turn };
}
async function diagnostic(
  record: RecordHandle,
  turn: TurnId,
  index: number,
  correct: boolean
) {
  const check = call("probe_question_check", {}, `check:${index}`);
  const built = candidateOf("probe", probeArgs);
  assert.ok("candidate" in built);
  await end(record, turn, `check:${index}`, assistant([check]));
  await end(
    record,
    turn,
    `receipt:${index}`,
    result(check, {
      details: {
        kind: "probe-question-check",
        ok: true,
        receipt: {
          briefId: "brief:1",
          criterionId: "c1",
          fingerprint: candidateFingerprint(built.candidate),
          id: `receipt:${index}`,
          issuedAt: 10,
          mode: "sourced",
          protocol: 1,
          targetRevision: 1,
          verdict: { reason: "Supported", support: [1], verdict: "accept" },
        },
      },
    })
  );
  const question = call(
    "probe",
    { ...probeArgs, supportReceipt: `receipt:${index}` },
    `question:${index}`
  );
  await end(record, turn, `question:${index}`, assistant([question]));
  const pending = record.view().questions.at(-1);
  assert.ok(pending?.kind === "pending");
  assert.ok(
    pending.entry.face.kind === "probe" && pending.entry.key.kind === "probe"
  );
  const { correctValues } = pending.entry.key;
  const value = correct
    ? correctValues[0]
    : pending.entry.face.options.find(
        (option) => !correctValues.includes(option.value)
      )?.value;
  assert.ok(value);
  await settle(record, turn);
  const answered = await record.commit({
    command: `answer:${index}` as import("../src/index.ts").CommandId,
    input: {
      answer: { kind: "submit", values: [value] },
      kind: "answer",
      question: pending.entry.id,
    },
    kind: "input",
    now: 20,
  });
  assert.equal(answered.kind, "accepted");
  assert.ok(answered.kind === "accepted" && answered.startTurn);
  return answered.startTurn;
}
test("new choice stamp enforces append guard; forged successful completion cannot save", async (t) => {
  const { record, turn } = await seed(t);
  assert.deepEqual(record.view().probeConclusionPolicy, {
    kind: "answer-evidence",
    version: 1,
  });
  const done = call("probe_done", { assessment }, "done");
  await end(record, turn, "done", assistant([done]));
  const unchecked = {
    event: {
      assessment,
      id: '["probe-concluded","done",0]',
      source: { assistantId: "done", ordinal: 0 },
      type: "probe-concluded",
    },
    ok: true,
  };
  assert.equal(unchecked.ok, true);
  await assert.rejects(
    end(
      record,
      turn,
      "forged",
      result(done, { details: JSON.parse(JSON.stringify(unchecked)) })
    )
  );
  assert.equal(record.view().phaseEvents.length, 0);
  assert.equal(record.view().teacherHandoff.kind, "none");
});
test("receipt-backed positive and negative normal conclusion persists canonical evidence", async (t) => {
  const { record, turn: firstTurn } = await seed(t);
  const nextTurn = await diagnostic(record, firstTurn, 0, true);
  const turn = await diagnostic(record, nextTurn, 1, false);
  const input = {
    assessment,
    completion: {
      briefId: "current",
      kind: "complete",
      omittedCriteria: [],
      strands: [
        { ceiling: ["q2"], criterionId: "c1", floor: ["q1"], strandIndex: 0 },
      ],
      targetRevision: 1,
      version: 1,
    },
  };
  const done = call("probe_done", input, "done");
  await end(record, turn, "done", assistant([done]));
  const checked = conclusionEvidence(record.view().entries, input);
  assert.equal(checked.ok, true);
  await end(
    record,
    turn,
    "done-result",
    result(done, {
      details: JSON.parse(
        JSON.stringify({
          event: {
            assessment,
            completion: checked.ok ? checked.completion : undefined,
            id: '["probe-concluded","done",0]',
            source: { assistantId: "done", ordinal: 0 },
            type: "probe-concluded",
          },
          ok: true,
        })
      ),
    })
  );
  assert.equal(record.view().phaseEvents[0]?.completion?.briefId, "brief:1");
});
