import assert from "node:assert/strict";
import test from "node:test";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import type {
  Message,
  SystemMessage,
  TranscriptContext,
} from "@earendil-works/pi-ai";
import {
  createFauxCore,
  declarationsEqual,
  fauxAssistantMessage,
  fauxToolCall,
  getCurrentSystemPrompt,
  getCurrentTools,
  getToolStateChanges,
  normalizeContext,
  resolveTranscript,
  Type,
  toToolDeclaration,
} from "@earendil-works/pi-ai";

const base = "Shared base instruction";
const probePrompt = "Probe-only instruction";
const teachPrompt = "Teach-only instruction";
const executions: { name: string; id: string }[] = [];
function tool(name: string): AgentTool {
  return {
    description: `Execute ${name}`,
    execute(id) {
      executions.push({ id, name });
      return Promise.resolve({
        content: [{ text: `${name} result`, type: "text" }],
        details: {},
      });
    },
    label: name,
    name,
    parameters: Type.Object({}),
  };
}

test("A1: phase switch and replay survive a JSON record round-trip offline", async () => {
  executions.length = 0;
  const probe = tool("probe");
  const shared = tool("shared");
  const quiz = tool("quiz");
  const probeTools = [probe, shared];
  const teachTools = [shared, quiz];
  const delta = getToolStateChanges(probeTools, teachTools);
  assert.deepEqual(delta, {
    toolsAdded: [toToolDeclaration(quiz)],
    toolsRemoved: [{ name: "probe" }],
  });

  const faux = createFauxCore({});
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("probe", {}, { id: "probe-call" }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("Probe finished"),
  ]);
  const initial: SystemMessage = {
    content: base,
    role: "system",
    sections: { phase: probePrompt },
    timestamp: 1,
    toolsAdded: probeTools.map(toToolDeclaration),
  };
  const prober = new Agent({
    initialState: {
      messages: [initial],
      model: faux.getModel(),
      tools: probeTools,
    },
    streamFn: faux.streamSimple,
  });
  await prober.prompt("Start probing");
  assert.equal(prober.state.errorMessage, undefined);
  assert.deepEqual(executions, [{ id: "probe-call", name: "probe" }]);
  const history = prober.state.messages.filter(
    (message) => message.role === "assistant" || message.role === "toolResult"
  );
  assert.ok(
    history.some(
      (message) =>
        message.role === "assistant" &&
        message.content.some(
          (block) => block.type === "toolCall" && block.id === "probe-call"
        )
    )
  );
  assert.ok(
    history.some(
      (message) =>
        message.role === "toolResult" &&
        message.toolCallId === "probe-call" &&
        message.content[0]?.type === "text" &&
        message.content[0].text === "probe result"
    )
  );

  const switchMessage: SystemMessage = {
    content: "",
    role: "system",
    sections: { phase: teachPrompt },
    ...delta,
    timestamp: 2,
  };
  const transcript = [...prober.state.messages, switchMessage];
  const restored: Message[] = JSON.parse(
    JSON.stringify({ messages: transcript })
  ).messages;

  for (const messages of [transcript, restored]) {
    assert.equal(getCurrentSystemPrompt(messages), `${base}\n\n${teachPrompt}`);
    assert.deepEqual(
      getCurrentTools(messages),
      teachTools.map(toToolDeclaration)
    );
    const expectedMessages = structuredClone(messages);
    const kept = resolveTranscript(normalizeContext({ messages }), true);
    assert.deepEqual(kept.messages, expectedMessages);
    assert.deepEqual(kept.messages.at(-1), switchMessage);
    const collapsed = resolveTranscript(normalizeContext({ messages }), false);
    assert.equal(
      collapsed.messages.filter((message) => message.role === "system").length,
      1
    );
    const [head] = collapsed.messages;
    assert.equal(head?.role, "system");
    assert.deepEqual(head.sections, { phase: teachPrompt });
    assert.equal(
      getCurrentSystemPrompt(collapsed.messages),
      `${base}\n\n${teachPrompt}`
    );
    assert.deepEqual(
      getCurrentTools(collapsed.messages),
      teachTools.map(toToolDeclaration)
    );
    for (const resolved of [kept, collapsed]) {
      const resolvedHistory = resolved.messages.filter(
        (message) => message.role !== "system"
      );
      const expectedHistory = transcript.filter(
        (message) => message.role !== "system"
      );
      assert.deepEqual(
        resolvedHistory,
        messages === restored
          ? JSON.parse(JSON.stringify(expectedHistory))
          : expectedHistory
      );
    }
  }

  // The saved declarations contain no execute function; resolve them against the runtime registry.
  const registry = new Map(
    [probe, shared, quiz].map((entry) => [entry.name, entry])
  );
  const reattached = getCurrentTools(restored).map((declaration) => {
    const executable = registry.get(declaration.name);
    assert.ok(executable);
    assert.ok(declarationsEqual(declaration, executable));
    return executable;
  });
  assert.deepEqual(
    reattached.map((entry) => entry.name),
    ["shared", "quiz"]
  );
  let seen: TranscriptContext | undefined;
  faux.setResponses([
    (context) => {
      seen = structuredClone(context);
      return fauxAssistantMessage(
        fauxToolCall("quiz", {}, { id: "quiz-call" }),
        { stopReason: "toolUse" }
      );
    },
    fauxAssistantMessage("Teaching finished"),
  ]);
  const teacher = new Agent({
    initialState: {
      messages: restored,
      model: faux.getModel(),
      tools: reattached,
    },
    streamFn: faux.streamSimple,
  });
  await teacher.prompt("Start teaching");
  assert.equal(teacher.state.errorMessage, undefined);
  assert.equal(faux.state.callCount, 4);
  assert.deepEqual(executions.at(-1), { id: "quiz-call", name: "quiz" });
  assert.ok(seen);
  assert.equal(
    seen.messages.filter((message) => message.role === "system").length,
    2
  );
  assert.equal(
    getCurrentSystemPrompt(seen.messages),
    `${base}\n\n${teachPrompt}`
  );
  assert.deepEqual(
    getCurrentTools(seen.messages),
    teachTools.map(toToolDeclaration)
  );
  assert.deepEqual(
    seen.messages.filter(
      (message) => message.role === "assistant" || message.role === "toolResult"
    ),
    JSON.parse(JSON.stringify(history))
  );
});

