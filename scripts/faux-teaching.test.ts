import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  Context,
  Message,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  createInitialSystemMessage,
  toToolDeclaration,
} from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { teacherTurn } from "@learning-harness/phases";
import { teachingResponse } from "./faux-teaching.ts";

function result(toolName: string): ToolResultMessage {
  return {
    content: [{ text: "{}", type: "text" }],
    isError: false,
    role: "toolResult",
    timestamp: 1,
    toolCallId: toolName,
    toolName,
  };
}
function context(recall: boolean, messages: Message[]): Context {
  const phase = teacherTurn("fixture", recall ? "recall" : "choice", () => [
    "shared",
  ]);
  return { messages, tools: phase.tools.map(toToolDeclaration) };
}
function called(response: ReturnType<typeof teachingResponse>) {
  assert.ok(response);
  return response.content.find((block) => block.type === "toolCall");
}

test("native faux transcript declarations on the leading system message select the teacher", () => {
  const turn = teacherTurn("teacher fixture", "recall", () => ["shared"]);
  const system = createInitialSystemMessage(
    turn.systemPrompt,
    turn.tools.map(toToolDeclaration)
  );
  assert.ok(system);
  const native: Context = { messages: [system, result("probe_done")] };
  assert.equal(called(teachingResponse(native))?.name, "plan_init");
  const afterPlan: Context = {
    messages: [
      system,
      result("plan_init"),
      { content: "Go ahead", role: "user", timestamp: 2 },
    ],
  };
  assert.equal(called(teachingResponse(afterPlan))?.name, "explain");
});

test("faux teacher responds to the actual registry rather than inherited probe_done", () => {
  assert.equal(
    teachingResponse({ messages: [result("probe_done")], tools: [] }),
    undefined
  );
  const proposed = teachingResponse(context(false, [result("probe_done")]));
  assert.equal(called(proposed)?.name, "plan_init");
  const presentation = teachingResponse(
    context(false, [result("probe_done"), result("plan_init")])
  );
  assert.equal(
    called(presentation),
    undefined,
    "presenting the map waits for a learner reply"
  );
});

for (const recall of [false, true]) {
  test(`faux ${recall ? "explain" : "quiz"} fixture distinguishes prediction, teaching/check and completion`, () => {
    const base: Message[] = [
      result("probe_done"),
      result("plan_init"),
      fauxAssistantMessage("Proposed route"),
      { content: "Go ahead", role: "user", timestamp: 2 },
    ];
    const predict = called(teachingResponse(context(recall, base)));
    assert.ok(predict);
    assert.equal(predict.name, recall ? "explain" : "quiz");
    assert.equal(predict.arguments.type, "predict");
    assert.equal(predict.arguments.nodeId, "shared");
    const afterPrediction = [...base, result(recall ? "explain" : "quiz")];
    const response = teachingResponse(context(recall, afterPrediction));
    assert.ok(response);
    assert.equal(
      response.content[0]?.type,
      "text",
      "complete teaching is before the check"
    );
    const check = called(response);
    assert.equal(check?.arguments.type, "check");
    const finished = teachingResponse(
      context(recall, [...afterPrediction, result(recall ? "explain" : "quiz")])
    );
    assert.equal(called(finished), undefined);
  });
}

test("explicit lab fixture reads a bounded lab without generating a selection command", () => {
  const base: Message[] = [
    result("plan_init"),
    { content: "LAB_BRIDGE_FIXTURE", role: "user", timestamp: 2 },
  ];
  assert.equal(
    called(teachingResponse(context(false, base)))?.name,
    "lab_list"
  );
  assert.equal(
    called(teachingResponse(context(false, [...base, result("lab_list")])))
      ?.name,
    "lab_read"
  );
  const recommendation = teachingResponse(
    context(false, [...base, result("lab_list"), result("lab_read")])
  );
  assert.equal(called(recommendation), undefined);
  assert.ok(
    JSON.stringify(recommendation).includes(
      "Reading its spec has not selected it"
    )
  );
  const selected = teachingResponse(
    context(false, [
      ...base,
      result("lab_list"),
      result("lab_read"),
      {
        content:
          "The learner explicitly chose to use the lab cache-stampede within this learning session. Its supplied spec...",
        role: "user",
        timestamp: 3,
      },
    ])
  );
  assert.ok(
    JSON.stringify(selected).includes(
      "chosen lab and its supplied spec are saved"
    )
  );
  assert.equal(called(selected), undefined);
});
