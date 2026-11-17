import assert from "node:assert/strict";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { candidateFingerprint, candidateOf } from "@learning-harness/questions";
import { admitSourceGrounded, openStore } from "../src/index.ts";
import {
  assistant,
  call,
  end,
  labsDirectory,
  probeArgs,
  removeLabs,
  result,
  send,
} from "./support.ts";

/**
 * E2: a publish mismatch names what differs. The receipt keeps only a fingerprint, so the
 * checked question is rebuilt from the saved check call the receipt's result points at.
 */

const goal = "Learn shared work.";

async function seed(t: TestContext) {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  t.after(() => store.close());
  const record = await store.createLearning({
    createId: "publish-mismatch",
    mechanics: "choice",
  });
  const turn = await send(record, "goal", goal);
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
          goal,
          id: briefId,
          protocol: 1,
          targetRevision: 1,
        },
      },
    })
  );
  const checkArgs = {
    ...probeArgs,
    briefId,
    criterionId: "c1",
    targetRevision: 1,
    tool: "probe",
  };
  const check = call("probe_question_check", checkArgs, "check");
  await end(record, turn, "check-call", assistant([check]));
  const receiptId = `probe-receipt:${record.view().entries.at(-1)?.id}:0`;
  const built = candidateOf("probe", checkArgs);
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
  return { checkArgs, receiptId, record };
}

type Seeded = Awaited<ReturnType<typeof seed>>;

function pose(
  state: Seeded,
  name: "probe" | "recall",
  args: Record<string, unknown>
) {
  const admitted = admitSourceGrounded({
    askedAt: 10,
    assistantId: "pose-call",
    before: state.record.view().entries,
    mechanics: "choice",
    message: assistant([call(name, args as never, "pose")]),
  });
  return {
    questions: admitted.questions,
    refusal: admitted.refusals.get(0) ?? "",
  };
}

const generic =
  "Call probe_question_check for this exact question first; no unused current receipt matches.";

test("each changed field is named alone, in the fixed order", async (t) => {
  const state = await seed(t);
  const cases: readonly [Record<string, unknown>, string][] = [
    [{ question: `${probeArgs.question} Changed.` }, "text"],
    [{ details: "Added scenario details." }, "details"],
    [
      {
        options: [{ label: "Venus" }, { label: "Mercury" }, { label: "Zeta" }],
      },
      "options",
    ],
    [{ correctAnswer: "Venus" }, "key"],
    [{ multiSelect: true }, "multiSelect"],
  ];
  for (const [change, field] of cases) {
    const posed = pose(state, "probe", {
      ...state.checkArgs,
      supportReceipt: state.receiptId,
      ...change,
    });
    assert.equal(posed.questions.length, 0, field);
    assert.equal(
      posed.refusal,
      `${generic} The question differs from the one the receipt approved in: ${field}. Pose the approved question exactly, or check the new one.`,
      field
    );
  }
  const tool = pose(state, "recall", {
    correctAnswer: "Mercury",
    question: probeArgs.question,
    supportReceipt: state.receiptId,
  });
  assert.equal(tool.questions.length, 0);
  assert.equal(
    tool.refusal,
    `${generic} The question differs from the one the receipt approved in: tool. Pose the approved question exactly, or check the new one.`
  );
});

test("two changed fields are listed together in the fixed order", async (t) => {
  const state = await seed(t);
  const optionsAndKey = pose(state, "probe", {
    ...state.checkArgs,
    correctAnswer: "Venus",
    options: [{ label: "Venus" }, { label: "Mercury" }, { label: "Zeta" }],
    supportReceipt: state.receiptId,
  });
  assert.equal(
    optionsAndKey.refusal,
    `${generic} The question differs from the one the receipt approved in: options, key. Pose the approved question exactly, or check the new one.`
  );
  const textAndMulti = pose(state, "probe", {
    ...state.checkArgs,
    multiSelect: true,
    question: `${probeArgs.question} Changed.`,
    supportReceipt: state.receiptId,
  });
  assert.equal(
    textAndMulti.refusal,
    `${generic} The question differs from the one the receipt approved in: text, multiSelect. Pose the approved question exactly, or check the new one.`
  );
});

test("an identical candidate still publishes", async (t) => {
  const state = await seed(t);
  const posed = pose(state, "probe", {
    ...state.checkArgs,
    supportReceipt: state.receiptId,
  });
  assert.equal(posed.refusal, "");
  assert.equal(posed.questions.length, 1);
});

test("the refusal names fields without echoing option labels or key values", async (t) => {
  const state = await seed(t);
  const changed = pose(state, "probe", {
    ...state.checkArgs,
    correctAnswer: "Venus",
    options: [{ label: "Venus" }, { label: "Mercury" }, { label: "Zeta" }],
    supportReceipt: state.receiptId,
  });
  assert.ok(changed.refusal.includes("options, key"), changed.refusal);
  for (const content of ["Venus", "Mercury", "Mars", "Zeta"]) {
    assert.ok(!changed.refusal.includes(content), changed.refusal);
  }
});
