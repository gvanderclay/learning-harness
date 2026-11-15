/** Provider request bodies, reduced to the parts that decide how much the provider can reuse.
 * Shapes follow pi-ai 1.5.2: Mistral Chat Completions (`messages`, leading `system`,
 * camelCase `toolCalls`) and OpenAI Responses (`input` items, leading `developer`,
 * `additional_tools` items). */

type Row = Readonly<Record<string, unknown>>;

function object(value: unknown): Row | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : undefined;
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function bytes(value: string): number {
  return Buffer.byteLength(value);
}

/** JSON text for one payload value; a value that cannot serialize must not throw. */
function json(value: unknown): string {
  try {
    const serialized: unknown = JSON.stringify(value);
    return typeof serialized === "string" ? serialized : "null";
  } catch {
    return "null";
  }
}

/** Text of a content field: a string, or parts whose `text` is a string. */
function contentText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return list(content)
    .map((part) => text(object(part)?.text))
    .join("");
}

function inputItems(payload: Row): readonly Row[] {
  return list(payload.input ?? payload.messages)
    .map((item) => object(item))
    .filter((item): item is Row => item !== undefined);
}

/** System/developer text; `additional_tools` items carry declarations, not instructions. */
function isInstructionItem(item: Row): boolean {
  return (
    (item.role === "system" || item.role === "developer") &&
    item.type !== "additional_tools"
  );
}

/** The instruction text a provider sends outside the conversation items. */
function separateSystem(payload: Row): string | undefined {
  if (typeof payload.instructions === "string") {
    return payload.instructions;
  }
  if (typeof payload.system === "string") {
    return payload.system;
  }
  if (Array.isArray(payload.system)) {
    return contentText(payload.system);
  }
  return undefined;
}

/** The one item whose text is `PayloadSections.system`; later updates stay in `messages`
 * so a change there still shows up as a difference. */
function systemItem(payload: Row, items: readonly Row[]): Row | undefined {
  return separateSystem(payload) === undefined
    ? items.find(isInstructionItem)
    : undefined;
}

function toolDeclarations(
  payload: Row,
  items: readonly Row[]
): readonly unknown[] {
  return [
    ...list(payload.tools),
    ...items
      .filter((item) => item.type === "additional_tools")
      .flatMap((item) => list(item.tools)),
  ];
}

export interface PayloadSections {
  /** One JSON.stringify per conversation item, in order, excluding the system item and additional_tools items. */
  readonly messages: readonly string[];
  /** Decoded system/developer instruction text; "" when the shape is not recognised. */
  readonly system: string;
  /** JSON.stringify of the tool declarations in payload order, including additional_tools items; "[]" when none. */
  readonly tools: string;
}

export function payloadSections(payload: unknown): PayloadSections {
  const row = object(payload) ?? {};
  const items = inputItems(row);
  const instruction = systemItem(row, items);
  return {
    messages: items
      .filter(
        (item) => item !== instruction && item.type !== "additional_tools"
      )
      .map((item) => json(item)),
    system: separateSystem(row) ?? contentText(instruction?.content),
    tools: json(toolDeclarations(row, items)),
  };
}

export type PrefixDifference =
  | { readonly kind: "identical" }
  | { readonly kind: "appended"; readonly kept: number; readonly added: number }
  | { readonly kind: "system"; readonly commonBytes: number }
  | { readonly kind: "tools"; readonly commonBytes: number }
  | { readonly kind: "message"; readonly index: number; readonly kept: number }
  | { readonly kind: "shortened"; readonly kept: number };

/** UTF-8 bytes shared by two strings, stopping at the first differing code point so a
 * surrogate pair is never cut in half. */
function commonPrefixBytes(left: string, right: string): number {
  let shared = 0;
  let index = 0;
  while (index < left.length && index < right.length) {
    const codePoint = left.codePointAt(index);
    if (codePoint === undefined || codePoint !== right.codePointAt(index)) {
      break;
    }
    const width = codePoint > 0xff_ff ? 2 : 1;
    shared += bytes(left.slice(index, index + width));
    index += width;
  }
  return shared;
}

/** Where two consecutive requests stop sharing a reusable prefix, in the order the
 * provider compares them: system text, then tools, then messages. */
