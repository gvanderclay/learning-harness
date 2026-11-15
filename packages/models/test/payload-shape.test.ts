import assert from "node:assert/strict";
import { test } from "node:test";
import {
  firstDifference,
  payloadComposition,
  payloadSections,
} from "../src/payload-shape.ts";

/** Native Mistral Chat Completions body (pi-ai 1.5.2 mistral-conversations.js toChatMessages). */
const mistral = {
  messages: [
    { content: "You are the prober.", role: "system" },
    { content: "Explain caches", role: "user" },
    {
      content: [
        {
          thinking: [{ text: "Consider the cache.", type: "text" }],
          type: "thinking",
        },
        { text: "A cache stores results.", type: "text" },
      ],
      prefix: false,
      role: "assistant",
      toolCalls: [
        {
          function: { arguments: '{"path":"notes.md"}', name: "read" },
          id: "call_1",
          index: 0,
          type: "function",
        },
      ],
    },
    {
      content: [{ text: "line one\nline two", type: "text" }],
      name: "read",
      role: "tool",
      toolCallId: "call_1",
    },
  ],
  model: "mistral-large",
  stream: true,
  tools: [
    {
      function: {
        description: "Read a file.",
        name: "read",
        parameters: { type: "object" },
      },
      type: "function",
    },
  ],
};

const additionalTools = {
  role: "developer",
  tools: [
    {
      description: "Read a file.",
      name: "read",
      parameters: { type: "object" },
      strict: false,
      type: "function",
    },
  ],
  type: "additional_tools",
};

/** Responses body (pi-ai 1.5.2 openai-responses-shared.js convertResponsesMessages). */
const responses = {
  input: [
    { content: "You are the prober.", role: "developer" },
    additionalTools,
    { content: [{ text: "Explain caches", type: "input_text" }], role: "user" },
    {
      encrypted_content: "opaque",
      id: "rs_1",
      summary: [{ text: "Consider the cache.", type: "summary_text" }],
      type: "reasoning",
    },
    {
      content: [
        {
          annotations: [],
          text: "A cache stores results.",
          type: "output_text",
        },
      ],
      id: "msg_1",
      role: "assistant",
      status: "completed",
      type: "message",
    },
    {
      arguments: '{"path":"notes.md"}',
      call_id: "call_1",
      id: "fc_1",
      name: "read",
      type: "function_call",
    },
    {
      call_id: "call_1",
      output: [{ text: "line one\nline two", type: "input_text" }],
      type: "function_call_output",
    },
  ],
  model: "gpt-6-luna",
  stream: true,
  tools: [
    {
      description: "Search files.",
      name: "grep",
      parameters: { type: "object" },
      strict: false,
      type: "function",
    },
  ],
};

const responsesTools = JSON.stringify([
  ...responses.tools,
  ...additionalTools.tools,
]);

test("sections extract system text, tool declarations and messages for both shapes", () => {
  const native = payloadSections(mistral);
  assert.equal(native.system, "You are the prober.");
  assert.equal(native.tools, JSON.stringify(mistral.tools));
  assert.deepEqual(native.messages, [
    JSON.stringify(mistral.messages[1]),
    JSON.stringify(mistral.messages[2]),
    JSON.stringify(mistral.messages[3]),
  ]);

  const wire = payloadSections(responses);
  assert.equal(wire.system, "You are the prober.");
  assert.equal(wire.tools, responsesTools);
  assert.deepEqual(wire.messages, [
    JSON.stringify(responses.input[2]),
    JSON.stringify(responses.input[3]),
    JSON.stringify(responses.input[4]),
    JSON.stringify(responses.input[5]),
    JSON.stringify(responses.input[6]),
  ]);
  assert.ok(
    !wire.messages.some((message) => message.includes("additional_tools")),
    "additional_tools items are tool declarations, not messages"
  );

  // The Codex transport sends the same text in a separate field instead of an item.
  assert.equal(
    payloadSections({ input: [], instructions: "Be brief." }).system,
    "Be brief."
  );
});

test("identical payloads report identical", () => {
  assert.deepEqual(
    firstDifference(
      payloadSections(mistral),
      payloadSections(structuredClone(mistral))
    ),
    { kind: "identical" }
  );
});

test("one extra trailing message reports appended with both counts", () => {
  const previous = payloadSections(mistral);
  const next = payloadSections({
    ...mistral,
    messages: [
      ...mistral.messages,
      { content: "What is a cache?", role: "user" },
    ],
  });
  assert.deepEqual(firstDifference(previous, next), {
    added: 1,
    kept: 3,
    kind: "appended",
  });
});

