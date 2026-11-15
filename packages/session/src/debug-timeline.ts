import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { debugCaptureDirectory } from "@learning-harness/models";
import {
  type Compaction,
  decodeFile,
  type TranscriptEntry,
} from "@learning-harness/record";
import { cacheSummary } from "./debug-cache-summary.ts";

// Diagnostic data is adapter-owned. Inspect shapes without assuming one provider.
type Row = Record<string, unknown>;
/** Producer labels for genuine foreground requests. Auxiliary provider calls (the PDF
 * reader and the no-tools checker) are captured on purpose but are not foreground turns. */
const FOREGROUND_CONTEXT: ReadonlySet<string> = new Set([
  "prober",
  "teacher",
  "practice",
]);
const ID = /^[a-zA-Z0-9_-]+$/u;
const NOTABLE =
  /reasoning|response\.(?:done|completed|incomplete|failed)|error/iu;
function object(value: unknown): Row {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : {};
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function json(value: unknown): string {
  return JSON.stringify(value ?? null);
}
function block(value: unknown): string {
  const text =
    typeof value === "string" ? value : JSON.stringify(value ?? null, null, 2);
  // Provider/user text may contain Markdown fences of its own.
  const fence = "`".repeat(
    Array.from(text.matchAll(/`+/gu)).reduce(
      (longest, match) => Math.max(longest, match[0].length + 1),
      3
    )
  );
  return `${fence}\n${text}\n${fence}`;
}
async function captureRows(
  path: string
): Promise<{ rows: Row[]; invalid: number; warning: string | undefined }> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (object(error).code === "ENOENT") {
      return { invalid: 0, rows: [], warning: `Captures missing: ${path}` };
    }
    return { invalid: 0, rows: [], warning: `Captures unreadable: ${path}` };
  }
  const rows: Row[] = [];
  let invalid = 0;
  for (const line of text.split("\n").filter(Boolean)) {
    try {
      rows.push(object(JSON.parse(line)));
    } catch {
      invalid += 1;
    }
  }
  return {
    invalid,
    rows,
    warning: invalid
      ? `${invalid} unreadable JSONL line(s): ${path}`
      : undefined,
  };
}
async function recordPath(
  target: string,
  labsDirectory: string
): Promise<string> {
  if (!ID.test(target)) {
    return target;
  }
  const candidates = [
    join(labsDirectory, ".learning-harness/sessions", `${target}.json`),
  ];
  for (const lab of await readdir(labsDirectory, { withFileTypes: true })) {
    if (lab.isDirectory() && !lab.name.startsWith(".")) {
      candidates.push(
        join(labsDirectory, lab.name, "sessions", `${target}.json`)
      );
    }
  }
  for (const path of candidates) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: return the first readable record without loading every session candidate.
      await readFile(path, "utf8");
      return path;
    } catch (error) {
      if (object(error).code !== "ENOENT") {
        throw error;
      }
    }
  }
  throw new Error(
    "Session record not found; pass its record path or --labs DIRECTORY."
  );
}
// Responses content parts concatenate without injecting whitespace or JSON quotes.
function contentText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return list(content)
    .map((part) => {
      const { text } = object(part);
      return typeof text === "string" ? text : "";
    })
    .join("");
}
function inputItems(payload: Row): Row[] {
  return list(payload.input ?? payload.messages).map(object);
}
function systemText(payload: Row): string {
  if (typeof payload.instructions === "string") {
    return payload.instructions;
  }
  if (typeof payload.system === "string") {
    return payload.system;
  }
  if (Array.isArray(payload.system)) {
    return contentText(payload.system);
  }
  const item = inputItems(payload).find(
    (candidate) =>
      ["system", "developer"].includes(String(candidate.role)) &&
      candidate.type !== "additional_tools"
  );
  return contentText(item?.content);
}
function toolNames(payload: Row): string[] {
  const named = (value: unknown) => {
    const tool = object(value);
    return String(tool.name ?? object(tool.function).name ?? tool.type ?? "?");
  };
  return [
    ...list(payload.tools).map(named),
    ...inputItems(payload)
      .filter((item) => item.type === "additional_tools")
      .flatMap((item) => list(item.tools).map(named)),
  ];
}
function conversationCount(payload: Row): number {
  return inputItems(payload).filter(
    (item) =>
      item.role !== "system" &&
      item.role !== "developer" &&
      item.type !== "additional_tools"
  ).length;
}
function laterDeveloperUpdates(payload: Row): number {
  const instructions = inputItems(payload).filter(
    (item) =>
      ["system", "developer"].includes(String(item.role)) &&
      item.type !== "additional_tools"
  );
  const separatePrompt =
    typeof payload.instructions === "string" ||
    typeof payload.system === "string" ||
    Array.isArray(payload.system);
  return Math.max(0, instructions.length - (separatePrompt ? 0 : 1));
}
function requestSummary(row: Row, fullSystem: boolean, prefix: string): string {
  const payload = object(row.payload);
  const system = systemText(payload);
  const tools = toolNames(payload);
  const updates = laterDeveloperUpdates(payload);
  const count = Array.isArray(payload.input ?? payload.messages)
    ? conversationCount(payload)
    : row.messageCount;
  return [
    `### Request ${String(row.request)} · ${String(row.ctx)} · ${String(row.t)}`,
    prefix,
    ...(row.toolCall === undefined
      ? []
      : [`Owning tool call: ${String(row.toolCall)}.`]),
    `Model: ${String(row.provider)}/${String(payload.model ?? row.model)}; phase/role: ${String(row.ctx)}; input items: ${String(count)}.`,
    `Reasoning: ${json(payload.reasoning ?? payload.thinking ?? payload.reasoning_effort ?? row.reasoning)}; include: ${json(payload.include)}.`,
    `System prompt: sha256 ${createHash("sha256").update(system).digest("hex")}; length: ${system.length} characters${system ? "." : " (absent or unrecognized provider shape)."}${updates ? ` +${updates} later developer updates.` : ""}`,
    `Tools: ${tools.join(", ") || "none"}.`,
    ...(payload.captureError
      ? [`Payload unavailable: ${String(payload.captureError)}`]
      : []),
    ...(fullSystem ? ["System prompt:", block(system)] : []),
  ].join("\n\n");
}
function clip(text: string, limit: number): string {
  const flat = text.replace(/\s+/gu, " ").trim();
  return flat.length > limit
    ? `${flat.slice(0, limit)}… (+${flat.length - limit} chars)`
    : flat;
}
function responseSummary(entry: Row): string {
  const message = object(entry.message);
  const content = list(message.content).map(object);
  const usage = object(message.usage);
  const text = content
    .filter((part) => part.type === "text")
    .map((part) => String(part.text ?? ""))
    .join("")
    .trim();
  return [
    `### Response ${String(entry.id)} · started ${String(message.timestamp)} · duration ${String(message.durationMs ?? "unknown")} ms`,
    `Model: ${String(message.provider)}/${String(message.model)}; thinking: ${String(message.thinkingLevel ?? "unknown")}; responseId: ${String(message.responseId ?? "none")}.`,
    `Usage: output: ${String(usage.output ?? "unknown")}; reasoning: ${String(usage.reasoning ?? "not reported")}; cacheRead: ${String(usage.cacheRead ?? "unknown")}; stopReason: ${String(message.stopReason)}; rawStopReason: ${String(message.rawStopReason ?? "none")}; input: ${String(usage.input ?? "unknown")}; cacheWrite: ${String(usage.cacheWrite ?? "unknown")}; total: ${String(usage.totalTokens ?? "unknown")}.`,
    ...content.map((part) => {
      if (part.type === "text") {
        return `Text:\n\n${block(clip(String(part.text ?? ""), 1200))}`;
      }
      if (part.type === "thinking") {
        return `Reasoning summary${part.redacted ? " (redacted)" : ""}:\n\n${block(clip(String(part.thinking ?? ""), 1200))}`;
      }
      if (part.type === "toolCall") {
        return `Tool call ${String(part.name)} (${String(part.id)}):\n\n${block(clip(json(part.arguments), 300))}`;
      }
      return `Content:\n\n${block(clip(json(part), 300))}`;
    }),
    ...(!content.some((part) => part.type === "toolCall") && text.length < 80
      ? [`⚠ SHORT TEXT-ONLY REPLY (${text.length} chars, no tool calls)`]
      : []),
    ...(message.errorMessage
      ? [`Provider error:\n\n${block(clip(String(message.errorMessage), 300))}`]
      : []),
  ].join("\n\n");
}
function inputSummary(entry: TranscriptEntry): string {
  if (entry.kind === "probe-handoff") {
    return `Handoff marker:\n\n${block(clip(entry.content, 300))}`;
  }
  if (entry.kind === "user") {
    return `${entry.origin === "learner" ? "Learner" : `Input (${entry.origin})`}:\n\n${block(clip(contentText(entry.message.content), 1200))}`;
  }
  if (entry.kind === "tool") {
    const details = object(entry.message.details);
    const label =
      details.kind === "learner-answer" ? "Answer to" : "Tool result from";
    const reader = object(details.pdf);
    const accounting =
      entry.message.toolName === "pdf" && Array.isArray(reader.calls)
        ? `\n\nPDF reader usage (completed done replies only; separate from foreground): ${json(reader.model)}\n\n${block(reader.calls)}`
        : "";
    return `${label} ${entry.message.toolName}${entry.message.isError ? " (error)" : ""}:\n\n${block(clip(contentText(entry.message.content), 300))}${accounting}`;
  }
  return "";
}

interface TimelineItem {
  readonly order: number;
  readonly t: number;
  readonly text: string;
}
function responseItems(
  turn: string,
  entries: readonly TranscriptEntry[],
  requests: Row[]
): TimelineItem[] {
  const items: TimelineItem[] = [];
  let responseIndex = 0;
  let inputs: TranscriptEntry[] = [];
  for (const entry of entries) {
    if (entry.kind !== "assistant") {
      inputs.push(entry);
      continue;
    }
    const before = inputs;
    inputs = [];
    if (entry.turn !== turn) {
      continue;
    }
    // Pi's timestamp is request START. Keep each response after its request;
    // associate inputs by transcript order, including answers on the prior turn.
    const request = requests[responseIndex];
    const started = Number(request?.t ?? entry.message.timestamp);
    const finished = entry.message.timestamp + (entry.message.durationMs ?? 0);
    responseIndex += 1;
    items.push({
      order: 2,
      t: Math.max(started, finished),
      text: [
        ...before.map(inputSummary),
        `Foreground request association: ${String(request?.request ?? "unavailable (capture incomplete or inconsistent)")}`,
        responseSummary(entry as unknown as Row),
      ].join("\n\n"),
    });
  }
  return items;
}

/** Some provider completion events echo instructions. Keep the full-system
 * switch meaningful there too; the original raw capture is never changed. */
function eventBlock(row: Row, fullSystem: boolean): string {
  if (fullSystem || row.event === undefined) {
    return block(row);
  }
  const event = object(row.event);
  const response = { ...object(event.response) };
  for (const field of ["instructions", "system"]) {
    if (!(field in response)) {
      continue;
    }
    const text =
      typeof response[field] === "string"
        ? response[field]
        : json(response[field]);
    response[field] =
      `[system prompt omitted; sha256 ${createHash("sha256").update(text).digest("hex")}; length ${text.length}; use --full-system]`;
  }
  return block({
    ...row,
    event: { ...event, ...(event.response ? { response } : {}) },
  });
}

/** A complete positional sequence is best-effort evidence, not a durable response ID.
 * Individual capture writes may fail anywhere, not just at the cap. Require unique
 * identities and agreement with every surviving row of the other independent stream. */
function foregroundAssociations(
  payloads: Row[],
  starts: Row[],
  responseCount: number
): Row[] {
  const identities = (rows: Row[]) => {
    const ids = rows.map((row) => row.request);
    return (
      ids.every((id) => typeof id === "string" && id.length > 0) &&
      new Set(ids).size === ids.length
    );
  };
  if (!(identities(payloads) && identities(starts))) {
    return [];
  }
  const orderedSubset = (partial: Row[], complete: Row[]) => {
    let previous = -1;
    return partial.every((row) => {
      const index = complete.findIndex((item) => item.request === row.request);
      if (index <= previous) {
        return false;
      }
      const candidate = complete[index];
      if (
        !candidate ||
        (row.ctx !== undefined &&
          candidate.ctx !== undefined &&
          row.ctx !== candidate.ctx)
      ) {
        return false;
      }
      previous = index;
      return true;
    });
  };
  if (starts.length === responseCount && orderedSubset(payloads, starts)) {
    return starts;
  }
  if (payloads.length === responseCount && orderedSubset(starts, payloads)) {
    return payloads;
  }
  return [];
}

function compactionSummary(item: Compaction): string {
  return [
    `### Compaction ${item.id} · ${item.timestamp}`,
    `Model: ${item.model.provider}/${item.model.id}; thinking: ${item.model.thinking}; estimated tokens before: ${item.tokensBefore}; observed through: ${item.afterEntryId}.`,
    "Compaction usage (completed done replies only; separate from foreground):",
    block(item.calls),
    item.result.kind === "complete"
      ? `Retained from: ${item.result.firstKeptEntryId}.\n\n${block(item.result.summary)}`
      : `Failed: ${item.result.reason}. Prior checkpoint and full history kept.`,
  ].join("\n\n");
}

function turnSection(
  turn: string,
  entries: readonly TranscriptEntry[],
  requests: Row[],
  events: Row[],
  fullSystem: boolean,
  compactions: readonly Compaction[],
  requestPrefixes: ReadonlyMap<string, string>
): string[] {
  const output = [`## Turn ${turn}`];
  const turnRequests = requests.filter((row) => row.turn === turn);
  if (turnRequests.length === 0) {
    output.push(
      "Request payload unavailable: capture disabled, missing, capped, or adapter did not invoke onPayload."
    );
  }
  const items: { t: number; order: number; text: string }[] = compactions
    .filter((item) => item.turn === turn)
    .map((item) => ({
      order: 1,
      t: item.timestamp,
      text: compactionSummary(item),
    }));
  for (const row of turnRequests) {
    items.push({
      order: 0,
      t: Number(row.t),
      text: requestSummary(
        row,
        fullSystem,
        requestPrefixes.get(String(row.request)) ??
          `Prefix vs previous ${String(row.ctx)} request: unavailable (malformed capture row).`
      ),
    });
  }
  const foreground = turnRequests.filter((row) =>
    FOREGROUND_CONTEXT.has(String(row.ctx))
  );
  const starts = events.filter(
    (row) =>
      row.turn === turn &&
      FOREGROUND_CONTEXT.has(String(row.ctx)) &&
      row.note === "request start"
  );
  const responseCount = entries.filter(
    (entry) => entry.kind === "assistant" && entry.turn === turn
  ).length;
  const associations = foregroundAssociations(
    foreground,
    starts,
    responseCount
  );
  items.push(...responseItems(turn, entries, associations));
  const deltas = new Map<string, { t: number; counts: Map<string, number> }>();
  for (const row of events.filter((event) => event.turn === turn)) {
    const raw = object(row.event);
    const type = String(raw.type);
    if (type.endsWith(".delta")) {
      const request = String(row.request ?? "—");
      let summary = deltas.get(request);
      if (!summary) {
        summary = { counts: new Map(), t: Number(row.t) };
        deltas.set(request, summary);
      }
      summary.counts.set(type, (summary.counts.get(type) ?? 0) + 1);
      continue;
    }
    if (
      row.note ||
      NOTABLE.test(String(raw.type)) ||
      object(raw.item).type === "reasoning"
    ) {
      items.push({
        order: 1,
        t: Number(row.t),
        text: `Raw event / marker · ${String(row.t)} · request ${String(row.request ?? "—")}:\n\n${eventBlock(row, fullSystem)}`,
      });
    }
  }
  for (const [request, summary] of deltas) {
    items.push({
      order: 1,
      t: summary.t,
      text: `Deltas · request ${request}: ${Array.from(summary.counts, ([type, count]) => `${count} ${type}`).join(", ")}.`,
    });
  }
  items.sort((left, right) => left.t - right.t || left.order - right.order);
  output.push(...items.map((item) => item.text));
  return output;
}

function reasoningTotals(entries: readonly TranscriptEntry[]): string {
  const assistants = entries.filter((entry) => entry.kind === "assistant");
  const counts = assistants.flatMap((entry) =>
    typeof entry.message.usage.reasoning === "number"
      ? [entry.message.usage.reasoning]
      : []
  );
  return `Reasoning tokens total: ${counts.reduce((total, count) => total + count, 0)}; zero-reasoning requests: ${counts.filter((count) => count === 0).length} / ${assistants.length}; reasoning not reported: ${assistants.length - counts.length}.`;
}

/** Read-only: validates the existing record, never opens its writer or repairs it. */
export async function debugSession(input: {
  readonly target: string;
  readonly labsDirectory: string;
  readonly capturesDirectory?: string;
  readonly fullSystem?: boolean;
}): Promise<string> {
  const path = await recordPath(input.target, input.labsDirectory);
  const record = decodeFile(JSON.parse(await readFile(path, "utf8")));
  const directory = join(
    input.capturesDirectory ?? debugCaptureDirectory(),
    record.id
  );
  const [requests, events, prefixes] = await Promise.all([
    captureRows(join(directory, "requests.jsonl")),
    captureRows(join(directory, "events.jsonl")),
    captureRows(join(directory, "prefix.jsonl")),
  ]);
  const summary = cacheSummary({
    compactions: record.compactions ?? [],
    entries: record.entries,
    events: events.rows,
    malformedRows: requests.invalid + events.invalid + prefixes.invalid,
    prefixes: prefixes.rows,
    requests: requests.rows,
  });
  const output = [
    `# Debug session ${record.id}`,
    `Record: ${path}`,
    `Captures: ${directory}`,
    "Private diagnostic timeline; review before sharing.",
    "Request associations are best-effort capture correlation, not durable response identities.",
    reasoningTotals(record.entries),
  ];
  for (const capture of [requests, events]) {
    if (capture.warning) {
      output.push(capture.warning);
    }
  }
  output.push(summary.section);
  const turns = new Set<string>();
  for (const entry of record.entries) {
    if ("turn" in entry) {
      turns.add(entry.turn);
    }
  }
  for (const item of record.compactions ?? []) {
    turns.add(item.turn);
  }
  for (const row of [...requests.rows, ...events.rows]) {
    if (typeof row.turn === "string") {
      turns.add(row.turn);
    }
  }
  for (const turn of turns) {
    output.push(
      ...turnSection(
        turn,
        record.entries,
        requests.rows,
        events.rows,
        input.fullSystem ?? false,
        record.compactions ?? [],
        summary.requestPrefixes
      )
    );
  }
  const lastResponse = record.entries.findLastIndex(
    (entry) => entry.kind === "assistant"
  );
  const trailing = record.entries.slice(lastResponse + 1);
  if (trailing.length) {
    output.push(
      "## Inputs after the last response",
      ...trailing.map(inputSummary)
    );
  }
  const uncorrelated = events.rows.filter(
    (row) => typeof row.turn !== "string"
  );
  if (uncorrelated.length) {
    output.push("## Uncorrelated capture notes", ...uncorrelated.map(block));
  }
  return output.join("\n\n");
}
