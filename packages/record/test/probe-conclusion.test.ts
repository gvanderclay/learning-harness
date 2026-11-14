import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
  ],
  criterionIds: readonly string[] = outcomes.map(() => "c1")
) {
  const entries: TranscriptEntry[] = [];
  const prep = {
    acceptedAt: 1,
    anchors: ["goal"],
    coverage: { gaps: [], notes: [], supported: [] },
    criteria: [...new Set(criterionIds)].map((id) => ({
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
      id,
      mode: "sourced",
    })),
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
      criterionId: criterionIds[index] ?? "c1",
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
for (const [session, count] of [
  ["learning_b83b6416d83cf1dbfd2339ea7e9ab1a6", 6],
  ["learning_6f414e087dca4dadffb94171fa964077", 4],
  ["learning_748fc39d56fcbb5161805f65b752abf5", 5],
] as const) {
  test(`trimmed saved ${session}: ${count} positives, zero ceilings, normal conclusion refused`, async () => {
    const fixture = JSON.parse(
      await readFile(
        new URL(`./fixtures/${session}-outcomes.json`, import.meta.url),
        "utf8"
      )
    ) as {
      criteria: {
        id: string;
        outcomes: { correct: boolean; dontKnow: boolean; confidence: number }[];
      }[];
    };
    const saved = fixture.criteria.flatMap((criterion) =>
      criterion.outcomes.map((outcome) => ({
        ...outcome,
        criterionId: criterion.id,
      }))
    );
    assert.equal(saved.length, count);
    assert.ok(saved.every((outcome) => outcome.confidence === 90));
    assert.equal(
      saved.filter((outcome) => !outcome.correct || outcome.dontKnow).length,
      0
    );
    const entries = evidenceFixture(
      saved.map((outcome) => outcome.correct),
      saved.map((outcome) => outcome.criterionId)
    );
    const strands = fixture.criteria.map((criterion, strandIndex) => ({
      ceiling: [],
      criterionId: criterion.id,
      floor: saved.flatMap((outcome, index) =>
        outcome.criterionId === criterion.id ? [`q${index + 1}`] : []
      ),
      strandIndex,
    }));
    const checked = conclusionEvidence(entries, {
      assessment: {
        strands: fixture.criteria.map((criterion) => ({
          assessment: "Trimmed",
          strand: criterion.id,
        })),
      },
      completion: { ...proposal().completion, strands },
    });
    assert.equal(checked.ok, false);
    if (!checked.ok) {
      for (const criterion of fixture.criteria) {
        assert.ok(
          checked.error.includes(
            `criterion ${JSON.stringify(criterion.id)}) has no answered wrong or don't-know`
          )
        );
      }
    }
  });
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
test("confidence omission does not change eligibility; actual non-diagnostic occurrences and receipt ids cannot be cited", () => {
  const entries = evidenceFixture();
  const withoutConfidence = entries.map((entry) => {
    if (entry.kind !== "tool" || entry.message.toolName !== "probe") {
      return entry;
    }
    const details = structuredClone(entry.message.details) as {
      answer: { confidence?: number };
    };
    const { confidence: _confidence, ...answer } = details.answer;
    details.answer = answer;
    return { ...entry, message: { ...entry.message, details } };
  });
  assert.equal(conclusionEvidence(withoutConfidence, proposal()).ok, true);
  for (const name of ["ask_user_question", "quiz"] as const) {
    const source = { assistantId: name, ordinal: 0 };
    const authored = call(
      name,
      name === "quiz"
        ? { ...probeArgs, nodeId: "node", type: "check" }
        : {
            multiSelect: false,
            options: [
              { label: "A", value: "a" },
              { label: "B", value: "b" },
            ],
            question: "Choose",
          },
      name
    );
    const built = questionFromCall(authored, source, 10);
    assert.equal(built.kind, "valid");
    if (built.kind !== "valid") {
      throw new Error("Invalid non-diagnostic fixture");
    }
    const withNonDiagnostic: TranscriptEntry[] = [
      ...entries,
      {
        id: name,
        kind: "assistant",
        message: assistant([authored]),
        questions: [built.entry],
        turn,
      },
    ];
    const checked = conclusionEvidence(
      withNonDiagnostic,
      proposal([built.entry.id])
    );
    assert.equal(checked.ok, false);
    if (!checked.ok) {
      assert.ok(checked.error.includes("Unknown diagnostic answer"));
    }
  }
  for (const reference of ["receipt:0", '["check:0",0]', "q0"]) {
    assert.equal(conclusionEvidence(entries, proposal([reference])).ok, false);
  }
});
test("known cross-criterion links refuse, and unapproved omission cannot hide current criteria", () => {
  const entries = evidenceFixture(
    [true, false, true, false],
    ["c1", "c1", "c2", "c2"]
  );
  const cross = proposal();
  const [crossRow] = cross.completion.strands;
  assert.ok(crossRow);
  crossRow.criterionId = "c2";
  const checked = conclusionEvidence(entries, cross);
  assert.equal(checked.ok, false);
  if (!checked.ok) {
    assert.ok(
      checked.error.includes('belongs to b1/"c1", not current b1/"c2"')
    );
  }
  const partial = {
    ...proposal(),
    completion: {
      ...proposal().completion,
      kind: "partial",
      omittedCriteria: [{ criterionId: "c2", reason: "Not measured" }],
    },
  };
  assert.equal(conclusionEvidence(entries, partial).ok, false);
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
function withChoice(
  entries: TranscriptEntry[],
  input: ReturnType<typeof proposal>,
  answer: Record<string, unknown>,
  name = "probe_finish_choice",
  id = "finish"
): TranscriptEntry[] {
  const source = { assistantId: id, ordinal: 0 };
  const finish = call(name, input, id);
  const admitted = finishChoiceAdmission({
    askedAt: 10,
    before: entries,
    call: finish,
    source,
  });
  assert.ok("question" in admitted);
  return [
    ...entries,
    {
      id,
      kind: "assistant",
      message: assistant([finish]),
      questions: [admitted.question],
      turn,
    },
    {
      id: `answer:${id}`,
      kind: "tool",
      message: result(finish, {
        details: JSON.parse(
          JSON.stringify({
            answer: {
              answeredAt: 20,
              answers: [],
              dontKnow: false,
              kind: "ask",
              values: ["begin-teaching"],
              ...answer,
            },
            kind: "learner-answer",
            question: admitted.question.id,
          })
        ),
      }),
      source,
      turn,
    },
  ];
}
test("partial approval is exact, latest, current and bound to a fixed occurrence", () => {
  const entries = evidenceFixture([true]);
  const input = proposal(["q1"], []);
  input.completion.kind = "partial";
  const approved = withChoice(entries, input, {});
  const finalInput = {
    ...input,
    completion: { ...input.completion, partialChoice: "f1" },
  };
  const checked = conclusionEvidence(approved, finalInput);
  assert.equal(checked.ok, true);
  if (checked.ok) {
    assert.equal(checked.completion.partialChoice, '["finish",0]');
    assert.equal(checked.completion.limits[0]?.bound, "ceiling");
  }
  for (const answer of [
    { values: ["continue"] },
    { values: ["pause"] },
    { dontKnow: true },
    { other: "yes" },
    { kind: "skipped", questionKind: "ask" },
    { values: ["begin-teaching", "pause"] },
  ]) {
    assert.equal(
      conclusionEvidence(withChoice(entries, input, answer), finalInput).ok,
      false
    );
  }
  assert.equal(
    conclusionEvidence(
      withChoice(entries, input, {}, "ask_user_question"),
      finalInput
    ).ok,
    false
  );
  assert.equal(
    conclusionEvidence(
      withChoice(entries, input, {}, "probe_source_gap"),
      finalInput
    ).ok,
    false
  );
  assert.equal(conclusionEvidence(approved.slice(0, -1), finalInput).ok, false);
  assert.equal(
    conclusionEvidence(approved, {
      ...finalInput,
      assessment: { ...assessment, forLearner: "edited" },
    }).ok,
    false
  );
  const changed = withChoice(
    approved,
    input,
    { values: ["pause"] },
    "probe_finish_choice",
    "later"
  );
  assert.equal(conclusionEvidence(changed, finalInput).ok, false);
  const [, prep] = approved;
  assert.ok(prep?.kind === "tool");
  const saved = prep.message.details as {
    preparation: Record<string, unknown>;
  };
  for (const replacement of [{ ...saved.preparation, id: "brief:2" }]) {
    const stale: TranscriptEntry[] = [
      ...approved,
      {
        ...prep,
        id: "replaced",
        message: {
          ...prep.message,
          details: JSON.parse(
            JSON.stringify({
              ...(prep.message.details as object),
              preparation: replacement,
            })
          ),
        },
      },
    ];
    assert.equal(conclusionEvidence(stale, finalInput).ok, false);
  }
  const reopened: TranscriptEntry = {
    ...prep,
    id: "target",
    message: {
      ...prep.message,
      details: {
        kind: "probe-target",
        ok: true,
        target: { anchors: ["goal"], goal: "Learn advanced", revision: 2 },
      },
    },
  };
  assert.equal(
    conclusionEvidence([...approved, reopened], {
      ...finalInput,
      completion: { ...finalInput.completion, targetRevision: 2 },
    }).ok,
    false
  );
});
test("same-batch preparation and replaced briefs cannot use previous answers or approvals", () => {
  const entries = evidenceFixture();
  assert.equal(
    conclusionEvidence(entries, proposal(), { mutates: true }).ok,
    false
  );
  const [, old] = entries;
  assert.ok(old?.kind === "tool");
  const details = old.message.details as {
    preparation: Record<string, unknown>;
  };
  const replacement: TranscriptEntry = {
    ...old,
    id: "replacement",
    message: {
      ...old.message,
      details: JSON.parse(
        JSON.stringify({
          ...(old.message.details as object),
          preparation: { ...details.preparation, id: "brief:2" },
        })
      ),
    },
  };
  assert.equal(
    conclusionEvidence([...entries, replacement], proposal()).ok,
    false
  );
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
