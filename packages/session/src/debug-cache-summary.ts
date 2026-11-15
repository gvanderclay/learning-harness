import {
  firstDifference,
  type PrefixDifference,
  payloadComposition,
  payloadSections,
} from "@learning-harness/models";
import type { Compaction, TranscriptEntry } from "@learning-harness/record";

export interface CacheSummaryInput {
  readonly compactions?: readonly Compaction[];
  readonly entries: readonly TranscriptEntry[];
  readonly events: readonly unknown[];
  readonly malformedRows?: number;
  readonly prefixes: readonly unknown[];
  readonly requests: readonly unknown[];
}

type Row = Readonly<Record<string, unknown>>;
type Identity = Row & {
  readonly ctx: string;
  readonly request: string;
  readonly t: number;
  readonly turn: string;
};
interface Prefix {
  readonly messages: readonly (readonly [number, string])[];
  readonly system: { readonly bytes: number; readonly sha: string };
  readonly tools: { readonly bytes: number; readonly sha: string };
}
type Difference =
  | PrefixDifference
  | { readonly kind: "system" | "tools"; readonly commonBytes: "?" };
const FOREGROUND = new Set(["prober", "teacher", "practice"]);
const KINDS = [
  "identical",
  "appended",
  "system",
  "tools",
  "message",
  "shortened",
] as const;

function object(value: unknown): Row | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : undefined;
}
function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
function identity(row: Row): row is Identity {
  return (
    nonempty(row.ctx) &&
    nonempty(row.request) &&
    nonempty(row.turn) &&
    finite(row.t)
  );
}
function sizedHash(value: unknown): boolean {
  const row = object(value);
  return (
    row !== undefined &&
    finite(row.bytes) &&
    row.bytes >= 0 &&
    nonempty(row.sha)
  );
}
function prefix(value: Row): Prefix | undefined {
  if (
    !(
      sizedHash(value.system) &&
      sizedHash(value.tools) &&
      Array.isArray(value.messages)
    )
  ) {
    return;
  }
  if (
    !value.messages.every(
      (pair) =>
        Array.isArray(pair) &&
        pair.length === 2 &&
        finite(pair[0]) &&
        pair[0] >= 0 &&
        nonempty(pair[1])
    )
  ) {
    return;
  }
  return value as unknown as Prefix;
}
function validPayload(value: unknown): boolean {
  const payload = object(value);
  if (!payload) {
    return false;
  }
  const { toolResults, ...parts } = payloadComposition(payload);
  // Malformed adapter data must not turn accounting into NaN or a string sum.
  return [...Object.values(parts), ...Object.values(toolResults)].every(finite);
}
function validRow(row: Row, kind: "requests" | "prefixes" | "events"): boolean {
  if (kind === "events") {
    return (
      nonempty(row.ctx) &&
      nonempty(row.turn) &&
      finite(row.t) &&
      (typeof row.note === "string" || object(row.event) !== undefined) &&
      (row.note !== "request start" || identity(row))
    );
  }
  return (
    identity(row) &&
    (kind === "prefixes"
      ? prefix(row) !== undefined
      : validPayload(row.payload))
  );
}
function captures(input: CacheSummaryInput) {
  let malformed = input.malformedRows ?? 0;
  const read = (
    values: readonly unknown[],
    kind: "requests" | "prefixes" | "events"
  ): Row[] => {
    const rows: Row[] = [];
    for (const value of values) {
      const row = object(value);
      if (row?.note === "capture truncated") {
        continue;
      }
      if (row && validRow(row, kind)) {
        rows.push(row);
      } else {
        malformed += 1;
      }
    }
    return rows;
  };
  const requests = read(input.requests, "requests") as Identity[];
  const prefixes = read(input.prefixes, "prefixes") as Identity[];
  const events = read(input.events, "events");
  return { events, malformed, prefixes, requests };
}

interface Request {
  readonly identity: Identity;
  payload?: Row;
  prefix?: Prefix;
}

