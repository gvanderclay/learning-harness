import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { debugCaptureDirectory } from "@learning-harness/models";
import { decodeFile, type TranscriptEntry } from "@learning-harness/record";

// Diagnostic data is adapter-owned. Inspect shapes without assuming one provider.
type Row = Record<string, unknown>;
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
): Promise<{ rows: Row[]; warning: string | undefined }> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (object(error).code === "ENOENT") {
      return { rows: [], warning: `Captures missing: ${path}` };
    }
    return { rows: [], warning: `Captures unreadable: ${path}` };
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
function systemText(payload: Row): string {
  if (typeof payload.instructions === "string") {
    return payload.instructions;
  }
  if (typeof payload.system === "string") {
    return payload.system;
  }
  if (Array.isArray(payload.system)) {
    return payload.system.map((item) => object(item).text ?? "").join("\n");
  }
  return list(payload.messages)
    .filter((item) =>
      ["system", "developer"].includes(String(object(item).role))
    )
    .map((item) => {
      const { content } = object(item);
      return typeof content === "string"
        ? content
        : list(content)
            .map((part) => object(part).text ?? "")
            .join("\n");
    })
    .join("\n");
}
function requestSummary(row: Row, fullSystem: boolean): string {
  const payload = object(row.payload);
  const system = systemText(payload);
  const tools = list(payload.tools).map(
    (tool) => object(tool).name ?? object(object(tool).function).name ?? "?"
  );
  let count = row.messageCount;
  if (Array.isArray(payload.messages)) {
    count = payload.messages.length;
  }
  if (Array.isArray(payload.input)) {
    count = payload.input.length;
  }
  return [
    `### Request ${String(row.request)} · ${String(row.ctx)} · ${String(row.t)}`,
    `Model: ${String(row.provider)}/${String(payload.model ?? row.model)}; phase/role: ${String(row.ctx)}; message count: ${String(count)}.`,
    `Reasoning: ${json(payload.reasoning ?? payload.thinking ?? payload.reasoning_effort ?? row.reasoning)}; include: ${json(payload.include)}.`,
    `System prompt: sha256 ${createHash("sha256").update(system).digest("hex")}; length: ${system.length} characters${system ? "." : " (absent or unrecognized provider shape)."}`,
    `Tools: ${tools.join(", ") || "none"}.`,
    ...(payload.captureError
      ? [`Payload unavailable: ${String(payload.captureError)}`]
      : []),
    ...(fullSystem ? ["System prompt:", block(system)] : []),
  ].join("\n\n");
}
function responseSummary(entry: Row): string {
  const message = object(entry.message);
  return [
    `### Response ${String(entry.id)} · started ${String(message.timestamp)} · duration ${String(message.durationMs ?? "unknown")} ms`,
    `Model: ${String(message.provider)}/${String(message.model)}.`,
    ...list(message.content).map((content) => {
      const part = object(content);
      if (part.type === "text") {
        return `Text:\n\n${block(part.text)}`;
      }
      if (part.type === "thinking") {
        return `Reasoning summary:\n\n${block(part.thinking)}`;
      }
      if (part.type === "toolCall") {
        return `Tool call ${String(part.name)} (${String(part.id)}):\n\n${block(part.arguments)}`;
      }
      return `Content:\n\n${block(part)}`;
    }),
    `Usage (including reasoning/cacheRead when returned): ${json(message.usage)}`,
    `stopReason: ${String(message.stopReason)}; rawStopReason: ${json(message.rawStopReason)}`,
    ...(message.errorMessage
      ? [`Provider error:\n\n${block(message.errorMessage)}`]
      : []),
  ].join("\n\n");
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
  for (const entry of entries) {
    if (!("turn" in entry) || entry.turn !== turn) {
      continue;
    }
    if (entry.kind === "assistant") {
      // Pi's timestamp is request START. Prefer the measured finish, and never
      // sort a response before its corresponding captured outgoing request.
      const started = Number(
        requests[responseIndex]?.t ?? entry.message.timestamp
      );
      const finished =
        entry.message.timestamp + (entry.message.durationMs ?? 0);
      responseIndex += 1;
      items.push({
        order: 2,
        t: Math.max(started, finished),
        text: responseSummary(entry as unknown as Row),
      });
    }
    if (entry.kind === "tool") {
      items.push({
        order: 3,
        t: entry.message.timestamp,
        text: `Tool result ${entry.message.toolName}:\n\n${block(entry.message)}`,
      });
    }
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

function turnSection(
  turn: string,
  entries: readonly TranscriptEntry[],
  requests: Row[],
  events: Row[],
  fullSystem: boolean
): string[] {
  const output = [`## Turn ${turn}`];
  const turnRequests = requests.filter((row) => row.turn === turn);
  if (turnRequests.length === 0) {
    output.push(
      "Request payload unavailable: capture disabled, missing, capped, or adapter did not invoke onPayload."
    );
  }
  const items: { t: number; order: number; text: string }[] = [];
  for (const row of turnRequests) {
    items.push({
      order: 0,
      t: Number(row.t),
      text: requestSummary(row, fullSystem),
    });
  }
  items.push(...responseItems(turn, entries, turnRequests));
  for (const row of events.filter((event) => event.turn === turn)) {
    const raw = object(row.event);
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
  items.sort((left, right) => left.t - right.t || left.order - right.order);
  output.push(...items.map((item) => item.text));
  return output;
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
  const [requests, events] = await Promise.all([
    captureRows(join(directory, "requests.jsonl")),
    captureRows(join(directory, "events.jsonl")),
  ]);
  const output = [
    `# Debug session ${record.id}`,
    `Record: ${path}`,
    `Captures: ${directory}`,
    "Private diagnostic timeline; review before sharing.",
  ];
  for (const capture of [requests, events]) {
    if (capture.warning) {
      output.push(capture.warning);
    }
  }
  const turns = new Set<string>();
  for (const entry of record.entries) {
    if ("turn" in entry) {
      turns.add(entry.turn);
    }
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
        input.fullSystem ?? false
      )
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
