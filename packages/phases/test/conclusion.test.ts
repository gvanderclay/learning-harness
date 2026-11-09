import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { Value } from "typebox/value";
import {
  conclude,
  phase,
  probeDoneSchema,
  probeDoneTool,
  probeTurn,
  teacherHandoff,
} from "../src/index.ts";
import {
  accept,
  assessment,
  doneInput,
  fresh,
  gate,
  probeInput,
  run,
  settle,
} from "./support.ts";

const source = { assistantId: "assistant-1", ordinal: 2 };

test("conclusion uses the call occurrence, assessment and deterministic event identity", () => {
  const read = { conclusion: null, pendingQuestions: 0, source };
  const result = conclude(doneInput, read);
  assert.ok(result.ok);
  assert.deepEqual(result.event.assessment, assessment);
  assert.deepEqual(result.event.source, source);
  assert.equal(result.event.type, "probe-concluded");
  assert.deepEqual(conclude(doneInput, read), result);
  const next = conclude(doneInput, {
    ...read,
    source: { ...source, assistantId: "assistant-2" },
  });
  assert.ok(next.ok);
  assert.notEqual(result.event.id, next.event.id);
  assert.deepEqual(conclude(doneInput, { ...read, conclusion: result.event }), {
    error: "The probe is already concluded — probe_done fires exactly once.",
    ok: false,
  });
  assert.deepEqual(conclude(doneInput, { ...read, pendingQuestions: 1 }), {
    error:
      "A question is still open — resolve it (or let him answer) before concluding the probe. " +
      "probe_done only fires with no question outstanding.",
    ok: false,
  });
});

test("probe_done's schema accepts the copied assessment plus learner list and rejects malformed authoring", async () => {
  assert.equal(Value.Check(probeDoneSchema(), doneInput), true);
  const malformed = [
    {},
    { assessment: "not an assessment" },
    { assessment: { strands: [] } },
    { assessment: { strands: [{ strand: "cache" }] } },
    { assessment: { strands: [{ assessment: "solid", strand: 1 }] } },
  ];
  let reads = 0;
  const tool = probeDoneTool(() => {
    reads += 1;
    return { conclusion: null, pendingQuestions: 0, source };
  });
  await Promise.all(
    malformed.map(async (input) => {
      assert.equal(Value.Check(probeDoneSchema(), input), false);
      const result = await tool.execute("done", input);
      assert.equal(result.isError, true);
      assert.equal(result.details.ok, false);
    })
  );
  assert.equal(reads, 0);
});

test("the registry arms one grading mechanic plus goal questions and conclusion", () => {
  const read = () => ({ conclusion: null, pendingQuestions: 0, source });
  for (const mechanics of ["choice", "recall"] as const) {
    const registry = probeTurn("Actual prompt", mechanics, read);
    assert.equal(registry.kind, "probe");
    assert.equal(registry.systemPrompt, "Actual prompt");
    assert.deepEqual(
      registry.tools.map((tool) => tool.name),
      [
        mechanics === "choice" ? "probe" : "recall",
        "ask_user_question",
        "probe_done",
      ]
    );
    assert.ok(
      registry.tools.every((tool) => tool.executionMode === "sequential")
    );
  }
});

for (const order of ["question-first", "conclusion-first"] as const) {
  test(`probe_done refuses a question in its own batch, ${order}`, async (t) => {
    const { record } = await fresh(t);
    const turn = await accept(record);
    const question = fauxToolCall("probe", probeInput, { id: "question" });
    const done = fauxToolCall("probe_done", doneInput, { id: "done" });
    const scripted = await run(record, turn, [
      fauxAssistantMessage(
        order === "question-first" ? [question, done] : [done, question],
        { stopReason: "toolUse" }
      ),
    ]);
    assert.equal(scripted.remainingResponses(), 0);
    assert.deepEqual(phase(record.view()), { kind: "probe" });
    assert.equal(record.view().questions[0]?.kind, "pending");
    const results = record
      .view()
      .entries.filter((entry) => entry.kind === "tool");
    assert.equal(results.length, 1, "the question placeholder is not saved");
    assert.equal(results[0]?.message.isError, false);
    assert.deepEqual(results[0]?.message.details, {
      error:
        "A question is still open — resolve it (or let him answer) before concluding the probe. " +
        "probe_done only fires with no question outstanding.",
      ok: false,
    });
    await settle(record, turn);
  });
}

