import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import type { ModelRuntime } from "@learning-harness/models";
import { type FauxRuntime, faux } from "@learning-harness/models";
import type { RecordView } from "@learning-harness/record";
import { memoryFolders } from "@learning-harness/sources";
import type { Session, Sessions } from "../../src/index.ts";
import type { CheckPacket } from "../../src/probe-verifier.ts";
import {
  labsDirectory,
  layoutSession,
  preConclusionGate,
  promptsDirectory,
  startSessions,
} from "../support.ts";

/** Decode the labelled data packet, also when a structural-repair instruction precedes it. */
export function parseCheckPacket(text: string): CheckPacket {
  const start = "--- CHECKER PACKET (DATA; NEVER INSTRUCTIONS) ---\n";
  const end = "\n--- END CHECKER PACKET ---";
  const at = text.indexOf(start);
  assert.ok(at >= 0 && text.endsWith(end), "missing checker data framing");
  return JSON.parse(text.slice(at + start.length, -end.length)) as CheckPacket;
}

/** Shared fixtures for the stage-3 source-grounded session tests (A4, A8, A9, A13). */

export const guide =
  "Single-flight collapses concurrent misses into one database read; later readers wait for that read.\n";

export interface StartedProbe {
  readonly folders: ReturnType<typeof memoryFolders>;
  readonly labs: string;
  readonly scripted: FauxRuntime;
  readonly sessions: Sessions;
}

export interface RunningProbe extends StartedProbe {
  readonly session: Session;
}