/** Use surviving shared identities as anchors, never clock order: clocks can move backwards. */
function mergeOrder(order: string[], sequence: readonly string[]): void {
  let position = 0;
  for (const [index, id] of sequence.entries()) {
    const existing = order.indexOf(id);
    if (existing >= 0) {
      position = existing + 1;
      continue;
    }
    const from = position;
    const next = sequence
      .slice(index + 1)
      .map((candidate) => order.indexOf(candidate))
      .find((candidate) => candidate >= from);
    const at = next ?? position;
    order.splice(at, 0, id);
    position = at + 1;
  }
}
function groupedRequests(
  rows: ReturnType<typeof captures>
): Map<string, Request[]> {
  const requests = new Map<string, Request>();
  const orders = new Map<string, string[]>();
  const starts = rows.events.filter(
    (row) => row.note === "request start"
  ) as Identity[];
  for (const stream of [starts, rows.requests, rows.prefixes]) {
    const sequences = new Map<string, string[]>();
    for (const row of stream) {
      if (!requests.has(row.request)) {
        requests.set(row.request, { identity: row });
      }
      const sequence = sequences.get(row.ctx) ?? [];
      sequence.push(row.request);
      sequences.set(row.ctx, sequence);
    }
    for (const [ctx, sequence] of sequences) {
      const order = orders.get(ctx) ?? [];
      mergeOrder(order, sequence);
      orders.set(ctx, order);
    }
  }
  for (const row of rows.requests) {
    const item = requests.get(row.request);
    const payload = object(row.payload);
    if (item && payload && !payload.captureError) {
      item.payload = payload;
    }
  }
  for (const row of rows.prefixes) {
    const item = requests.get(row.request);
    const summary = prefix(row);
    if (item && summary) {
      item.prefix = summary;
    }
  }
  return new Map(
    Array.from(orders, ([ctx, order]) => [
      ctx,
      order.flatMap((id) => {
        const item = requests.get(id);
        return item ? [item] : [];
      }),
    ])
  );
}
function sidecarDifference(previous: Prefix, next: Prefix): Difference {
  if (previous.system.sha !== next.system.sha) {
    return { commonBytes: "?", kind: "system" };
  }
  if (previous.tools.sha !== next.tools.sha) {
    return { commonBytes: "?", kind: "tools" };
  }
  for (
    let index = 0;
    index < Math.min(previous.messages.length, next.messages.length);
    index += 1
  ) {
    const left = previous.messages[index];
    const right = next.messages[index];
    if (left?.[0] !== right?.[0] || left?.[1] !== right?.[1]) {
      return { index, kept: index, kind: "message" };
    }
  }
  const kept = Math.min(previous.messages.length, next.messages.length);
  if (next.messages.length > previous.messages.length) {
    return {
      added: next.messages.length - previous.messages.length,
      kept,
      kind: "appended",
    };
  }
  return next.messages.length < previous.messages.length
    ? { kept, kind: "shortened" }
    : { kind: "identical" };
}
function difference(previous: Request, next: Request): Difference | undefined {
  if (previous.payload && next.payload) {
    return firstDifference(
      payloadSections(previous.payload),
      payloadSections(next.payload)
    );
  }
  if (previous.prefix && next.prefix) {
    return sidecarDifference(previous.prefix, next.prefix);
  }
}
function describe(item: Difference): string {
  switch (item.kind) {
    case "system":
    case "tools":
      return `${item.kind}; commonBytes: ${item.commonBytes}.`;
    case "appended":
      return `appended; kept: ${item.kept}; added: ${item.added}.`;
    case "message":
      return `message; index: ${item.index}; kept: ${item.kept}.`;
    case "shortened":
      return `shortened; kept: ${item.kept}.`;
    default:
      return "identical.";
  }
}
function median(values: number[]): number | "?" {
  values.sort((left, right) => left - right);
  const middle = Math.floor(values.length / 2);
  const upper = values[middle];
  const lower = values[middle - 1];
  if (upper === undefined) {
    return "?";
  }
  return values.length % 2 === 0 && lower !== undefined
    ? (lower + upper) / 2
    : upper;
}
function contextPrefixes(
  ctx: string,
  requests: readonly Request[],
  requestPrefixes: Map<string, string>
): string {
  const counts = {
    appended: 0,
    identical: 0,
    message: 0,
    shortened: 0,
    system: 0,
    tools: 0,
  };
  const commonBytes: number[] = [];
  let previous: Request | undefined;
  let compared = 0;
  for (const item of requests) {
    const diff = previous ? difference(previous, item) : undefined;
    const line = previous
      ? `Prefix vs previous ${ctx} request: ${diff ? describe(diff) : "unavailable (payload or sidecar missing)."}`
      : `first ${ctx} request`;
    if (diff) {
      counts[diff.kind] += 1;
      compared += 1;
      if (diff.kind === "system" && typeof diff.commonBytes === "number") {
        commonBytes.push(diff.commonBytes);
      }
    }
    requestPrefixes.set(item.identity.request, line);
    previous = item;
  }
  return `${ctx}: pairs compared: ${compared}; ${KINDS.map((kind) => `${kind}: ${counts[kind]}`).join("; ")}; system median commonBytes: ${median(commonBytes)}.`;
}
function prefixLines(
  groups: Map<string, Request[]>,
  requestPrefixes: Map<string, string>
): string[] {
  const output = [
    "First difference between consecutive requests, per context:",
  ];
  let missing = 0;
  for (const [ctx, requests] of groups) {
    missing += requests.filter((item) => !(item.payload || item.prefix)).length;
    output.push(contextPrefixes(ctx, requests, requestPrefixes));
  }
  output.push(`Requests with neither payload nor sidecar: ${missing}.`);
  if (groups.size === 0) {
    output.push("No request captures; prefix comparison unavailable.");
  }
  return output;
}
function foregroundUsage(entries: readonly TranscriptEntry[]): string {
  const replies = entries.filter((entry) => entry.kind === "assistant");
  const sum = (field: "input" | "cacheRead" | "cacheWrite" | "output") =>
    replies.reduce((total, entry) => total + entry.message.usage[field], 0);
  const input = sum("input");
  const cacheRead = sum("cacheRead");
  const cacheWrite = sum("cacheWrite");
  const denominator = input + cacheRead + cacheWrite;
  const share =
    denominator === 0
      ? "n/a"
      : `${((100 * cacheRead) / denominator).toFixed(1)}%`;
  return `Foreground usage: replies: ${replies.length}; input: ${input}; cacheRead: ${cacheRead}; cacheWrite: ${cacheWrite}; output: ${sum("output")}; cache share: ${share}; replies where cacheRead < input: ${replies.filter((entry) => entry.message.usage.cacheRead < entry.message.usage.input).length}.`;
}
function compactionUsage(
  compactions: readonly Compaction[],
  events: readonly Row[]
): string[] {
  const output = ["Compaction usage (separate from foreground):"];
  let previous = Number.NEGATIVE_INFINITY;
  for (const item of compactions) {
    const after = previous;
    const starts = events
      .filter(
        (row) =>
          row.note === "request start" &&
          row.ctx === "compaction" &&
          row.turn === item.turn &&
          finite(row.t) &&
          row.t > after &&
          row.t <= item.timestamp
      )
      .map((row) => Number(row.t));
    const duration = starts.length
      ? `duration: ${item.timestamp - Math.min(...starts)} ms`
      : "duration unavailable (no capture)";
    const sum = (field: "input" | "cacheRead" | "output") =>
      item.calls.reduce((total, call) => total + call[field], 0);
    output.push(
      `Compaction ${item.id} (${item.result.kind}): input: ${sum("input")}; cacheRead: ${sum("cacheRead")}; output: ${sum("output")}; ${duration}.`
    );
    previous = item.timestamp;
  }
  if (compactions.length === 0) {
    output.push("No saved compactions.");
  }
  return output;
}
function compositionLines(groups: Map<string, Request[]>): string[] {
  let largest:
    | { request: Request; parts: [string, number][]; total: number }
    | undefined;
  for (const [ctx, requests] of groups) {
    if (!FOREGROUND.has(ctx)) {
      continue;
    }
    for (const request of requests) {
      if (!request.payload) {
        continue;
      }
      const composition = payloadComposition(request.payload);
      const parts: [string, number][] = [
        ["system", composition.system],
        ["tools", composition.tools],
        ["userText", composition.userText],
        ["assistantText", composition.assistantText],
        ["thinking", composition.thinking],
        ["toolCallArguments", composition.toolCallArguments],
        ...Object.entries(composition.toolResults)
          .sort((left, right) => right[1] - left[1])
          .map(([name, size]): [string, number] => [
            `toolResults.${name}`,
            size,
          ]),
      ];
      const total = parts.reduce((sum, [, size]) => sum + size, 0);
      if (!largest || total > largest.total) {
        largest = { parts, request, total };
      }
    }
  }
  if (!largest) {
    return [
      "Largest foreground request composition unavailable (no payload capture).",
    ];
  }
  const { request, total, parts } = largest;
  return [
    `Largest foreground request: ${request.identity.request} (${request.identity.ctx}); ${total} content bytes, not tokens.`,
    ...parts.map(
      ([name, size]) =>
        `${name}: ${size} bytes (${total ? ((100 * size) / total).toFixed(1) : "0.0"}%).`
    ),
  ];
}

/** Read-only accounting; no model calls, record mutations or capture I/O. */
export function cacheSummary(input: CacheSummaryInput): {
  section: string;
  requestPrefixes: ReadonlyMap<string, string>;
} {
  const rows = captures(input);
  const groups = groupedRequests(rows);
  const requestPrefixes = new Map<string, string>();
  const section = [
    "## Cache and prefix summary",
    foregroundUsage(input.entries),
    ...compactionUsage(input.compactions ?? [], rows.events),
    ...prefixLines(groups, requestPrefixes),
    `Malformed capture rows skipped: ${rows.malformed}.`,
    ...compositionLines(groups),
  ].join("\n\n");
  return { requestPrefixes, section };
}
