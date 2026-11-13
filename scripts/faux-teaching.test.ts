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
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { teacherTurn } from "@learning-harness/phases";
import { measuredStages, teachingResponse } from "./faux-teaching.ts";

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
    const closing = called(finished);
    assert.equal(closing?.name, "ask_user_question");
    assert.ok(finished && closing);
    const afterChoice = teachingResponse(
      context(recall, [
        ...afterPrediction,
        result(recall ? "explain" : "quiz"),
        finished,
        { ...result("ask_user_question"), toolCallId: closing.id },
      ])
    );
    assert.equal(
      called(afterChoice),
      undefined,
      "the closing choice can end in prose"
    );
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

for (const recall of [false, true]) {
  test(`measured-run marker reaches prediction, evidence, learner gap and tagged ${recall ? "explain" : "quiz"} transfer`, () => {
    const messages: Message[] = [
      result("plan_init"),
      { content: "MEASURED_RUN_FIXTURE", role: "user", timestamp: 2 },
    ];
    const respond = () => teachingResponse(context(recall, messages));
    const complete = (name: string, text = "{}") => {
      const response = respond();
      const call = called(response);
      assert.equal(call?.name, name);
      assert.ok(response && call);
      messages.push(response, {
        ...result(name),
        content: [{ text, type: "text" }],
        toolCallId: call.id,
      });
      return call;
    };
    complete("lab_list");
    complete("lab_read");
    assert.equal(called(respond()), undefined);
    messages.push({
      content:
        "The learner explicitly chose to use the lab cache-stampede within this learning session. Its supplied spec...",
      role: "user",
      timestamp: 3,
    });
    const prediction = complete(
      "ask_user_question",
      '{"text":"1 fetch; confidence 70%; because callers share work."}'
    );
    assert.ok(
      String(prediction.arguments.question).includes("number or yes/no")
    );
    const instructions = respond();
    assert.ok(instructions);
    assert.ok(JSON.stringify(instructions).includes("just run-k6"));
    assert.equal(called(instructions), undefined);
    messages.push(instructions, {
      content: "Synthetic fixture data: p99 8 ms, errors 0%; no fetch log yet.",
      role: "user",
      timestamp: 4,
    });
    const missing = complete(
      "ask_user_question",
      '{"text":"Synthetic fixture data: one fetch in each observed expiry window."}'
    );
    assert.ok(
      String(missing.arguments.question).includes("observation window")
    );
    const gap = complete(
      "ask_user_question",
      '{"text":"No gap in those windows; shared promises explain the match."}'
    );
    assert.ok(String(gap.arguments.question).includes("explain the gap"));
    const transfer = complete(recall ? "explain" : "quiz");
    assert.equal(transfer.arguments.nodeId, "shared");
    assert.equal(transfer.arguments.type, "check");
    assert.equal(called(respond())?.name, "ask_user_question");
    assert.ok(JSON.stringify(respond()).includes("scripted fixture"));
  });
}

function measuredFileMessages(error: string): Message[] {
  const prediction = fauxToolCall("ask_user_question", {
    question: measuredStages.prediction,
  });
  const read = fauxToolCall("read", { path: "/fixture/first.txt" });
  return [
    result("plan_init"),
    { content: "MEASURED_RUN_FIXTURE", role: "user", timestamp: 2 },
    {
      content:
        "The learner explicitly chose to use the lab cache-stampede within this learning session.",
      role: "user",
      timestamp: 3,
    },
    fauxAssistantMessage(prediction, { stopReason: "toolUse" }),
    { ...result("ask_user_question"), toolCallId: prediction.id },
    fauxAssistantMessage(measuredStages.instructions),
    {
      content: "MEASURED_RUN_FILE: /fixture/first.txt",
      role: "user",
      timestamp: 4,
    },
    fauxAssistantMessage(read, { stopReason: "toolUse" }),
    {
      ...result("read"),
      content: [{ text: error, type: "text" }],
      isError: true,
      toolCallId: read.id,
    },
  ];
}

test("the latest measured file request replaces an earlier denied path", () => {
  const messages = measuredFileMessages(
    "Access denied: outside the allowed folders."
  );
  messages.push({
    content: "MEASURED_RUN_FILE: /fixture/second.txt",
    role: "user",
    timestamp: 5,
  });
  const read = called(teachingResponse(context(false, messages)));
  assert.equal(read?.name, "read");
  assert.equal(read?.arguments.path, "/fixture/second.txt");
});

test("a measured file retry in the denied ask re-reads the same path after a grant", () => {
  const messages = measuredFileMessages(
    "Access denied: outside the allowed folders."
  );
  const denied = teachingResponse(context(false, messages));
  const question = called(denied);
  assert.ok(denied && question);
  messages.push(denied, {
    ...result("ask_user_question"),
    content: [
      {
        text: JSON.stringify({ text: "MEASURED_RUN_FILE: /fixture/first.txt" }),
        type: "text",
      },
    ],
    toolCallId: question.id,
  });
  const read = called(teachingResponse(context(false, messages)));
  assert.equal(read?.name, "read");
  assert.equal(read?.arguments.path, "/fixture/first.txt");
  const retried = teachingResponse(context(false, messages));
  const retriedCall = called(retried);
  assert.ok(retried && retriedCall);
  messages.push(retried, {
    ...result("read"),
    content: [
      {
        text: "Access denied: still outside the allowed folders.",
        type: "text",
      },
    ],
    isError: true,
    toolCallId: retriedCall.id,
  });
  assert.equal(
    called(teachingResponse(context(false, messages)))?.arguments.question,
    measuredStages.denied,
    "a failed retry needs fresh evidence rather than reusing the earlier fallback answer"
  );
});

for (const error of [
  "Cannot read: ENOENT: no such file or directory",
  "/fixture/first.txt is not a text file.",
]) {
  test(`measured read fallback preserves the actual error: ${error}`, () => {
    const response = called(
      teachingResponse(context(false, measuredFileMessages(error)))
    );
    assert.equal(response?.name, "ask_user_question");
    assert.ok(String(response?.arguments.question).includes(error));
    assert.equal(
      String(response?.arguments.question).includes("was denied"),
      false
    );
  });
}
