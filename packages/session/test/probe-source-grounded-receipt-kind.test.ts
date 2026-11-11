import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { FauxRuntime } from "@learning-harness/models";
import { savedReceipts } from "@learning-harness/record";
import {
  briefIdFrom,
  guide,
  handleFrom,
  learnerHandleFrom,
  probeSession,
  receiptFrom,
  refusalTexts,
  sourceFolder,
  targetRevisionFrom,
} from "./helpers/probe.ts";
import { pending, send } from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const goal = "I want to understand single-flight caching.";
const stem =
  "Why does a single-flight guard stop a cache stampede after expiry?";
const options = [
  { label: "One", value: "one" },
  { label: "Many", value: "many" },
];
const explanation =
  "All concurrent misses reach the database without coordination.";
const ALREADY_USED = /already used/u;

function readStep(path: string) {
  return fauxAssistantMessage(
    fauxToolCall("read", { path }, { id: "read" }),
    toolUse
  );
}

function prepareStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_prepare",
      {
        action: "commit",
        brief: {
          anchors: [learnerHandleFrom(context)],
          coverage: { gaps: [], notes: [], supported: ["wick"] },
          criteria: [
            {
              ability: "Explain the stampede guard",
              evidence: [
                {
                  end: guide.indexOf(";"),
                  handle: handleFrom(context),
                  start: 0,
                },
              ],
              expectation: "Names the shared read.",
              id: "wick",
              mode: "sourced",
            },
          ],
          goal: "Understand single-flight caching.",
        },
        predecessor: null,
        targetRevision: targetRevisionFrom(context),
      } as never,
      { id: "prepare" }
    ),
    toolUse
  );
}

function checkStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_question_check",
      {
        briefId: briefIdFrom(context),
        correctAnswer: "many",
        criterionId: "wick",
        evidence: [
          { end: guide.indexOf(";"), handle: handleFrom(context), start: 0 },
        ],
        explanation,
        options,
        question: stem,
        targetRevision: targetRevisionFrom(context),
        tool: "probe",
      } as never,
      { id: "check" }
    ),
    toolUse
  );
}

function acceptVerdict() {
  return fauxAssistantMessage(
    JSON.stringify({
      reason: "The quoted sentence entails the question and key.",
      support: [1],
      verdict: "accept",
    })
  );
}

function askStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "ask_user_question",
      {
        options: [
          { label: "Continue", value: "continue" },
          { label: "Stop", value: "stop" },
        ],
        question: "Should we continue this target?",
        supportReceipt: receiptFrom(context),
      } as never,
      { id: "ask" }
    ),
    toolUse
  );
}

function gradedStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe",
      {
        correctAnswer: "many",
        explanation,
        options,
        question: stem,
        supportReceipt: receiptFrom(context),
      },
      { id: "card" }
    ),
    toolUse
  );
}

function countChecker(counter: { count: number }, runtime: FauxRuntime) {
  return {
    ...runtime.runtime,
    stream: (
      model: Parameters<FauxRuntime["runtime"]["stream"]>[0],
      context: Parameters<FauxRuntime["runtime"]["stream"]>[1],
      streamOptions: Parameters<FauxRuntime["runtime"]["stream"]>[2]
    ) => {
      const [system] = context.messages;
      if (
        system?.role === "system" &&
        String(system.content).startsWith(
          "You check one proposed diagnostic question"
        )
      ) {
        counter.count += 1;
      }
      return runtime.runtime.stream(model, context, streamOptions);
    },
  };
}

test("R2-B12: an unrelated ungraded ask does not consume an unused receipt, and a genuine card still refuses reuse", async (t) => {
  const source = await sourceFolder(t);
  const path = join(source, "guide.md");
  const counter = { count: 0 };
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      prepareStep,
      checkStep,
      acceptVerdict(),
      fauxAssistantMessage("Checked."),
      askStep,
      gradedStep,
      gradedStep,
      fauxAssistantMessage("No further question."),
    ],
    sources: source,
    wrap: (runtime) => countChecker(counter, runtime),
  });
  await send(started.session, "goal", { kind: "message", text: goal });
  let view = started.session.view().record;
  assert.equal(savedReceipts(view.entries).length, 1);
  assert.equal(counter.count, 1);

  await send(started.session, "ask", {
    kind: "message",
    text: "First clarify whether to continue.",
  });
  view = started.session.view().record;
  const openAsk = view.questions.filter((item) => item.kind === "pending");
  assert.equal(openAsk.length, 1);
  const ask = openAsk[0]?.entry;
  assert.ok(ask, "the ordinary clarification must still open its card");
  assert.equal(ask.face.kind, "ask");

  await send(started.session, "answer-ask", {
    answer: { kind: "submit", values: ["continue"] },
    kind: "answer",
    question: ask.id,
  });
  view = started.session.view().record;
  const openCard = view.questions.filter((item) => item.kind === "pending");
  assert.equal(openCard.length, 1);
  const card = openCard[0]?.entry;
  assert.ok(card, "the exact checked question must publish its card");
  assert.equal(card.face.kind, "probe");
  assert.deepEqual(refusalTexts(view, "probe"), []);
  assert.equal(counter.count, 1, "publication must not spend another verifier");
  assert.equal(savedReceipts(view.entries).length, 1);
  assert.equal(started.scripted.remainingResponses(), 2);

  await send(started.session, "answer-probe", {
    answer: { confidence: 60, kind: "submit", values: ["many"] },
    kind: "answer",
    question: card.id,
  });
  view = started.session.view().record;
  assert.equal(pending(view).length, 0);
  assert.equal(
    view.questions.filter((item) => item.kind === "pending").length,
    0
  );
  const refusals = refusalTexts(view, "probe");
  assert.equal(
    refusals.length,
    1,
    "a genuinely consumed receipt still refuses reuse"
  );
  assert.match(refusals[0] ?? "", ALREADY_USED);
  assert.equal(
    view.questions.filter((state) => state.kind === "answered").length,
    2,
    "the clarification and the published probe are both answered"
  );
  assert.equal(savedReceipts(view.entries).length, 1);
  assert.equal(started.scripted.remainingResponses(), 0);
  assert.equal(counter.count, 1);
});