test("probe_done also refuses a question saved by an earlier batch", async (t) => {
  const { record } = await fresh(t);
  const turn = await accept(record);
  await run(record, turn, [
    fauxAssistantMessage(fauxToolCall("probe", probeInput), {
      stopReason: "toolUse",
    }),
  ]);
  const result = await probeDoneTool(() => ({
    conclusion: null,
    pendingQuestions: record
      .view()
      .questions.filter((question) => question.kind === "pending").length,
    source,
  })).execute("done", doneInput);
  assert.equal(result.isError, undefined);
  assert.equal(result.details.ok, false);
  await settle(record, turn);
});

test("two probe_done calls in a batch save one conclusion and let the prober close naturally", async (t) => {
  const { record } = await fresh(t);
  const turn = await accept(record);
  await run(record, turn, [
    fauxAssistantMessage(
      [
        fauxToolCall("probe_done", doneInput, { id: "done-1" }),
        fauxToolCall("probe_done", doneInput, { id: "done-2" }),
      ],
      { stopReason: "toolUse" }
    ),
    () => {
      assert.equal(phase(record.view()).kind, "plan");
      assert.equal(teacherHandoff(record.view()), null);
      return fauxAssistantMessage("Your starting-point assessment is saved.");
    },
  ]);
  const results = record
    .view()
    .entries.filter((entry) => entry.kind === "tool");
  assert.equal(results.length, 2);
  const [success, refused] = results;
  assert.ok(success && refused);
  assert.equal(success.message.isError, false);
  assert.equal(refused.message.isError, false);
  assert.deepEqual(success.message.content, [
    {
      text: "Assessment recorded — the learner’s starting point is saved and available for read-only review. Say your closing sentence and end your turn; this probe-only session stops here, without planning or teaching.",
      type: "text",
    },
  ]);
  assert.deepEqual(refused.message.details, {
    error: "The probe is already concluded — probe_done fires exactly once.",
    ok: false,
  });
  assert.equal(record.view().phaseEvents.length, 1);
  const prior = await probeDoneTool((id) => gate(record, id)).execute(
    "done-2",
    doneInput
  );
  assert.equal(prior.isError, undefined);
  assert.equal(prior.details.ok, false);
  await settle(record, turn);
  const handoff = teacherHandoff(record.view());
  assert.ok(handoff);
  assert.deepEqual(handoff.conclusion.assessment, assessment);
});

for (const [name, input] of [
  ["malformed assessment", { assessment: "wrong" }],
  [
    "missing learner list",
    {
      assessment: { strands: assessment.strands, summary: assessment.summary },
    },
  ],
] as const) {
  test(`probe_done retries ${name} through the Agent without concluding first`, async (t) => {
    const { record } = await fresh(t);
    const turn = await accept(record);
    await run(record, turn, [
      fauxAssistantMessage(fauxToolCall("probe_done", input), {
        stopReason: "toolUse",
      }),
      () => {
        assert.deepEqual(phase(record.view()), { kind: "probe" });
        assert.equal(record.view().entries.at(-1)?.kind, "tool");
        return fauxAssistantMessage(fauxToolCall("probe_done", doneInput), {
          stopReason: "toolUse",
        });
      },
      fauxAssistantMessage("The probe is complete."),
    ]);
    const errors = record
      .view()
      .entries.filter(
        (entry) => entry.kind === "tool" && entry.message.isError
      );
    assert.equal(errors.length, 1);
    assert.equal(record.view().phaseEvents.length, 1);
    await settle(record, turn);
  });
}
