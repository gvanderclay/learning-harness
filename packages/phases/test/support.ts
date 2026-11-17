import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import type { ToolCall } from "@earendil-works/pi-ai";
import { type FauxRuntime, faux } from "@learning-harness/models";
import type { Mechanics } from "@learning-harness/questions";
import {
  type CommandId,
  type DurableInput,
  openStore,
  type RecordHandle,
  type RecordStore,
  type SessionId,
  type TurnId,
} from "@learning-harness/record";
import {
  type ProbeGate,
  phase,
  probeTurn,
  projectHistory,
} from "../src/index.ts";

export const assessment = {
  forLearner:
    "- You can trace independent cache reads.\n- Your next step is to trace callers sharing a request.",
  strands: [
    {
      assessment:
        "Floor: cache misses. Ceiling: concurrent expiry. Build from request fan-out.",
      strand: "cache stampede",
    },
  ],
  summary: "Explain why expiry multiplies database work.",
};
export const doneInput = { assessment };
export const probeInput = {
  correctAnswer: "many",
  explanation: "All concurrent misses reach the database without coordination.",
  options: [
    { label: "One", value: "one" },
    { label: "Many", value: "many" },
  ],
  question: "How many readers can hit the database when a hot key expires?",
};

function isCommandId(value: string): value is CommandId {
  return value.length > 0;
}

export function command(value: string): CommandId {
  if (!isCommandId(value)) {
    throw new Error("A test command id must be nonempty.");
  }
  return value;
}

export async function fresh(
  t: TestContext,
  mechanics: Mechanics = "choice"
): Promise<{
  readonly labs: string;
  readonly record: RecordHandle;
  readonly store: RecordStore;
}> {
  const scratch = join(import.meta.dirname, "../../../.scratch/tmp");
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "phases-"));
  const labs = join(root, "labs");
  await mkdir(join(labs, "cache-stampede"), { recursive: true });
  await mkdir(join(root, "learning"));
  const store = await openStore(labs, join(labs, "../learning"));
  t.after(async () => {
    await store.close();
    await rm(root, { force: true, recursive: true });
  });
  // Explicit pre-feature v2 fixture: the baseline prober keeps its exact prompt, tools and
  // admission so these composition/cadence tests exercise the historical policy honestly.
  const id = `learning_${createHash("sha256")
    .update(JSON.stringify(["learning", "probe"]))
    .digest("hex")
    .slice(0, 32)}` as SessionId;
  const now = Date.now();
  await mkdir(join(labs, "../learning", "lessons"), { recursive: true });
  await writeFile(
    join(labs, "../learning", "lessons", `${id}.json`),
    JSON.stringify({
      commands: [],
      createdAt: now,
      createId: "probe",
      entries: [],
      id,
      kind: "learning",
      mechanics,
      revision: 1,
      turn: { kind: "none" },
      updatedAt: now,
      version: 2,
    })
  );
  const opened = await store.open(id);
  assert.ok(opened);
  return { labs, record: opened.record, store };
}

export async function accept(
  record: RecordHandle,
  input: DurableInput = { kind: "message", text: "Start this lab." },
  id = "start"
): Promise<TurnId> {
  const accepted = await record.commit({
    command: command(id),
    input,
    kind: "input",
    now: 10,
  });
  assert.ok(accepted.kind === "accepted" && accepted.startTurn);
  return accepted.startTurn;
}

export function gate(record: RecordHandle, rawId: string): ProbeGate {
  const view = record.view();
  const current = phase(view);
  for (const entry of view.entries.toReversed()) {
    if (entry.kind !== "assistant") {
      continue;
    }
    const ordinal = entry.message.content
      .filter((block): block is ToolCall => block.type === "toolCall")
      .findIndex((call) => call.id === rawId);
    if (ordinal !== -1) {
      return {
        conclusion: current.kind === "plan" ? current.conclusion : null,
        pendingQuestions: view.questions.filter(
          (state) => state.kind === "pending"
        ).length,
        source: { assistantId: entry.id, ordinal },
      };
    }
  }
  throw new Error(`No saved call for ${rawId}`);
}

export async function run(
  record: RecordHandle,
  turn: TurnId,
  responses: Parameters<typeof faux>[0]
): Promise<FauxRuntime> {
  const scripted = faux(responses);
  const registry = probeTurn(
    "The probe prompt.",
    record.view().mechanics,
    (id) => gate(record, id)
  );
  const agent = new Agent({
    finishTurn: registry.finishTurn,
    initialState: {
      messages: [...projectHistory(record.view())],
      model: scripted.runtime.model,
      systemPrompt: registry.systemPrompt,
      thinkingLevel: scripted.runtime.thinking,
      tools: [...registry.tools],
    },
    streamFn: scripted.runtime.stream,
  });
  let count = 0;
  agent.subscribe(async (event) => {
    if (
      event.type !== "message_end" ||
      (event.message.role !== "assistant" &&
        event.message.role !== "toolResult")
    ) {
      return;
    }
    count += 1;
    const committed = await record.commit({
      kind: "message-end",
      message: event.message,
      messageId: `${turn}:message-${count}`,
      turn,
    });
    assert.equal(committed.kind, "committed");
  });
  await agent.continue();
  return scripted;
}

export async function settle(
  record: RecordHandle,
  turn: TurnId
): Promise<void> {
  const committed = await record.commit({
    kind: "settle",
    now: 100,
    outcome: "complete",
    turn,
  });
  assert.equal(committed.kind, "committed");
}
