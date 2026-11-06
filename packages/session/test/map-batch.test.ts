import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { history } from "../src/history.ts";
import { Sessions } from "../src/index.ts";
import {
  doneArgs,
  only,
  pending,
  promptsDirectory,
  send,
  start,
} from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const mapA = "graph TD\n a[Original foundation]";
const mapB = "graph TD\n b[Revised foundation]";
const quiz = (nodeId: string) => ({
  correctAnswer: "many",
  explanation: "Independent misses may each read the database.",
  nodeId,
  options: [
    { label: "Start independent reads", value: "many" },
    { label: "Automatically share one read", value: "one" },
  ],
  question: "What can simultaneous independent misses do?",
  type: "predict",
});

test("same-batch map replacement cannot retroactively reject a card saved against the preceding map", async (t) => {
  const { labs, sessions, scripted } = await start(t, [
    fauxAssistantMessage(fauxToolCall("probe_done", doneArgs), toolUse),
    fauxAssistantMessage("Starting point saved."),
    fauxAssistantMessage(fauxToolCall("plan_init", { mermaid: mapA }), toolUse),
    fauxAssistantMessage("Here is the proposed route. Shall we start?"),
    fauxAssistantMessage(
      [
        fauxToolCall("plan_init", { mermaid: mapB }, { id: "rewrite" }),
        fauxToolCall("quiz", quiz("a"), { id: "old-map-question" }),
      ],
      toolUse
    ),
    fauxAssistantMessage("Your answer to the original foundation is saved."),
  ]);
  const session = await sessions.createLearning({
    createId: "map-prefix",
    mechanics: "choice",
  });
  await send(session, "goal", {
    kind: "message",
    text: "Understand independent requests.",
  });
  await send(session, "approve", {
    kind: "message",
    text: "Yes, let's begin.",
  });
  assert.equal(session.view().record.currentPlan?.tree.nodes[0]?.id, "b");
  const question = only(
    session.view().record.questions.filter((state) => state.kind === "pending")
  );
  assert.equal(
    question.entry.face.nodeId,
    "a",
    "the card uses the map active when its assistant message saved"
  );
  assert.equal(
    pending(session.view().record).length,
    1,
    "execution must not reject a saved card against the later map"
  );
  await send(session, "answer", {
    answer: { confidence: 70, kind: "submit", values: ["many"] },
    kind: "answer",
    question: question.entry.id,
  });
  assert.equal(scripted.remainingResponses(), 0);
  const before = history(session.view().record);
  await sessions.close();
  const reopened = await Sessions.start({
    labsDirectory: labs,
    models: faux([]).runtime,
    promptsDirectory,
  });
  t.after(() => reopened.close());
  const restored = await reopened.open(session.id);
  assert.deepEqual(history(restored.view().record), before);
  assert.equal(restored.view().record.questions[0]?.kind, "answered");
});

test("a new node introduced in the same assistant batch is not usable until its map has saved", async (t) => {
  const { sessions, scripted } = await start(t, [
    fauxAssistantMessage(fauxToolCall("probe_done", doneArgs), toolUse),
    fauxAssistantMessage("Starting point saved."),
    fauxAssistantMessage(fauxToolCall("plan_init", { mermaid: mapA }), toolUse),
    fauxAssistantMessage("Shall we start?"),
    fauxAssistantMessage(
      [
        fauxToolCall("plan_init", { mermaid: mapB }, { id: "rewrite" }),
        fauxToolCall("quiz", quiz("b"), { id: "too-early" }),
      ],
      toolUse
    ),
    (context) => {
      const errors = context.messages.filter(
        (message) => message.role === "toolResult" && message.isError
      );
      assert.equal(errors.length, 1);
      assert.ok(JSON.stringify(errors[0]).includes("nodeId"));
      return fauxAssistantMessage(
        fauxToolCall("quiz", quiz("b"), { id: "retry-after-save" }),
        toolUse
      );
    },
  ]);
  const session = await sessions.createLearning({
    createId: "map-new-node",
    mechanics: "choice",
  });
  await send(session, "goal", {
    kind: "message",
    text: "Understand independent requests.",
  });
  await send(session, "approve", { kind: "message", text: "Yes." });
  const question = only(
    session.view().record.questions.filter((state) => state.kind === "pending")
  );
  assert.equal(question.entry.face.nodeId, "b");
  assert.equal(scripted.remainingResponses(), 0);
});