export function firstDifference(
  previous: PayloadSections,
  next: PayloadSections
): PrefixDifference {
  if (previous.system !== next.system) {
    return {
      commonBytes: commonPrefixBytes(previous.system, next.system),
      kind: "system",
    };
  }
  if (previous.tools !== next.tools) {
    return {
      commonBytes: commonPrefixBytes(previous.tools, next.tools),
      kind: "tools",
    };
  }
  const shared = Math.min(previous.messages.length, next.messages.length);
  for (let index = 0; index < shared; index += 1) {
    if (previous.messages[index] !== next.messages[index]) {
      return { index, kept: index, kind: "message" };
    }
  }
  if (next.messages.length > previous.messages.length) {
    return {
      added: next.messages.length - previous.messages.length,
      kept: previous.messages.length,
      kind: "appended",
    };
  }
  if (next.messages.length < previous.messages.length) {
    return { kept: next.messages.length, kind: "shortened" };
  }
  return { kind: "identical" };
}

export interface PayloadComposition {
  readonly assistantText: number;
  readonly system: number;
  readonly thinking: number;
  readonly toolCallArguments: number;
  /** Bytes of tool-result bodies by tool name; "unknown" when the item carries no name. */
  readonly toolResults: Readonly<Record<string, number>>;
  readonly tools: number;
  readonly userText: number;
}

/** Responses reasoning items keep their text in `summary` (and sometimes `content`). */
function reasoningText(item: Row): string {
  return [
    ...list(item.summary).map((part) => text(object(part)?.text)),
    ...list(item.content).map((part) => text(object(part)?.text)),
  ].join("");
}

/** Mistral thinking parts nest their text: {type:"thinking", thinking:[{type:"text"}]}. */
function thinkingText(item: Row): string {
  return list(item.content)
    .flatMap((part) => list(object(part)?.thinking))
    .map((chunk) => text(object(chunk)?.text))
    .join("");
}

/** Arguments are the JSON text of the arguments only, never the tool name or call id. */
function argumentsText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  return value === undefined ? "" : json(value);
}

interface Tally {
  assistantText: number;
  readonly callNames: Map<string, string>;
  system: number;
  thinking: number;
  toolCallArguments: number;
  /** A Map, so a tool named like an Object.prototype member cannot read an inherited value. */
  readonly toolResults: Map<string, number>;
  userText: number;
}

function addResult(tally: Tally, name: string, length: number): void {
  tally.toolResults.set(name, (tally.toolResults.get(name) ?? 0) + length);
}

function addCall(tally: Tally, item: Row): void {
  if (typeof item.call_id === "string" && typeof item.name === "string") {
    tally.callNames.set(item.call_id, item.name);
  }
  tally.toolCallArguments += bytes(argumentsText(item.arguments));
}

/** Responses results carry only a call id; the name comes from the earlier call item. */
function addCallOutput(tally: Tally, item: Row): void {
  const name =
    typeof item.call_id === "string"
      ? tally.callNames.get(item.call_id)
      : undefined;
  addResult(tally, name ?? "unknown", bytes(contentText(item.output)));
}

function addAssistant(tally: Tally, item: Row): void {
  tally.assistantText += bytes(contentText(item.content));
  tally.thinking += bytes(thinkingText(item));
  for (const call of list(item.toolCalls)) {
    tally.toolCallArguments += bytes(
      argumentsText(object(object(call)?.function)?.arguments)
    );
  }
}

function tallyItem(tally: Tally, item: Row): void {
  if (item.type === "additional_tools") {
    return;
  }
  if (isInstructionItem(item)) {
    // Later developer updates are instructions too, so they count as system text.
    tally.system += bytes(contentText(item.content));
    return;
  }
  if (item.type === "reasoning") {
    tally.thinking += bytes(reasoningText(item));
    return;
  }
  if (item.type === "function_call") {
    addCall(tally, item);
    return;
  }
  if (item.type === "function_call_output") {
    addCallOutput(tally, item);
    return;
  }
  if (item.role === "user") {
    tally.userText += bytes(contentText(item.content));
    return;
  }
  if (item.role === "assistant") {
    addAssistant(tally, item);
    return;
  }
  if (item.role === "tool") {
    addResult(
      tally,
      typeof item.name === "string" ? item.name : "unknown",
      bytes(contentText(item.content))
    );
  }
}

export function payloadComposition(payload: unknown): PayloadComposition {
  const row = object(payload) ?? {};
  const items = inputItems(row);
  const tally: Tally = {
    assistantText: 0,
    callNames: new Map(),
    system: bytes(separateSystem(row) ?? ""),
    thinking: 0,
    toolCallArguments: 0,
    toolResults: new Map(),
    userText: 0,
  };
  for (const item of items) {
    tallyItem(tally, item);
  }
  return {
    assistantText: tally.assistantText,
    system: tally.system,
    thinking: tally.thinking,
    toolCallArguments: tally.toolCallArguments,
    toolResults: Object.fromEntries(tally.toolResults),
    tools: bytes(json(toolDeclarations(row, items))),
    userText: tally.userText,
  };
}
