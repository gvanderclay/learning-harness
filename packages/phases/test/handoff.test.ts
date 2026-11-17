import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { openStore, type RecordView } from "@learning-harness/record";
import {
  phase,
  probeDoneTool,
  projectHistory,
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

for (const mechanics of ["choice", "recall"] as const) {
  test(`teacher handoff request uses a stand-in prompt, full ${mechanics} transcript, and stored user marker last`, async (t) => {
    const { labs, record, store } = await fresh(t, mechanics);
    assert.equal(teacherHandoff(record.view()), null);
    const first = await accept(record);
    const question =
      mechanics === "choice"
        ? fauxToolCall("probe", probeInput, { id: "question" })
        : fauxToolCall(
            "recall",
            {
              correctAnswer:
                "Concurrent misses all reach the database without coordination.",
              question: probeInput.question,
            },
            { id: "question" }
          );
    await run(record, first, [
      fauxAssistantMessage(question, { stopReason: "toolUse" }),
    ]);
    await settle(record, first);
    const [pending] = record.view().questions;
    assert.ok(pending?.kind === "pending");
    const second = await accept(
      record,
      {
        answer: {
          kind: "submit",
          text: "All concurrent misses.",
          values: ["many"],
        },
        kind: "answer",
        question: pending.entry.id,
      },
      "answer"
    );
    await run(record, second, [
      fauxAssistantMessage(fauxToolCall("probe_done", doneInput), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("The probe is complete."),
    ]);
    assert.equal(teacherHandoff(record.view()), null);
    await settle(record, second);

    const savedView = record.view();
    const marker = savedView.entries.at(-1);
    assert.ok(marker?.kind === "probe-handoff");
    assert.ok(marker.content.includes("call plan_init"));
    const savedText = await readFile(
      join(labs, "../learning", "lessons", `${savedView.id}.json`),
      "utf8"
    );
    assert.ok(savedText.includes(JSON.stringify(marker.content)));
    await store.close();
    const reopenedStore = await openStore(labs, join(labs, "../learning"));
    t.after(() => reopenedStore.close());
    const reopened = await reopenedStore.open(savedView.id);
    assert.ok(reopened);
    const handoff = teacherHandoff(reopened.record.view());
    assert.ok(handoff);
    assert.equal(handoff.markerId, marker.id);
    assert.equal(handoff.phase, "plan");
    assert.equal(handoff.target, "teacher");
    assert.deepEqual(handoff.conclusion.assessment, assessment);

    const expectedHistory = savedView.entries.flatMap((entry) =>
      entry.kind === "probe-handoff" ? [] : [entry.message]
    );
    expectedHistory.push({
      content: [{ text: marker.content, type: "text" }],
      role: "user",
      timestamp: marker.timestamp,
    });
    assert.deepEqual(handoff.messages, expectedHistory);
    assert.deepEqual(
      handoff.messages.map((message) => message.role),
      [
        "user",
        "assistant",
        "toolResult",
        "assistant",
        "toolResult",
        "assistant",
        "user",
      ]
    );
    const teacherPrompt = "You are the teacher. Plan from the completed probe.";
    let requests = 0;
    const scripted = faux([
      (context) => {
        requests += 1;
        const [leading, ...history] = context.messages;
        assert.ok(leading?.role === "system");
        assert.equal(leading.content, teacherPrompt);
        assert.deepEqual(history, expectedHistory);
        assert.deepEqual(history.at(-1), {
          content: [{ text: marker.content, type: "text" }],
          role: "user",
          timestamp: marker.timestamp,
        });
        return fauxAssistantMessage(
          "I will plan from your current understanding."
        );
      },
    ]);
    const teacher = new Agent({
      initialState: {
        messages: [...handoff.messages],
        model: scripted.runtime.model,
        systemPrompt: teacherPrompt,
        thinkingLevel: scripted.runtime.thinking,
        tools: [],
      },
      streamFn: scripted.runtime.stream,
    });
    await teacher.continue();
    assert.equal(requests, 1);
    assert.equal(scripted.remainingResponses(), 0);
  });
}

test("projection uses historic marker bytes and timestamps, not today's handoff text", async (t) => {
  const { record } = await fresh(t);
  const turn = await accept(record);
  await run(record, turn, [
    fauxAssistantMessage(fauxToolCall("probe_done", doneInput), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("Done."),
  ]);
  await settle(record, turn);
  const view = record.view();
  const historic = {
    ...view,
    entries: view.entries.map((entry) =>
      entry.kind === "probe-handoff"
        ? {
            ...entry,
            content: "Stored text from an earlier release.",
            timestamp: 42,
          }
        : entry
    ),
  } satisfies RecordView;
  const expectedMarker = {
    content: [{ text: "Stored text from an earlier release.", type: "text" }],
    role: "user",
    timestamp: 42,
  };
  assert.deepEqual(projectHistory(historic).at(-1), expectedMarker);
  assert.deepEqual(teacherHandoff(historic)?.messages.at(-1), expectedMarker);
  assert.deepEqual(
    projectHistory(historic).slice(0, -1),
    view.entries.flatMap((entry) =>
      entry.kind === "probe-handoff" ? [] : [entry.message]
    )
  );
  assert.deepEqual(phase({ ...view, phaseEvents: [] }), { kind: "probe" });
  assert.equal(teacherHandoff({ ...view, phaseEvents: [] }), null);
  assert.equal(
    teacherHandoff({
      ...view,
      entries: view.entries.filter((entry) => entry.kind !== "probe-handoff"),
    }),
    null
  );
});

test("a bare conclusion call remains probe, but a saved success recovers to the teacher handoff without replay", async (t) => {
  const { labs, record, store } = await fresh(t);
  const turn = await accept(record);
  const call = fauxToolCall("probe_done", doneInput, { id: "done" });
  await record.commit({
    kind: "message-end",
    message: fauxAssistantMessage(call, { stopReason: "toolUse" }),
    messageId: "conclusion-call",
    turn,
  });
  assert.deepEqual(phase(record.view()), { kind: "probe" });
  assert.equal(teacherHandoff(record.view()), null);
  const result = await probeDoneTool((id) => gate(record, id)).execute(
    call.id,
    doneInput
  );
  assert.ok(result.details.ok);
  await record.commit({
    kind: "message-end",
    message: {
      content: result.content,
      details: {
        event: {
          ...result.details.event,
          assessment,
          source: { ...result.details.event.source },
        },
        ok: true,
      },
      isError: false,
      role: "toolResult",
      timestamp: 20,
      toolCallId: call.id,
      toolName: call.name,
    },
    messageId: "conclusion-result",
    turn,
  });
  assert.equal(phase(record.view()).kind, "plan");
  assert.equal(teacherHandoff(record.view()), null);
  const saved = record.view();
  await store.close();
  const reopenedStore = await openStore(labs, join(labs, "../learning"));
  t.after(() => reopenedStore.close());
  const reopened = await reopenedStore.open(saved.id);
  assert.ok(reopened);
  assert.equal(reopened.repair.addedHandoff, true);
  const handoff = teacherHandoff(reopened.record.view());
  assert.ok(handoff);
  assert.equal(reopened.record.view().phaseEvents.length, 1);
  assert.deepEqual(handoff.conclusion, saved.phaseEvents[0]);
});

test("phase folds the first explicit event even when later saved events are supplied", async (t) => {
  const { record } = await fresh(t);
  const first = {
    assessment,
    id: "first",
    source: { assistantId: "first-call", ordinal: 0 },
    type: "probe-concluded",
  } as const;
  const second = { ...first, id: "second" };
  assert.deepEqual(phase({ ...record.view(), phaseEvents: [first, second] }), {
    agent: "teacher",
    conclusion: first,
    kind: "plan",
  });
});
