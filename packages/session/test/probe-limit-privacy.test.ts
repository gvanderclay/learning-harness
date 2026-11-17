import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type {
  Context,
  JsonObject,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import {
  openStore,
  type RecordHandle,
  type TurnId,
} from "@learning-harness/record";
import { history, snapshot } from "../src/history.ts";
import {
  labsDirectory,
  promptsDirectory,
  send,
  startSessions,
} from "./support.ts";

const assessment = {
  forLearner: "- Establish a starting point.",
  strands: [{ assessment: "Not measured", strand: "Shared work" }],
};
const completion = {
  briefId: "current",
  kind: "partial",
  omittedCriteria: [
    { criterionId: "PRIVATE_OMITTED_ID", reason: "Not measured" },
  ],
  strands: [
    {
      ceiling: [],
      criterionId: "PRIVATE_CURRENT_ID",
      floor: [],
      strandIndex: 0,
    },
  ],
  targetRevision: 1,
  version: 1,
};
const secrets = [
  "PRIVATE_OLD_ID",
  "PRIVATE_CURRENT_ID",
  "PRIVATE_OMITTED_ID",
  "PRIVATE_EXPECTATION",
  "PRIVATE_QUOTE",
  "PRIVATE_KEY",
];
async function savedTool(
  record: RecordHandle,
  turn: TurnId,
  id: string,
  name: string,
  args: JsonObject,
  details: JsonObject
) {
  const call = fauxToolCall(name, args, { id });
  await record.commit({
    kind: "message-end",
    message: fauxAssistantMessage(call, { stopReason: "toolUse" }),
    messageId: id,
    turn,
  });
  const message: ToolResultMessage = {
    content: [{ text: "Saved.", type: "text" }],
    details,
    isError: false,
    role: "toolResult",
    timestamp: 10,
    toolCallId: call.id,
    toolName: name,
  };
  await record.commit({
    kind: "message-end",
    message,
    messageId: `${id}-result`,
    turn,
  });
}
async function seeded(labs: string) {
  const store = await openStore(labs, join(labs, "../learning"));
  try {
    const record = await store.createLearning({
      createId: "human-limit-labels",
      mechanics: "choice",
    });
    const accepted = await record.commit({
      command: "goal" as import("@learning-harness/record").CommandId,
      input: { kind: "message", text: "Learn shared work" },
      kind: "input",
      now: 1,
    });
    assert.ok(accepted.kind === "accepted" && accepted.startTurn);
    const turn = accepted.startTurn;
    const [opening] = record.view().entries;
    assert.ok(opening);
    const criterion = (id: string, ability: string) => ({
      ability,
      evidence: [
        {
          handle: "l1",
          id: "private-evidence",
          kind: "learner",
          quote: "PRIVATE_QUOTE",
          target: "learner message",
        },
      ],
      expectation: "PRIVATE_EXPECTATION",
      id,
      mode: "sourced",
    });
    const prepare = (id: string, criteria: JsonObject[]) => ({
      kind: "probe-preparation",
      ok: true,
      preparation: {
        acceptedAt: 10,
        anchors: [opening.id],
        coverage: { gaps: [], notes: [], supported: [] },
        criteria,
        goal: "Learn shared work",
        id,
        protocol: 1,
        targetRevision: 1,
      },
    });
    await savedTool(
      record,
      turn,
      "old",
      "probe_prepare",
      {},
      prepare("old-brief", [
        criterion("PRIVATE_OLD_ID", "Describe independent readers"),
      ])
    );
    await savedTool(
      record,
      turn,
      "current",
      "probe_prepare",
      {},
      prepare("current-brief", [
        criterion("PRIVATE_CURRENT_ID", "Describe shared work"),
        criterion("PRIVATE_OMITTED_ID", "Explain waiter coordination"),
      ])
    );
    await savedTool(
      record,
      turn,
      "rejected",
      "probe_question_check",
      { correctAnswer: "PRIVATE_KEY" },
      { error: "Unsupported", kind: "probe-question-check", ok: false }
    );
    await record.commit({ kind: "settle", now: 20, outcome: "complete", turn });
    return record.view().id;
  } finally {
    await store.close();
  }
}
function response(context: Context) {
  const names =
    context.tools?.map((tool) => tool.name) ??
    context.messages.flatMap((message) =>
      message.role === "system"
        ? (message.toolsAdded?.map((tool) => tool.name) ?? [])
        : []
    );
  if (names.includes("plan_init")) {
    return fauxAssistantMessage(
      fauxToolCall("ask_user_question", {
        options: [
          { label: "Yes", value: "yes" },
          { label: "Revise", value: "revise" },
        ],
        question: "Confirm the route?",
      }),
      { stopReason: "toolUse" }
    );
  }
  const results = context.messages.filter(
    (message) => message.role === "toolResult"
  );
  if (results.some((message) => message.toolName === "probe_done")) {
    return fauxAssistantMessage("The limited starting point is saved.");
  }
  return fauxAssistantMessage(
    results.some((message) => message.toolName === "probe_finish_choice")
      ? fauxToolCall("probe_done", {
          assessment,
          completion: { ...completion, partialChoice: "f1" },
        })
      : fauxToolCall("probe_finish_choice", { assessment, completion }),
    { stopReason: "toolUse" }
  );
}
function publicOnly(value: unknown) {
  const text = JSON.stringify(value);
  for (const secret of secrets) {
    assert.ok(!text.includes(secret), secret);
  }
  return text;
}
test("omitted and superseded labels expose ability only on card, learner list, snapshot, history and SSE", async (t) => {
  const labs = await labsDirectory(t);
  const id = await seeded(labs);
  const scripted = faux(Array.from({ length: 10 }, () => response));
  const sessions = await startSessions({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await sessions.open(id);
  const events: unknown[] = [];
  const feed = await session.watch();
  const consuming = (async () => {
    for await (const event of feed.events) {
      events.push(event);
    }
  })();
  t.after(async () => {
    feed.close();
    await consuming;
  });
  await send(session, "show", { kind: "message", text: "Show the limits." });
  const [choice] = session.view().record.questions;
  assert.ok(choice?.kind === "pending");
  const card = publicOnly(choice.entry.face);
  assert.ok(card.includes("Explain waiter coordination"));
  assert.ok(card.includes("Describe independent readers"));
  await send(session, "approve", {
    answer: { kind: "submit", values: ["begin-teaching"] },
    kind: "answer",
    question: choice.entry.id,
  });
  const view = session.view();
  const [event] = view.record.phaseEvents;
  assert.ok(event);
  assert.ok(
    publicOnly(event.assessment.forLearner).includes(
      "Explain waiter coordination"
    )
  );
  assert.ok(
    publicOnly(event.assessment.forLearner).includes(
      "Describe independent readers"
    )
  );
  publicOnly(history(view.record));
  publicOnly(snapshot(view));
  publicOnly(events);
  assert.equal(
    event.completion?.limits.find((limit) => limit.bound === "omitted")?.label,
    "Explain waiter coordination"
  );
  assert.equal(
    event.completion?.limits.find((limit) => limit.bound === "superseded")
      ?.label,
    "Describe independent readers"
  );
});