test("A1: agent computes phase tool changes and reload adds no fix-up", async () => {
  const probe = tool("probe");
  const shared = tool("shared");
  const quiz = tool("quiz");
  const faux = createFauxCore({});
  const initial: SystemMessage = {
    content: base,
    role: "system",
    sections: { phase: probePrompt },
    timestamp: 1,
    toolsAdded: [probe, shared].map(toToolDeclaration),
  };
  const agent = new Agent({
    initialState: {
      messages: [initial],
      model: faux.getModel(),
      tools: [probe, shared],
    },
    streamFn: faux.streamSimple,
  });
  agent.state.tools = [shared, quiz];
  faux.setResponses([fauxAssistantMessage("Switched")]);
  await agent.prompt([
    {
      content: "",
      role: "system",
      sections: { phase: teachPrompt },
      timestamp: 2,
    },
    { content: "Teach", role: "user", timestamp: 3 },
  ]);
  assert.equal(agent.state.errorMessage, undefined);
  const systems = agent.state.messages.filter(
    (message) => message.role === "system"
  );
  assert.equal(systems.length, 2);
  assert.deepEqual(systems[1], {
    content: "",
    role: "system",
    sections: { phase: teachPrompt },
    timestamp: 2,
    toolsAdded: [toToolDeclaration(quiz)],
    toolsRemoved: [{ name: "probe" }],
  });
  assert.equal(
    getCurrentSystemPrompt(agent.state.messages),
    `${base}\n\n${teachPrompt}`
  );
  assert.deepEqual(
    getCurrentTools(agent.state.messages),
    [shared, quiz].map(toToolDeclaration)
  );

  const record: Message[] = JSON.parse(JSON.stringify(agent.state.messages));
  const registry = new Map(
    [probe, shared, quiz].map((entry) => [entry.name, entry])
  );
  const tools = getCurrentTools(record).map((declaration) => {
    const executable = registry.get(declaration.name);
    assert.ok(executable);
    assert.ok(declarationsEqual(declaration, executable));
    return executable;
  });
  let seen: TranscriptContext | undefined;
  faux.setResponses([
    (context) => {
      seen = structuredClone(context);
      return fauxAssistantMessage("Resumed");
    },
  ]);
  const resumed = new Agent({
    initialState: { messages: record, model: faux.getModel(), tools },
    streamFn: faux.streamSimple,
  });
  await resumed.prompt("Continue");
  assert.equal(resumed.state.errorMessage, undefined);
  assert.ok(seen);
  assert.equal(
    seen.messages.filter((message) => message.role === "system").length,
    2
  );
  assert.equal(
    resumed.state.messages.filter((message) => message.role === "system")
      .length,
    2
  );
});
