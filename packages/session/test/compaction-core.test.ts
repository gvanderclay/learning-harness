import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { projectHistory } from "@learning-harness/phases";
import type { TranscriptEntry, TurnId } from "@learning-harness/record";
import { Type } from "typebox";
import {
  compactionCutIndex,
  effectiveThresholdTokens,
  estimateMessageTokens,
  KEEP_RECENT_TOKENS,
  serializeForSummary,
} from "../src/compaction-core.ts";

let serial = 0;
function nextId(prefix: string): string {
  serial += 1;
  return `${prefix}${serial}`;
}
const turn = "turn:fixture" as TurnId;
const user = (chars: number): TranscriptEntry => ({
  id: nextId("u"),
  kind: "user",
  message: { content: "u".repeat(chars), role: "user", timestamp: 1 },
  origin: "learner",
});
const assistant = (chars: number): TranscriptEntry => ({
  id: nextId("a"),
  kind: "assistant",
  message: fauxAssistantMessage("a".repeat(chars)),
  questions: [],
  turn,
});
const call = (chars: number): TranscriptEntry => ({
  id: nextId("a"),
  kind: "assistant",
  message: fauxAssistantMessage([
    { text: "a".repeat(chars), type: "text" },
    fauxToolCall("quiz", {}, { id: "c" }),
  ]),
  questions: [],
  turn,
});
const result = (chars: number): TranscriptEntry => ({
  id: nextId("r"),
  kind: "tool",
  message: {
    content: [{ text: "r".repeat(chars), type: "text" }],
    isError: false,
    role: "toolResult",
    timestamp: 1,
    toolCallId: "c",
    toolName: "quiz",
  },
  source: { assistantId: "fixture", ordinal: 0 },
  turn,
});
const image = (): TranscriptEntry => ({
  id: nextId("i"),
  kind: "user",
  message: {
    content: [{ data: "fixture", mimeType: "image/png", type: "image" }],
    role: "user",
    timestamp: 1,
  },
  origin: "learner",
});

/** LearnHarness a636647 tests/compaction-native-parity.test.ts golden Pi 1.4.0 outputs. */
test("ported cutoff and token estimates match LearnHarness's published-native golden fixtures", () => {
  const cases: [string, TranscriptEntry[], number, number, number[]][] = [
    ["exact threshold", [user(40), user(40), user(40)], 20, 1, [10, 10, 10]],
    ["under budget", [user(4), assistant(4)], 20, 0, [1, 1]],
    [
      "split turn",
      [user(400), assistant(40), assistant(40)],
      15,
      1,
      [100, 10, 10],
    ],
    [
      "completed result boundary",
      [user(400), call(4), result(400), user(40)],
      30,
      3,
      [100, 3, 100, 10],
    ],
    [
      "oversized trailing result",
      [user(400), user(40), call(4), result(400)],
      30,
      2,
      [100, 10, 3, 100],
    ],
    [
      "multiple trailing results",
      [user(400), call(4), result(200), result(200)],
      30,
      1,
      [100, 3, 50, 50],
    ],
    [
      "image allowance",
      [user(400), image(), user(40)],
      1000,
      1,
      [100, 1200, 10],
    ],
    [
      "empty trailing text",
      [user(400), assistant(0), user(0)],
      30,
      0,
      [100, 0, 0],
    ],
    ["pending call", [user(400), user(400), call(4)], 10, 1, [100, 100, 3]],
  ];
  for (const [name, entries, budget, expected, tokens] of cases) {
    assert.equal(compactionCutIndex(entries, budget), expected, name);
    assert.deepEqual(
      projectHistory({ entries }).map(estimateMessageTokens),
      tokens,
      name
    );
  }
  assert.equal(KEEP_RECENT_TOKENS, 20_000);
  assert.equal(effectiveThresholdTokens(200_000), 150_000);
  assert.equal(effectiveThresholdTokens(128_000), 128_000 - 16_384);
});

test("estimator counts leading prompt and tools, not ciphertext or record metadata; summary input skips thinking and bounds tool output", () => {
  const signed = fauxAssistantMessage([
    {
      thinking: "",
      thinkingSignature: "opaque".repeat(100_000),
      type: "thinking",
    },
  ]);
  assert.equal(estimateMessageTokens(signed), 0);
  const system: Message = {
    content: [{ text: "abcdefgh", type: "text" }],
    role: "system",
    sections: { text: "abcd" },
    timestamp: 1,
    toolsAdded: [
      { description: "Fixture", name: "fixture", parameters: Type.Object({}) },
    ],
  };
  assert.equal(
    estimateMessageTokens(system),
    Math.ceil((12 + JSON.stringify(system.toolsAdded).length) / 4)
  );
  const entry = assistant(0);
  assert.ok(entry.kind === "assistant");
  const serialized = serializeForSummary([
    { ...entry, message: signed },
    result(10_000),
  ]);
  assert.ok(!serialized.includes("opaque"));
  assert.ok(serialized.includes("…[truncated]"));
  assert.ok(serialized.length < 2200);
  const learner = user(4);
  assert.ok(learner.kind === "user");
  assert.equal(serializeForSummary([learner]), "[LEARNER] uuuu");
  assert.equal(
    serializeForSummary([{ ...learner, origin: "nudge" }]),
    "[SYSTEM NOTE] uuuu"
  );
  const handoff = {
    conclusionId: "conclusion",
    content: "Saved handoff.",
    id: "handoff",
    kind: "probe-handoff" as const,
    timestamp: 1,
  };
  assert.equal(serializeForSummary([handoff]), "[SYSTEM NOTE] Saved handoff.");
});
