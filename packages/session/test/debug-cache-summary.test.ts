import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { payloadSections } from "@learning-harness/models";
import type {
  Compaction,
  TranscriptEntry,
  TurnId,
} from "@learning-harness/record";
import {
  type CacheSummaryInput,
  cacheSummary,
} from "../src/debug-cache-summary.ts";

const turn = "turn" as TurnId;
const usage = (
  input: number,
  cacheRead: number,
  cacheWrite: number,
  output: number
) => ({
  ...fauxAssistantMessage("").usage,
  cacheRead,
  cacheWrite,
  input,
  output,
});
function reply(
  id: string,
  counters: ReturnType<typeof usage>
): TranscriptEntry {
  return {
    id,
    kind: "assistant",
    message: { ...fauxAssistantMessage("reply"), usage: counters },
    questions: [],
    turn,
  };
}
function summarize(input: Partial<CacheSummaryInput> = {}) {
  return cacheSummary({
    entries: [],
    events: [],
    prefixes: [],
    requests: [],
    ...input,
  });
}
function payload(system = "same", messages = ["one"]) {
  return {
    messages: [
      { content: system, role: "system" },
      ...messages.map((content) => ({ content, role: "user" })),
    ],
  };
}
function request(index: number, body: unknown, ctx = "prober") {
  return { ctx, payload: body, request: `r${index}`, t: index, turn };
}
function prefix(row: ReturnType<typeof request>) {
  const sections = payloadSections(row.payload);
  const sha = (value: string) =>
    createHash("sha256").update(value).digest("hex");
  const section = (value: string) => ({
    bytes: Buffer.byteLength(value),
    sha: sha(value),
  });
  return {
    ctx: row.ctx,
    messages: sections.messages.map((message) => [
      Buffer.byteLength(message),
      sha(message).slice(0, 16),
    ]),
    request: row.request,
    system: section(sections.system),
    t: row.t,
    tools: section(sections.tools),
    turn,
  };
}
const sequence = [
  request(0, payload()),
  request(1, payload("same", ["one", "two"])),
  request(2, payload("checker"), "probe-checker"),
  request(3, payload("same changed", ["one", "two"])),
  request(4, payload("same changed", ["other", "two"])),
];

test("foreground totals include every saved assistant reply and cache share uses all input categories", () => {
  const { section } = summarize({
    entries: [
      reply("a", usage(100, 50, 10, 5)),
      reply("b", usage(20, 80, 0, 7)),
      reply("c", usage(0, 0, 40, 3)),
    ],
  });
  assert.ok(
    section.includes(
      "Foreground usage: replies: 3; input: 120; cacheRead: 130; cacheWrite: 50; output: 15; cache share: 43.3%; replies where cacheRead < input: 1."
    )
  );
  assert.ok(
    section.includes("No request captures; prefix comparison unavailable.")
  );
  assert.ok(
    summarize({ entries: [reply("zero", usage(0, 0, 0, 0))] }).section.includes(
      "cache share: n/a"
    )
  );
});

test("payload prefix pairs stay in file order within context and report per-request numbers", () => {
  // Clock order must not replace capture file order.
  const requests = sequence.map((row) => ({ ...row, t: 100 - row.t }));
  const { section, requestPrefixes } = summarize({ requests });
  assert.ok(
    section.includes(
      "prober: pairs compared: 3; identical: 0; appended: 1; system: 1; tools: 0; message: 1; shortened: 0; system median commonBytes: 4."
    )
  );
  assert.ok(section.includes("probe-checker: pairs compared: 0;"));
  assert.equal(requestPrefixes.get("r0"), "first prober request");
  assert.equal(
    requestPrefixes.get("r1"),
    "Prefix vs previous prober request: appended; kept: 1; added: 1."
  );
  assert.equal(
    requestPrefixes.get("r3"),
    "Prefix vs previous prober request: system; commonBytes: 4."
  );
  assert.equal(
    requestPrefixes.get("r4"),
    "Prefix vs previous prober request: message; index: 0; kept: 0."
  );
});

test("sidecar-only pairs use the real writer's hashes and byte pairs, without guessing common bytes", () => {
  const { section, requestPrefixes } = summarize({
    prefixes: sequence.map(prefix),
  });
  assert.ok(
    section.includes(
      "prober: pairs compared: 3; identical: 0; appended: 1; system: 1; tools: 0; message: 1; shortened: 0; system median commonBytes: ?."
    )
  );
  assert.equal(
    requestPrefixes.get("r3"),
    "Prefix vs previous prober request: system; commonBytes: ?."
  );
  assert.equal(
    requestPrefixes.get("r4"),
    "Prefix vs previous prober request: message; index: 0; kept: 0."
  );
});

test("capped payload capture falls back to sidecar for later consecutive pairs", () => {
  const { section, requestPrefixes } = summarize({
    prefixes: sequence.map(prefix),
    requests: sequence.slice(0, 2),
  });
  assert.ok(
    section.includes(
      "prober: pairs compared: 3; identical: 0; appended: 1; system: 1; tools: 0; message: 1; shortened: 0;"
    )
  );
  assert.equal(
    requestPrefixes.get("r1"),
    "Prefix vs previous prober request: appended; kept: 1; added: 1."
  );
  assert.equal(
    requestPrefixes.get("r3"),
    "Prefix vs previous prober request: system; commonBytes: ?."
  );
});