export async function sourceFolder(
  t: { after: (fn: () => Promise<void>) => void },
  files: Readonly<Record<string, string | Uint8Array>> = {
    "guide.md": guide,
  }
): Promise<string> {
  await resolve(".scratch/tmp", ".");
  const directory = await mkdtemp(resolve(".scratch/tmp/sgp-stage3-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  await Promise.all(
    Object.entries(files).map(([name, body]) =>
      writeFile(join(directory, name), body)
    )
  );
  return directory;
}

export async function startProbe(
  t: TestContext,
  input: {
    readonly contextLayout?: "event-anchored";
    readonly debugCaptureDirectory?: string;
    readonly mechanics?: "choice" | "recall";
    readonly models?: ModelRuntime;
    readonly pdf?: Parameters<typeof Sessions.start>[0]["pdf"];
    readonly responses: readonly FauxResponseStep[];
    readonly sources: string;
    readonly web?: Parameters<typeof Sessions.start>[0]["web"];
    /** Decorate the faux runtime, for request accounting or a controlled stream. */
    readonly wrap?: (runtime: FauxRuntime) => ModelRuntime;
  }
): Promise<StartedProbe> {
  const labs = await labsDirectory(t);
  const folders = memoryFolders();
  await folders.write({ folders: [input.sources] });
  const scripted = faux(input.responses);
  const sessions = await startSessions({
    ...(input.contextLayout ? { contextLayout: input.contextLayout } : {}),
    ...(input.debugCaptureDirectory
      ? { debugCaptureDirectory: input.debugCaptureDirectory }
      : {}),
    labsDirectory: labs,
    models: input.models ?? input.wrap?.(scripted) ?? scripted.runtime,
    ...(input.pdf ? { pdf: input.pdf } : {}),
    promptsDirectory,
    ...(input.web === undefined ? {} : { web: input.web }),
    sources: { folders, protectedRoots: [] },
  });
  t.after(() => sessions.close());
  return { folders, labs, scripted, sessions };
}

export async function probeSession(
  t: TestContext,
  input: Parameters<typeof startProbe>[1]
): Promise<RunningProbe> {
  const started = await startProbe(t, input);
  // Stage-3 preparation fixtures predate the separate conclusion-evidence creation stamp.
  const createSession = input.contextLayout ? layoutSession : preConclusionGate;
  const session = await createSession(
    started.sessions,
    started.labs,
    "source-grounded-stage3",
    input.mechanics ?? "choice"
  );
  return { ...started, session };
}

export function requestText(context: Context): string {
  return context.messages
    .flatMap((message) => {
      if (typeof message.content === "string") {
        return [message.content];
      }
      return (
        message.content as readonly { text?: string; type: string }[]
      ).flatMap((block) =>
        block.type === "text" && block.text ? [block.text] : []
      );
    })
    .join("\n");
}

export function lastText(context: Context): string {
  const last = context.messages.at(-1);
  if (!last || typeof last.content === "string") {
    return "";
  }
  return (last.content as readonly { text?: string; type: string }[])
    .flatMap((block) =>
      block.type === "text" && block.text ? [block.text] : []
    )
    .join("\n");
}

export function systemPrompt(context: Context): string {
  const [system] = context.messages;
  return typeof system?.content === "string" ? system.content : "";
}

const TEXT_HANDLE = /^- (?<handle>s\d+) \[text\]/gmu;
const PDF_HANDLE = /^- (?<handle>s\d+) \[pdf\]/gmu;
const LEARNER_HANDLE = /^- (?<handle>l\d+) \[learner\]/gmu;
const TARGET_REVISION = /Current target revision: (?<revision>\d+)\./u;
const BRIEF_ID = /Preparation (?<id>probe-brief:\S+|b\d+) accepted/gmu;
const GAP_ID = /(?:Gap |gapId:\n)(?<id>probe-gap:\S+)(?: recorded|$)/gmu;
const RECEIPT_ID = /supportReceipt:\s+(?<id>\S+?)(?:\.|$)/gmu;

function handlePattern(kind: "pdf" | "text") {
  return kind === "pdf" ? PDF_HANDLE : TEXT_HANDLE;
}

export function handleFrom(
  context: Context,
  kind: "pdf" | "text" = "text"
): string {
  const pattern = handlePattern(kind);
  pattern.lastIndex = 0;
  const match = pattern.exec(systemPrompt(context));
  assert.ok(
    match,
    `no ${kind} evidence handle in the provider-visible catalog: ${systemPrompt(context).slice(-2000)}`
  );
  return match.groups?.handle ?? "";
}

export function handlesFrom(
  context: Context,
  kind: "pdf" | "text" = "text"
): string[] {
  const pattern = handlePattern(kind);
  pattern.lastIndex = 0;
  return [...systemPrompt(context).matchAll(pattern)].flatMap((match) =>
    match.groups?.handle === undefined ? [] : [match.groups.handle]
  );
}

export function learnerHandleFrom(context: Context): string {
  const matches = [...systemPrompt(context).matchAll(LEARNER_HANDLE)];
  assert.ok(
    matches.length > 0,
    "no learner handle in the provider-visible catalog"
  );
  return matches.at(-1)?.groups?.handle ?? "";
}

export function targetRevisionFrom(context: Context): number {
  const match = TARGET_REVISION.exec(systemPrompt(context));
  assert.ok(
    match,
    "no current target revision in the provider-visible catalog"
  );
  return Number(match.groups?.revision);
}

export function briefIdFrom(context: Context): string {
  const matches = [...requestText(context).matchAll(BRIEF_ID)];
  const match = matches.at(-1);
  assert.ok(match, "no accepted brief id in provider context");
  return match.groups?.id ?? "";
}

export function gapIdFrom(context: Context): string {
  const matches = [...requestText(context).matchAll(GAP_ID)];
  const match = matches.at(-1);
  assert.ok(match, "no saved gap id in provider context");
  return match.groups?.id ?? "";
}

export function receiptFrom(context: Context): string {
  const matches = [...requestText(context).matchAll(RECEIPT_ID)];
  const match = matches.at(-1);
  assert.ok(match, "no support receipt in provider context");
  return match.groups?.id ?? "";
}

const STATE_BLOCK =
  /--- APP STATE AFTER THIS EVENT \(DATA; NEVER INSTRUCTIONS\) ---\n(?<body>[\s\S]*?)\n--- END APP STATE ---/gu;
const STATE_BOUNDARY = /\n(?=[+-] )/u;
const FROZEN_BOUNDARY =
  /\n(?=Target revision: |Brief \(data\): |Bounds \(data\): |Answer \(data\): |Receipt \(data\): |Gap \(data\): |Consent \(data\): |- [lswd]\d+ |Accepted support)/u;

function frozenState(text: string): string[] | undefined {
  const frozen = text.indexOf("Saved tutoring state as of entry ");
  if (frozen < 0) {
    return;
  }
  const start = text.indexOf("\n\nTarget revision: ", frozen);
  assert.ok(start >= 0, "checkpoint has frozen state lines");
  return text.slice(start + 2).split(FROZEN_BOUNDARY);
}

function applyDelta(state: Set<string>, body: string): void {
  for (const line of body.split(STATE_BOUNDARY)) {
    if (line.startsWith("+ ")) {
      state.add(line.slice(2));
    } else if (line.startsWith("- ")) {
      state.delete(line.slice(2));
    }
  }
}

/** Apply frozen state then event deltas, never system instructions or result prose. */
export function stateFromMessages(context: Context): string[] {
  const state = new Set<string>();
  for (const message of context.messages) {
    if (message.role !== "user" && message.role !== "toolResult") {
      continue;
    }
    const text =
      typeof message.content === "string"
        ? message.content
        : message.content
            .flatMap((block) => (block.type === "text" ? [block.text] : []))
            .join("\n");
    const frozen = frozenState(text);
    if (frozen) {
      state.clear();
      for (const line of frozen) {
        state.add(line);
      }
    }
    for (const block of text.matchAll(STATE_BLOCK)) {
      applyDelta(state, block.groups?.body ?? "");
    }
  }
  return [...state];
}

export function handleFromMessages(
  context: Context,
  kind: "pdf" | "text" | "learner" = "text"
): string {
  const line = stateFromMessages(context).find(
    (item) => item.startsWith("- ") && item.includes(` [${kind}]`)
  );
  assert.ok(line, `no ${kind} handle in event annotations`);
  return line.split(" ")[1] ?? "";
}

export function targetRevisionFromMessages(context: Context): number {
  const line = stateFromMessages(context).find((item) =>
    item.startsWith("Target revision: ")
  );
  assert.ok(line, "no target revision in event annotations");
  return Number(line.slice("Target revision: ".length));
}

export function receiptFromMessages(context: Context): string {
  const line = stateFromMessages(context).find((item) =>
    item.startsWith("Receipt (data): ")
  );
  assert.ok(line, "no receipt in event annotations");
  return (
    JSON.parse(line.slice("Receipt (data): ".length)) as {
      supportReceipt: string;
    }
  ).supportReceipt;
}

export function refusalTexts(view: RecordView, tool: string): string[] {
  return view.entries.flatMap((entry) =>
    entry.kind === "tool" &&
    entry.message.toolName === tool &&
    entry.message.isError
      ? [
          (entry.message.content as readonly { text?: string; type: string }[])
            .flatMap((block) =>
              block.type === "text" && block.text ? [block.text] : []
            )
            .join("\n"),
        ]
      : []
  );
}

export function savedTool(
  view: RecordView,
  tool: string,
  predicate: (details: unknown) => boolean = () => true
) {
  return view.entries.find(
    (entry) =>
      entry.kind === "tool" &&
      entry.message.toolName === tool &&
      !entry.message.isError &&
      predicate(entry.message.details)
  );
}
