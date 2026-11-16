import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { memoryFolders } from "@learning-harness/sources";
import {
  groundedProbeResponse,
  isGroundedProbeRequest,
} from "./helpers/grounded-probe.ts";
import { sourceFolder } from "./helpers/probe.ts";
import {
  labsDirectory,
  layoutSession,
  pending,
  promptsDirectory,
  savedText,
  send,
  settled,
  startSessions,
} from "./support.ts";

/** Layout-gated creation and request composition. */
const toolUse = { stopReason: "toolUse" } as const;
const plan = "graph TD\n  misses[Cache misses] --> flight[Single flight]";

function options() {
  return {
    ability: "Explain how a shared in-flight read prevents duplicate work",
    assessment: {
      forLearner:
        "- You can explain the shared read.\n- Next, trace the waiters.",
      strands: [
        {
          assessment: "Floor: one read. Ceiling: waiter scope.",
          strand: "single flight",
        },
      ],
      summary: "Build from the shared read.",
    },
    expectation:
      "Names concurrent misses and the shared read later callers wait on.",
    goal: "Understand single-flight caching.",
    guidance: {
      file: "guide.md",
      kind: "file" as const,
      quote: "Single-flight collapses concurrent misses into one database read",
    },
    questions: [
      {
        correctAnswer: "many",
        explanation: "Each miss independently reaches the database.",
        options: [
          { label: "One request", value: "one" },
          { label: "Many requests", value: "many" },
        ],
        stem: "How many database reads can concurrent misses on one expired key start?",
      },
    ],
  };
}

/** The teacher after the automatic handoff: save a plan, then present it. */
function teacher(context: Context) {
  const planned = context.messages.some(
    (message) =>
      message.role === "toolResult" && message.toolName === "plan_init"
  );
  return planned
    ? fauxAssistantMessage("A route through shared work.")
    : fauxAssistantMessage(
        fauxToolCall("plan_init", { mermaid: plan }),
        toolUse
      );
}

test("a stamped start creates stamped learning sessions and never stamps practice", async (t) => {
  const source = await sourceFolder(t);
  const folders = memoryFolders();
  await folders.write({ folders: [source] });
  const labs = await labsDirectory(t);
  const probe = groundedProbeResponse(options());
  const scripted = faux(
    Array.from(
      { length: 40 },
      () => (context: Context) =>
        isGroundedProbeRequest(context) ? probe(context) : teacher(context)
    )
  );
  const sessions = await startSessions({
    contextLayout: "event-anchored",
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
    sources: { folders, protectedRoots: [] },
  });
  t.after(() => sessions.close());
  // Recall keeps the conclusion contract out of this test; the stamp is mechanics-independent.
  const learning = await layoutSession(
    sessions,
    labs,
    "layout-learning",
    "recall"
  );
  assert.equal(learning.view().record.contextLayout, "event-anchored");
  assert.equal(learning.view().record.probePolicy, "source-grounded");
  await send(learning, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const [question] = pending(learning.view().record);
  assert.ok(question, "the grounded probe posed its diagnostic");
  await send(learning, "answer-1", {
    answer: {
      confidence: 80,
      kind: "submit",
      text: "Every miss reaches the database independently.",
      values: [],
    },
    kind: "answer",
    question,
  });
  await settled(learning);
  assert.ok(learning.view().record.currentPlan, "the teacher saved a plan");
  const practice = await sessions.createLearning({
    createId: "layout-practice",
    mechanics: "choice",
    practiceFrom: learning.id,
  });
  assert.equal(practice.view().record.kind, "practice");
  assert.equal(practice.view().record.contextLayout, "legacy");
  assert.equal(
    (await savedText(labs, practice.id)).includes("contextLayout"),
    false
  );
  assert.ok((await savedText(labs, learning.id)).includes('"contextLayout"'));
});

interface Captured {
  readonly messages: readonly Context["messages"][number][];
  readonly system: string;
  readonly tools: NonNullable<Context["tools"]>;
}

function capture(context: Context): Captured {
  const [first] = context.messages;
  const system = first?.role === "system" ? first : undefined;
  return {
    messages: context.messages,
    system: typeof system?.content === "string" ? system.content : "",
    tools: context.tools ?? system?.toolsAdded ?? [],
  };
}

/** The same first prober turn, as the provider sees it, in a stamped or unstamped session. */
async function firstRequest(
  t: Parameters<typeof labsDirectory>[0],
  contextLayout: boolean
): Promise<Captured> {
  const labs = await labsDirectory(t);
  const requests: Captured[] = [];
  const reply = (context: Context) => {
    requests.push(capture(context));
    return fauxAssistantMessage("Let us start from what you already know.");
  };
  const scripted = faux([reply, reply, reply]);
  const sessions = await startSessions({
    ...(contextLayout ? { contextLayout: "event-anchored" as const } : {}),
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await sessions.createLearning({
    createId: "same-turn",
    mechanics: "choice",
  });
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand cache misses.",
  });
  const [request] = requests;
  assert.ok(request, "the prober request was captured");
  return request;
}

test("a stamped first prober request uses v2 text and annotations; legacy keeps its catalog", async (t) => {
  const stamped = await firstRequest(t, true);
  const plain = await firstRequest(t, false);
  assert.notEqual(stamped.system, plain.system);
  assert.ok(!stamped.system.includes("SAVED EVIDENCE CATALOG"));
  assert.ok(plain.system.includes("SAVED EVIDENCE CATALOG"));
  // B7 declares the prepared roster immediately; session_state remains before probe_done.
  assert.deepEqual(
    stamped.tools.map((tool) => tool.name),
    [
      "probe",
      "ask_user_question",
      "probe_prepare",
      "probe_source_gap",
      "probe_question_check",
      "probe_finish_choice",
      "read",
      "ls",
      "find",
      "grep",
      "pdf",
      "web_search",
      "web_fetch",
      "session_state",
      "probe_done",
    ]
  );
  // context-layout-requests.test.ts pins every approved v2 description by hash.
  assert.equal(
    plain.tools.some((tool) => tool.name === "session_state"),
    false,
    "an unstamped session declares no state tool"
  );
  // Wall-clock timestamps are the one difference creation time cannot share, and the leading
  // system message carries the tool declarations asserted above.
  const shape = (messages: Captured["messages"]) =>
    messages.map((message) => {
      const { timestamp: _timestamp, ...rest } = message;
      if (rest.role !== "system") {
        return rest;
      }
      const { toolsAdded: _toolsAdded, ...system } = rest;
      return system;
    });
  assert.notDeepEqual(shape(stamped.messages), shape(plain.messages));
  assert.ok(
    JSON.stringify(stamped.messages).includes("APP STATE AFTER THIS EVENT")
  );
  assert.ok(
    !JSON.stringify(plain.messages).includes("APP STATE AFTER THIS EVENT")
  );
});