function compaction(id: string, timestamp: number, failed = false): Compaction {
  return {
    afterEntryId: "a",
    calls: [usage(30, 60, 2, 4), usage(10, 20, 1, 2)],
    id,
    model: { api: "faux", id: "faux", provider: "faux", thinking: "off" },
    result: failed
      ? { kind: "failed", reason: "failed" }
      : { firstKeptEntryId: "b", kind: "complete", summary: "summary" },
    timestamp,
    tokensBefore: 500,
    turn,
  };
}
test("compaction totals are separate and duration uses earliest start after previous checkpoint in the same turn", () => {
  const compactions = [compaction("c1", 100), compaction("c2", 250, true)];
  const start = (t: number, ctx = "compaction", currentTurn = turn) => ({
    ctx,
    note: "request start",
    request: `s${t}`,
    t,
    turn: currentTurn,
  });
  const { section } = summarize({
    compactions,
    events: [
      start(10),
      start(30),
      start(120, "teacher"),
      start(130, "compaction", "other" as TurnId),
      start(160),
      start(170),
      start(300),
    ],
  });
  assert.ok(
    section.includes(
      "Compaction c1 (complete): input: 40; cacheRead: 80; output: 6; duration: 90 ms."
    )
  );
  assert.ok(
    section.includes(
      "Compaction c2 (failed): input: 40; cacheRead: 80; output: 6; duration: 90 ms."
    )
  );
  assert.ok(
    summarize({ compactions }).section.includes(
      "duration unavailable (no capture)"
    )
  );
});

test("composition picks the largest foreground content, lists tool results by size and percentages total 100 within rounding", () => {
  const large = {
    messages: [
      { content: "s".repeat(10), role: "system" },
      { content: "u".repeat(20), role: "user" },
      { content: "a".repeat(10), role: "assistant" },
      { content: "r".repeat(30), name: "read", role: "tool" },
      { content: "p".repeat(15), name: "pdf", role: "tool" },
    ],
  };
  const { section } = summarize({
    requests: [
      request(0, payload()),
      request(1, large, "teacher"),
      request(2, payload("auxiliary".repeat(100)), "pdf-reader"),
    ],
  });
  assert.ok(
    section.includes(
      "Largest foreground request: r1 (teacher); 87 content bytes, not tokens."
    )
  );
  const composition = section.split("Largest foreground request:")[1] ?? "";
  const percentages = [
    ...composition.matchAll(/\((?<percent>\d+\.\d)%\)/gu),
  ].map((match) => Number(match.groups?.percent));
  assert.equal(percentages.length, 8);
  assert.ok(
    Math.abs(percentages.reduce((sum, value) => sum + value, 0) - 100) <= 0.4
  );
  assert.ok(
    composition.indexOf("toolResults.read: 30 bytes") <
      composition.indexOf("toolResults.pdf: 15 bytes")
  );
});

test("malformed rows are skipped and counted, truncation markers are not malformed", () => {
  const { section } = summarize({
    malformedRows: 2,
    prefixes: [{ ...prefix(request(0, payload())), messages: [[1]] }],
    requests: [
      null,
      [],
      {},
      request(0, payload()),
      { note: "capture truncated" },
    ],
  });
  assert.ok(section.includes("Malformed capture rows skipped: 6."));
  assert.ok(section.includes("prober: pairs compared: 0;"));
});

test("a tool result named like an Object.prototype member is counted, not treated as malformed", () => {
  const { section } = summarize({
    requests: [
      request(0, {
        messages: [{ content: "body", name: "constructor", role: "tool" }],
      }),
    ],
  });
  assert.ok(section.includes("Malformed capture rows skipped: 0."));
  assert.ok(section.includes("toolResults.constructor: 4 bytes"));
});

test("request starts with neither payload nor sidecar are counted and break comparison continuity", () => {
  const rows = [request(0, payload()), request(2, payload())];
  const events = [0, 1, 2].map((index) => ({
    ctx: "prober",
    note: "request start",
    request: `r${index}`,
    t: index,
    turn,
  }));
  const { section, requestPrefixes } = summarize({ events, requests: rows });
  assert.ok(section.includes("Requests with neither payload nor sidecar: 1."));
  assert.ok(section.includes("prober: pairs compared: 0;"));
  assert.equal(
    requestPrefixes.get("r2"),
    "Prefix vs previous prober request: unavailable (payload or sidecar missing)."
  );
});

test("all prefix kinds, median of known system byte prefixes, and practice foreground composition are supported", () => {
  const rows = [
    request(0, payload("abc", ["a", "b"]), "practice"),
    request(1, payload("abc", ["a", "b"]), "practice"),
    request(2, payload("abc", ["a"]), "practice"),
    request(
      3,
      { ...payload("abc", ["a"]), tools: [{ name: "read" }] },
      "practice"
    ),
    request(4, payload("abcdef"), "prober"),
    request(5, payload("abcX"), "prober"),
    request(6, payload("abY"), "prober"),
  ];
  const { section } = summarize({ requests: rows });
  assert.ok(
    section.includes(
      "practice: pairs compared: 3; identical: 1; appended: 0; system: 0; tools: 1; message: 0; shortened: 1;"
    )
  );
  assert.ok(section.includes("system median commonBytes: 2.5."));
});
