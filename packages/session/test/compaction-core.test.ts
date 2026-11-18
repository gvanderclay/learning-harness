import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { Message } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { projectHistory } from "@learning-harness/phases";
import {
  openStore,
  type TranscriptEntry,
  type TurnId,
} from "@learning-harness/record";
import { memoryFolders, sourceTools } from "@learning-harness/sources";
import { Type } from "typebox";
import { ensureCompacted } from "../src/compaction.ts";
import {
  COMPACTION_RESERVE_TOKENS,
  compactionCutIndex,
  effectiveThresholdTokens,
  estimateMessageTokens,
  KEEP_RECENT_TOKENS,
  projectedContextTokens,
  serializeForSummary,
} from "../src/compaction-core.ts";
import {
  agentMessages,
  preparePersistedRequest,
  projectEntries,
} from "../src/request.ts";
import { sourceFolder } from "./helpers/probe.ts";
import { labsDirectory } from "./support.ts";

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

test("stamped tail/cut estimates measure delivered 2,000-line reads and trigger between raw and delivered budgets", async (t) => {
  const labs = await labsDirectory(t);
  const store = await openStore(labs, join(labs, "../learning"));
  t.after(() => store.close());
  const record = await store.createLearning({
    contextLayout: "event-anchored",
    createId: "budget",
    mechanics: "choice",
  });
  const directory = await sourceFolder(t, {
    "guide.md": Array.from({ length: 2000 }, () => "x").join("\n"),
  });
  const folders = memoryFolders();
  await folders.write({ folders: [directory] });
  const read = sourceTools({
    folders,
    protection: { home: directory, protectedRoots: [] },
  }).find((tool) => tool.name === "read");
  assert.ok(read);
  const response = await read.execute("c", {
    path: join(directory, "guide.md"),
  });
  const anchor = assistant(90_000);
  assert.ok(anchor.kind === "assistant");
  const anchorTokens = 1000;
  const rawResult = result(0);
  assert.ok(rawResult.kind === "tool");
  const entries: TranscriptEntry[] = [
    user(90_000),
    {
      ...anchor,
      message: {
        ...anchor.message,
        usage: { ...anchor.message.usage, totalTokens: anchorTokens },
      },
    },
    user(4),
    call(4),
    {
      ...rawResult,
      message: { ...rawResult.message, ...response, toolName: "read" },
    } as TranscriptEntry,
  ];
  const view = { ...record.view(), entries };
  const phasePlan = {
    finishTurn: () => undefined,
    kind: "probe" as const,
    systemPrompt: "",
    tools: [],
  };
  const projector = (tail: readonly TranscriptEntry[]) =>
    projectEntries(view, tail, "probe");
  const delivered = agentMessages(phasePlan, view);
  const rawTail = projectHistory({ entries: entries.slice(2) });
  const deliveredTail = delivered.slice(2);
  const sum = (messages: readonly Message[]) =>
    messages.reduce(
      (total, message) => total + estimateMessageTokens(message),
      0
    );
  const raw = anchorTokens + sum(rawTail);
  const expected = anchorTokens + sum(deliveredTail);
  assert.ok(
    expected > raw + 2200,
    "counts numbered prefixes, labels and APP STATE"
  );
  assert.equal(projectedContextTokens(view, delivered, projector), expected);
  const requestTail = {
    content: "Private request-only data (synthetic).",
    role: "user",
    timestamp: 0,
  } as const;
  const requestTailTokens = estimateMessageTokens(requestTail);
  assert.equal(
    projectedContextTokens(
      view,
      [...delivered, requestTail],
      projector,
      requestTailTokens
    ),
    expected + requestTailTokens,
    "a provider usage anchor must count the new ephemeral tail without adding an entry"
  );
  const budget = Math.floor((raw + expected) / 2);
  const cuts = (
    projection: (tail: readonly TranscriptEntry[]) => Message[]
  ) => {
    const messages = projection(entries);
    let size = 0;
    let at = 0;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      size += estimateMessageTokens(messages[index] as Message);
      if (size >= budget) {
        at = index;
        break;
      }
    }
    const points = entries.flatMap((entry, index) =>
      entry.kind === "tool" ? [] : [index]
    );
    return points.find((index) => index >= at) ?? points.at(-1);
  };
  assert.equal(compactionCutIndex(entries, budget, projector), cuts(projector));
  assert.notEqual(
    compactionCutIndex(entries, budget, projector),
    compactionCutIndex(entries, budget)
  );
  const legacy = { ...view, contextLayout: "legacy" as const };
  assert.equal(
    projectedContextTokens(legacy, agentMessages(phasePlan, legacy)),
    raw
  );
  const scripted = faux([fauxAssistantMessage("Earlier history summarized.")]);
  const commits: unknown[] = [];
  const prepared = preparePersistedRequest({
    committed: view,
    current: { context: { messages: [] } } as never,
    plan: () => phasePlan,
    savedIds: new WeakMap(),
  });
  await ensureCompacted({
    commit: (change) => {
      commits.push(change);
      return Promise.resolve();
    },
    messages: delivered,
    project: prepared.project,
    runtime: {
      ...scripted.runtime,
      model: {
        ...scripted.runtime.model,
        contextWindow: budget + COMPACTION_RESERVE_TOKENS,
      },
    },
    signal: new AbortController().signal,
    turn,
    view,
  });
  assert.equal(
    commits.length,
    1,
    "threshold between raw and delivered estimates must compact"
  );
  assert.equal(
    (commits[0] as { compaction: { tokensBefore: number } }).compaction
      .tokensBefore,
    expected,
    "production compaction wiring measures the actual delivered tail"
  );
  assert.equal(scripted.remainingResponses(), 0);
  assert.ok(
    !serializeForSummary(entries).includes("1|x"),
    "summaries deliberately use raw source text"
  );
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
