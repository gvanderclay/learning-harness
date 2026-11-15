import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import type { ToolCall } from "@earendil-works/pi-ai";
import {
  createFauxCore,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { Type } from "typebox";
import { questionStopper, questionTools } from "../src/index.ts";
import { planets } from "./fixtures.ts";

const acknowledgement = fauxAssistantMessage("The next turn ran.");
const missingCommittedAnswer =
  /Validation failed for tool "recall":[\s\S]*correctAnswer: missing/u;

async function runBatch(calls: ToolCall[], otherError = false) {
  const faux = createFauxCore({});
  faux.setResponses([
    fauxAssistantMessage(calls, { stopReason: "toolUse" }),
    acknowledgement,
  ]);
  const note: AgentTool = {
    description: "Record a note.",
    execute: () =>
      Promise.resolve({
        content: [{ text: "Noted.", type: "text" }],
        details: null,
        isError: otherError,
      }),
    label: "note",
    name: "note",
    parameters: Type.Object({}),
  };
  const agent = new Agent({
    finishTurn: questionStopper(),
    initialState: {
      model: faux.getModel(),
      tools: [
        ...questionTools("choice"),
        ...questionTools("recall").filter((tool) => tool.name === "recall"),
        note,
      ],
    },
    streamFn: faux.streamSimple,
  });
  await agent.prompt("Go.");
  return { messages: agent.state.messages, requests: faux.state.callCount };
}

describe("question stopper through the Agent loop", () => {
  it("ends single-question batches for every question tool", async () => {
    const cases = [
      fauxToolCall("probe", planets),
      fauxToolCall("recall", {
        correctAnswer: "A commitment.",
        question: "Explain.",
      }),
      fauxToolCall("ask_user_question", { question: "Which topic?" }),
    ];
    await Promise.all(
      cases.map(async (call) => {
        const result = await runBatch([call]);
        assert.equal(result.requests, 1);
      })
    );
  });

  it("ends a mixed batch even when the unrelated result is an error", async () => {
    await Promise.all(
      [false, true].map(async (otherError) => {
        const result = await runBatch(
          [
            fauxToolCall("note", {}, { id: "note" }),
            fauxToolCall("probe", planets, { id: "probe" }),
          ],
          otherError
        );
        assert.equal(result.requests, 1);
        assert.deepEqual(
          result.messages
            .filter((message) => message.role === "toolResult")
            .map((message) => message.toolCallId),
          ["note", "probe"]
        );
      })
    );
  });

  it("continues a nonquestion batch", async () => {
    const result = await runBatch([fauxToolCall("note", {})]);
    assert.equal(result.requests, 2);
  });

  it("continues a batch when any question fails cross-field validation", async () => {
    const result = await runBatch([
      fauxToolCall("probe", planets, { id: "valid" }),
      fauxToolCall(
        "probe",
        { ...planets, correctAnswer: "unknown" },
        { id: "invalid" }
      ),
      fauxToolCall("note", {}),
    ]);
    assert.equal(result.requests, 2);
    assert.ok(
      result.messages.some(
        (message) =>
          message.role === "toolResult" &&
          message.toolCallId === "invalid" &&
          message.isError
      )
    );
  });

  it("continues a batch when any question fails schema validation", async () => {
    const result = await runBatch([
      fauxToolCall("probe", planets),
      fauxToolCall("recall", { question: "Explain." }),
    ]);
    assert.equal(result.requests, 2);
    const failure = result.messages.find(
      (message) => message.role === "toolResult" && message.isError
    );
    assert.ok(failure?.role === "toolResult");
    assert.match(
      failure.content
        .map((block) => (block.type === "text" ? block.text : ""))
        .join("\n"),
      missingCommittedAnswer
    );
  });

  it("retries an invalid question and ends at its repaired replacement", async () => {
    const faux = createFauxCore({});
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("probe", { ...planets, correctAnswer: "unknown" }),
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(
        [
          fauxToolCall("probe", {
            ...planets,
            multiSelect: "false",
            options: JSON.stringify(planets.options),
          }),
          fauxToolCall("ask_user_question", { question: "Which topic?" }),
        ],
        { stopReason: "toolUse" }
      ),
      acknowledgement,
    ]);
    const agent = new Agent({
      finishTurn: questionStopper(),
      initialState: {
        model: faux.getModel(),
        tools: [...questionTools("choice")],
      },
      streamFn: faux.streamSimple,
    });
    await agent.prompt("Go.");
    assert.equal(faux.state.callCount, 2);
  });
});