test("a changed system text reports system with the common UTF-8 byte prefix", () => {
  const ascii = "You are the prober.";
  const changedAscii = `${ascii.slice(0, 8)}x${ascii.slice(9)}`;
  assert.deepEqual(
    firstDifference(
      payloadSections({
        ...mistral,
        messages: [{ content: ascii, role: "system" }],
      }),
      payloadSections({
        ...mistral,
        messages: [{ content: changedAscii, role: "system" }],
      })
    ),
    { commonBytes: Buffer.byteLength(ascii.slice(0, 8)), kind: "system" }
  );

  // "Café rules: be brief." puts a two-byte character at index 3.
  const unicode = "Café rules: be brief.";
  const changedUnicode = `${unicode.slice(0, 12)}x${unicode.slice(13)}`;
  assert.deepEqual(
    firstDifference(
      payloadSections({
        ...mistral,
        messages: [{ content: unicode, role: "system" }],
      }),
      payloadSections({
        ...mistral,
        messages: [{ content: changedUnicode, role: "system" }],
      })
    ),
    { commonBytes: Buffer.byteLength(unicode.slice(0, 12)), kind: "system" }
  );
});

test("a changed tool description reports tools with the common byte prefix", () => {
  const previous = payloadSections(mistral);
  const next = payloadSections({
    ...mistral,
    tools: [
      {
        function: {
          description: "Read a file from disk.",
          name: "read",
          parameters: { type: "object" },
        },
        type: "function",
      },
    ],
  });
  const difference = firstDifference(previous, next);
  assert.equal(difference.kind, "tools");
  assert.ok(
    difference.kind === "tools" &&
      difference.commonBytes > 0 &&
      difference.commonBytes < Buffer.byteLength(previous.tools)
  );
});

test("a changed message reports its index even when later messages are equal", () => {
  const previous = payloadSections(mistral);
  const next = payloadSections({
    ...mistral,
    messages: [
      mistral.messages[0],
      mistral.messages[1],
      { ...mistral.messages[2], prefix: true },
      mistral.messages[3],
    ],
  });
  assert.deepEqual(firstDifference(previous, next), {
    index: 1,
    kept: 1,
    kind: "message",
  });
});

test("fewer messages report shortened with the kept count", () => {
  const previous = payloadSections(mistral);
  const next = payloadSections({
    ...mistral,
    messages: mistral.messages.slice(0, 3),
  });
  assert.deepEqual(firstDifference(previous, next), {
    kept: 2,
    kind: "shortened",
  });
});

test("composition counts every field in UTF-8 bytes of decoded text", () => {
  const expected = {
    assistantText: Buffer.byteLength("A cache stores results."),
    system: Buffer.byteLength("You are the prober."),
    thinking: Buffer.byteLength("Consider the cache."),
    toolCallArguments: Buffer.byteLength('{"path":"notes.md"}'),
    toolResults: { read: Buffer.byteLength("line one\nline two") },
    userText: Buffer.byteLength("Explain caches"),
  };
  assert.deepEqual(payloadComposition(mistral), {
    ...expected,
    tools: Buffer.byteLength(JSON.stringify(mistral.tools)),
  });
  assert.deepEqual(payloadComposition(responses), {
    ...expected,
    tools: Buffer.byteLength(responsesTools),
  });

  // A result that carries only a call id uses the earlier call's name, or "unknown".
  const unnamed = payloadComposition({
    input: [
      {
        arguments: "{}",
        call_id: "call_1",
        name: "read",
        type: "function_call",
      },
      { call_id: "call_1", output: "ok", type: "function_call_output" },
      { call_id: "call_2", output: "lost", type: "function_call_output" },
    ],
  });
  assert.deepEqual(unnamed.toolResults, {
    read: Buffer.byteLength("ok"),
    unknown: Buffer.byteLength("lost"),
  });
});

test("garbage input does not throw", () => {
  for (const value of [null, "text", {}, 7, []]) {
    assert.deepEqual(payloadSections(value), {
      messages: [],
      system: "",
      tools: "[]",
    });
    // No declarations still compare as the empty list, so its two bytes count.
    assert.deepEqual(payloadComposition(value), {
      assistantText: 0,
      system: 0,
      thinking: 0,
      toolCallArguments: 0,
      toolResults: {},
      tools: Buffer.byteLength("[]"),
      userText: 0,
    });
  }
  assert.deepEqual(
    firstDifference(payloadSections(null), payloadSections({})),
    { kind: "identical" }
  );
});

test("a tool result named like an Object.prototype member is counted as bytes", () => {
  const composition = payloadComposition({
    messages: [
      { content: "ok", name: "constructor", role: "tool" },
      { content: "more", name: "constructor", role: "tool" },
    ],
  });
  assert.deepEqual(Object.entries(composition.toolResults), [
    ["constructor", Buffer.byteLength("okmore")],
  ]);
});
