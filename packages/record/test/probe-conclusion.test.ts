import assert from "node:assert/strict";
import { test } from "node:test";
import {
  candidateFingerprint,
  candidateOf,
  questionFromCall,
} from "@learning-harness/questions";
import type { TranscriptEntry, TurnId } from "../src/index.ts";
import {
  conclusionEvidence,
  diagnosticAnswers,
  finishChoiceAdmission,
} from "../src/probe-conclusion.ts";
import { assistant, call, probeArgs, result } from "./support.ts";

const turn = "turn:test" as TurnId;
const missingCeiling = /Strand 0.*c1.*no answered wrong or don't-know/u;
const finishTool = /probe_finish_choice/u;
const notRecorded = /No assessment was recorded/u;
export function evidenceFixture(
  outcomes: readonly (boolean | "dontKnow" | "skip" | "pending")[] = [
    true,
    false,
  ]
) {
  const entries: TranscriptEntry[] = [];
  const prep = {
    acceptedAt: 1,
    anchors: ["goal"],
    coverage: { gaps: [], notes: [], supported: [] },
    criteria: [
      {
        ability: "Explain",
        evidence: [
          {
            handle: "l1",
            id: "learner:goal",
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
  };
  entries.push({
    id: "goal",
    kind: "user",
    message: { content: "Learn", role: "user", timestamp: 1 },
    origin: "learner",
  });
  entries.push({
    id: "prep",
    kind: "tool",
    message: result(call("probe_prepare", {}, "prepare"), {
      details: { kind: "probe-preparation", ok: true, preparation: prep },
    }),
    source: { assistantId: "prepare", ordinal: 0 },
    turn,
  });
  for (const [index, outcome] of outcomes.entries()) {
    const source = { assistantId: `a${index}`, ordinal: 0 };
    const candidate = candidateOf("probe", probeArgs);
    assert.ok("candidate" in candidate);
    const receipt = {
      briefId: prep.id,
      criterionId: "c1",
      fingerprint: candidateFingerprint(candidate.candidate),
      id: `receipt:${index}`,
      issuedAt: 1,
      mode: "sourced",
      protocol: 1,
      targetRevision: 1,
      verdict: { reason: "Supported", support: [1], verdict: "accept" },
    };
    entries.push({
      id: `r${index}`,
      kind: "tool",
      message: result(call("probe_question_check", {}, `check:${index}`), {
        details: { kind: "probe-question-check", ok: true, receipt },
      }),
      source: { assistantId: `check:${index}`, ordinal: 0 },
      turn,
    });
    const questionCall = call(
      "probe",
      { ...probeArgs, supportReceipt: receipt.id },
      `q${index}`
    );
    const built = questionFromCall(questionCall, source, 10);
    assert.equal(built.kind, "valid");
    if (built.kind !== "valid") {
      throw new Error("invalid fixture");
    }
    entries.push({
      id: source.assistantId,
      kind: "assistant",
      message: assistant([questionCall]),
      questions: [built.entry],
      turn,
    });
    if (outcome !== "pending") {
      entries.push({
        id: `answer:${index}`,
        kind: "tool",
        message: result(questionCall, {
          details: {
            answer:
              outcome === "skip"
                ? { answeredAt: 20, kind: "skipped", questionKind: "probe" }
                : {
                    answeredAt: 20,
                    answers: [],
                    confidence: 1,
                    correct: outcome === true,
                    dontKnow: outcome === "dontKnow",
                    kind: "probe",
                    values: [],
                  },
            kind: "learner-answer",
            question: built.entry.id,
          },
        }),
        source,
        turn,
      });
    }
  }
  return entries;
}
const assessment = {
  forLearner: "- Start with reasoning.",
  strands: [{ assessment: "Starting point", strand: "Reasoning" }],
};
export function proposal(floor: string[] = ["q1"], ceiling: string[] = ["q2"]) {
  return {
    assessment,
    completion: {
      briefId: "current",
      kind: "complete",
      omittedCriteria: [],
      strands: [{ ceiling, criterionId: "c1", floor, strandIndex: 0 }],
      targetRevision: 1,
      version: 1,
    },
  };
}
test("complete requires canonical saved positive and negative answers, not confidence", () => {
  const checked = conclusionEvidence(evidenceFixture(), proposal());
  assert.equal(checked.ok, true);
  if (!checked.ok) {
    return;
  }
  assert.equal(checked.completion.briefId, "brief:1");
  assert.deepEqual(checked.completion.strands[0]?.floor, ['["a0",0]']);
  assert.deepEqual(checked.completion.strands[0]?.ceiling, ['["a1",0]']);
});
test("all correct refuses and names every missing bound and immediate escape", () => {
  const checked = conclusionEvidence(
    evidenceFixture([true, true]),
    proposal(["q1"], [])
  );
  assert.equal(checked.ok, false);
  if (checked.ok) {
    return;
  }
  assert.match(checked.error, missingCeiling);
  assert.match(checked.error, finishTool);
  assert.match(checked.error, notRecorded);
});
test("dontKnow is a ceiling; skipped and pending never qualify; qN numbering stays stable", () => {
  assert.equal(
    conclusionEvidence(evidenceFixture([true, "dontKnow"]), proposal()).ok,
    true
  );
  for (const outcome of ["skip", "pending"] as const) {
    const entries = evidenceFixture([true, outcome]);
    assert.equal(conclusionEvidence(entries, proposal()).ok, false);
    assert.deepEqual(
      diagnosticAnswers(entries).map((q) => q.handle),
      ["q1", "q2"]
    );
  }
});
test("missing, forged, duplicate, cross-criterion and wrong-side references refuse", () => {
  assert.equal(conclusionEvidence(evidenceFixture(), { assessment }).ok, false);
  for (const input of [
    proposal(["q99"]),
    proposal(["q2"]),
    proposal(["q1", "q1"]),
    proposal(["ask"]),
    {
      ...proposal(),
      completion: {
        ...proposal().completion,
        strands: [
          { ...proposal().completion.strands[0], criterionId: "other" },
        ],
      },
    },
  ]) {
    assert.equal(conclusionEvidence(evidenceFixture(), input).ok, false);
  }
});
test("no payload omission, stale target/brief, omitted or duplicate rows can bypass", () => {
  for (const completion of [
    { ...proposal().completion, briefId: "old" },
    { ...proposal().completion, targetRevision: 2 },
    { ...proposal().completion, strands: [] },
    {
      ...proposal().completion,
      strands: [
        ...proposal().completion.strands,
        ...proposal().completion.strands,
      ],
    },
    {
      ...proposal().completion,
      omittedCriteria: [{ criterionId: "c1", reason: "Dropped" }],
    },
  ]) {
    assert.equal(
      conclusionEvidence(evidenceFixture(), { assessment, completion }).ok,
      false
    );
  }
});
test("partial requires an exact saved fixed-card approval, never a self-authored reason", () => {
  const entries = evidenceFixture([true]);
  const input = {
    ...proposal(["q1"], []),
    completion: { ...proposal(["q1"], []).completion, kind: "partial" },
  };
  assert.equal(conclusionEvidence(entries, input).ok, false);
  const admitted = finishChoiceAdmission({
    askedAt: 10,
    before: entries,
    call: call("probe_finish_choice", input, "finish"),
    source: { assistantId: "finish", ordinal: 0 },
  });
  assert.ok("question" in admitted);
});
