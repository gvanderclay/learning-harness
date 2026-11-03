import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  AssistantMessage,
  ToolCall,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { placeholder } from "@learning-harness/questions";
import { decodeFile } from "../src/file.ts";
import { isCommandId } from "../src/ids.ts";
import {
  type CommandId,
  type CommitResult,
  type DurableInput,
  openStore,
  type RecordHandle,
  type RecordStore,
  type RepairReport,
  type SessionId,
  type TurnId,
} from "../src/index.ts";
import { noRepair, repair } from "../src/repair.ts";

export const lab = "cache-stampede";
const scratch = join(import.meta.dirname, "..", "..", "..", ".scratch", "tmp");

export async function labsDirectory(): Promise<string> {
  await mkdir(scratch, { recursive: true });
  const labs = await mkdtemp(join(scratch, "record-"));
  await mkdir(join(labs, lab));
  return labs;
}

export function removeLabs(labs: string): Promise<void> {
  return rm(labs, { force: true, recursive: true });
}

export function sessionPath(labs: string, id: SessionId): string {
  return join(labs, lab, "sessions", `${id}.json`);
}

export function command(id: string): CommandId {
  if (!isCommandId(id)) {
    throw new Error("Test command ids are never empty.");
  }
  return id;
}

export const probeArgs = {
  correctAnswer: "Mercury",
  explanation: "Mercury is the innermost planet.",
  options: [{ label: "Venus" }, { label: "Mercury" }, { label: "Mars" }],
  question: "Which planet is closest to the Sun?",
};

export const invalidProbeArgs = { ...probeArgs, correctAnswer: "Pluto" };

export function call(
  name: string,
  args: ToolCall["arguments"],
  id: string
): ToolCall {
  return fauxToolCall(name, args, { id });
}

export function assistant(
  content: ToolCall[] | string,
  stopReason: AssistantMessage["stopReason"] = typeof content === "string"
    ? "stop"
    : "toolUse"
): AssistantMessage {
  return fauxAssistantMessage(content, { stopReason, timestamp: 10 });
}

export function result(
  toolCall: ToolCall,
  options: {
    readonly text?: string;
    readonly isError?: boolean;
    readonly details?: ToolResultMessage["details"];
  } = {}
): ToolResultMessage {
  return {
    content: [{ text: options.text ?? "ok", type: "text" }],
    isError: options.isError ?? false,
    role: "toolResult",
    timestamp: 20,
    toolCallId: toolCall.id,
    toolName: toolCall.name,
    ...(options.details === undefined ? {} : { details: options.details }),
  };
}

export function placeholderFor(toolCall: ToolCall): ToolResultMessage {
  const posed = placeholder();
  return {
    ...result(toolCall, { details: { kind: posed.details.kind } }),
    content: posed.content,
  };
}

export async function createRecord(
  store: RecordStore,
  createId = "create-1"
): Promise<RecordHandle> {
  return await store.create({
    createId,
    initialMaterial: () => Promise.resolve("The cache-stampede lab spec."),
    lab,
    mechanics: "choice",
  });
}

export async function submit(
  record: RecordHandle,
  id: string,
  input: DurableInput,
  now = 5
): Promise<CommitResult> {
  return await record.commit({
    command: command(id),
    input,
    kind: "input",
    now,
  });
}

/** Saves a learner message and returns the turn it starts. */
export async function send(
  record: RecordHandle,
  id: string,
  text: string
): Promise<TurnId> {
  const accepted = await submit(record, id, { kind: "message", text });
  assert.ok(accepted.kind === "accepted" && accepted.startTurn);
  return accepted.startTurn;
}

export async function end(
  record: RecordHandle,
  turn: TurnId,
  messageId: string,
  message: AssistantMessage | ToolResultMessage
): Promise<CommitResult> {
  return await record.commit({ kind: "message-end", message, messageId, turn });
}

export async function settle(
  record: RecordHandle,
  turn: TurnId,
  outcome: "complete" | "aborted" | "failed" = "complete"
): Promise<CommitResult> {
  return await record.commit({ kind: "settle", now: 50, outcome, turn });
}

export interface Reopened {
  readonly path: string;
  readonly record: RecordHandle;
  readonly repair: RepairReport;
  readonly store: RecordStore;
}

/**
 * A crash stops all writing, so closing the store without another commit leaves the same file a kill would.
 * Then a new backend opens it. On the way this checks repair is idempotent on the crashed file, and that
 * a second open finds nothing left to repair and leaves the saved bytes alone.
 */
export async function crashAndReopen(
  store: RecordStore,
  labs: string,
  id: SessionId
): Promise<Reopened> {
  await store.close();
  const path = sessionPath(labs, id);
  const crashed = decodeFile(JSON.parse(await readFile(path, "utf8")));
  const once = repair(crashed, 1000);
  const twice = repair(once.next, 2000);
  assert.deepEqual(
    twice.next,
    once.next,
    "repairing a repaired file changes nothing"
  );
  assert.deepEqual(twice.report, noRepair);

  const first = await openStore(labs);
  const opened = await first.open(id);
  assert.ok(opened);
  assert.deepEqual(opened.repair, once.report);
  await first.close();
  const saved = await readFile(path, "utf8");

  const second = await openStore(labs);
  const again = await second.open(id);
  assert.ok(again);
  assert.deepEqual(again.repair, noRepair, "a second open repairs nothing");
  assert.equal(
    await readFile(path, "utf8"),
    saved,
    "a second open writes nothing"
  );
  return { path, record: again.record, repair: opened.repair, store: second };
}
