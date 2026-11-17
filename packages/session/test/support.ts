import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fsp, {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Message } from "@earendil-works/pi-ai";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import type { StreamEvent } from "@learning-harness/contract";
import { type FauxRuntime, faux } from "@learning-harness/models";
import type { Mechanics, QuestionId } from "@learning-harness/questions";
import type {
  CommandId,
  DurableInput,
  RecordHandle,
  RecordStore,
  RecordView,
  SessionId,
} from "@learning-harness/record";
import { memoryFolders } from "@learning-harness/sources";
import {
  type CommandOutcome,
  type Session,
  type SessionFeed,
  Sessions,
} from "../src/index.ts";
import { WEB_PROMPT } from "../src/request.ts";

// Every test opts into a client; the default declares tools but cannot contact the web.
const missingWebFixture = () =>
  Promise.reject(new Error("Provide an explicit test web fixture."));
export const testWebClient: NonNullable<
  Parameters<typeof Sessions.start>[0]["web"]
> = {
  fetch: missingWebFixture,
  search: missingWebFixture,
};
const learningRoots = new WeakMap<Sessions, string>();

export async function startSessions(
  input: Omit<Parameters<typeof Sessions.start>[0], "learningDirectory"> & {
    learningDirectory?: string;
  }
) {
  const learningDirectory =
    input.learningDirectory ?? join(input.labsDirectory, "../learning");
  await mkdir(learningDirectory, { recursive: true });
  const sessions = await Sessions.start({
    ...input,
    learningDirectory,
    web: input.web === undefined ? testWebClient : input.web,
  });
  learningRoots.set(sessions, learningDirectory);
  return sessions;
}
export const expectedWebTools = ["web_search", "web_fetch"];
export const withWebPrompt = (prompt: string) =>
  `${prompt}\n\n---\n\n${WEB_PROMPT}`;

export const lab = "cache-stampede";
export const promptsDirectory = join(
  import.meta.dirname,
  "..",
  "..",
  "phases",
  "prompts"
);
const scratch = join(import.meta.dirname, "..", "..", "..", ".scratch", "tmp");

export const spec =
  "# Cache stampede\n\n## Goal\n\nExplain why expiry multiplies database work.\n";
export const earlierSpec =
  "# Hot keys\n\n## Starting point\n\nFloor: cache hits. Ceiling: eviction.\n\n## Results\n\nNone yet.\n";

export const probeArgs = {
  correctAnswer: "many",
  explanation: "All concurrent misses reach the database without coordination.",
  options: [
    { label: "One", value: "one" },
    { label: "Many", value: "many" },
  ],
  question: "How many readers can hit the database when a hot key expires?",
};
export const invalidProbeArgs = {
  ...probeArgs,
  correctAnswer: "several",
};
export const askArgs = {
  options: [{ label: "Sketch it" }, { label: "Measure it" }],
  question: "How do you want to start?",
};
export const assessment = {
  forLearner:
    "- You can trace independent cache reads.\n- Your next step is to trace callers sharing a request.",
  strands: [
    {
      assessment: "Floor: cache misses. Ceiling: concurrent expiry.",
      strand: "cache stampede",
    },
  ],
  summary: "Build from request fan-out.",
};
export const doneArgs = { assessment };

function isCommandId(value: string): value is CommandId {
  return value.length > 0;
}

export function id(value: string): CommandId {
  if (!isCommandId(value)) {
    throw new Error("Test command ids are never empty.");
  }
  return value;
}

export async function labsDirectory(t: TestContext): Promise<string> {
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "session-"));
  const labs = join(root, "labs");
  t.after(() => rm(root, { force: true, recursive: true }));
  await mkdir(join(labs, lab), { recursive: true });
  await mkdir(join(root, "learning"));
  await writeFile(join(labs, lab, "spec.md"), spec);
  await mkdir(join(labs, "hot-keys"));
  await writeFile(join(labs, "hot-keys", "spec.md"), earlierSpec);
  return labs;
}

export async function start(
  t: TestContext,
  responses: readonly FauxResponseStep[],
  labs?: string,
  source?: string
): Promise<{
  readonly labs: string;
  readonly scripted: FauxRuntime;
  readonly sessions: Sessions;
}> {
  const directory = labs ?? (await labsDirectory(t));
  const scripted = faux(responses);
  const folders = memoryFolders();
  if (source) {
    await folders.write({ folders: [source] });
  }
  const sessions = await startSessions({
    labsDirectory: directory,
    models: scripted.runtime,
    promptsDirectory,
    ...(source ? { sources: { folders, protectedRoots: [] } } : {}),
  });
  t.after(() => sessions.close());
  roots.set(sessions, directory);
  return { labs: directory, scripted, sessions };
}

function saveFixture(
  learning: string,
  sessionId: SessionId,
  file: Record<string, unknown>
): Promise<void> {
  const path = join(learning, "lessons", `${sessionId}.json`);
  return writeFile(`${path}.fixture.tmp`, JSON.stringify(file)).then(() =>
    rename(`${path}.fixture.tmp`, path)
  );
}

const roots = new WeakMap<Sessions, string>();

/**
 * Explicit pre-feature v2 fixture for legacy journey tests: an unstamped record keeps the
 * baseline prober prompt, tool declarations and admission. New-policy journeys create through
 * Sessions.createLearning and exercise the real preparation gate.
 */
export async function historical(
  sessions: Sessions,
  labs: string,
  createId: string,
  mechanics: Mechanics = "choice"
): Promise<Session> {
  const sessionId = `learning_${createHash("sha256")
    .update(JSON.stringify(["learning", createId]))
    .digest("hex")
    .slice(0, 32)}` as SessionId;
  const now = Date.now();
  const learning = learningRoots.get(sessions) ?? join(labs, "../learning");
  await mkdir(join(learning, "lessons"), {
    recursive: true,
  });
  await saveFixture(learning, sessionId, {
    commands: [],
    createdAt: now,
    createId,
    entries: [],
    id: sessionId,
    kind: "learning",
    mechanics,
    revision: 1,
    turn: { kind: "none" },
    updatedAt: now,
    version: 2,
  });
  return await sessions.open(sessionId);
}

/** Source-grounded v2 fixture created before the answer-evidence policy. These sessions keep
 * preparation/receipt admission but continue with their original conclusion contract. */
export async function preConclusionGate(
  sessions: Sessions,
  labs: string,
  createId: string,
  mechanics: Mechanics = "choice"
): Promise<Session> {
  const sessionId = `learning_${createHash("sha256")
    .update(JSON.stringify(["learning", createId]))
    .digest("hex")
    .slice(0, 32)}` as SessionId;
  const now = Date.now();
  const learning = learningRoots.get(sessions) ?? join(labs, "../learning");
  await mkdir(join(learning, "lessons"), { recursive: true });
  await saveFixture(learning, sessionId, {
    commands: [],
    createdAt: now,
    createId,
    entries: [],
    id: sessionId,
    kind: "learning",
    mechanics,
    probePolicy: { kind: "source-grounded", version: 1 },
    revision: 1,
    turn: { kind: "none" },
    updatedAt: now,
    version: 2,
  });
  return sessions.open(sessionId);
}

/** Source-grounded session created through the real creation path, with the B1 layout
 * stamp. The Sessions value must have been started with `contextLayout: "event-anchored"`. */
export async function layoutSession(
  sessions: Sessions,
  labs: string,
  name: string,
  mechanics: Mechanics = "choice"
): Promise<Session> {
  const session = await sessions.createLearning({
    createId: name,
    mechanics,
  });
  assert.ok(
    (await savedText(labs, session.id)).includes('"contextLayout"'),
    "the layout session is stamped when it is created"
  );
  return session;
}

/** Explicit pre-feature v2 fixture for the RecordStore-level waiting tests. */
export async function createHistorical(
  store: RecordStore,
  labs: string,
  input: { readonly createId: string; readonly mechanics: Mechanics }
): Promise<RecordHandle> {
  const sessionId = `learning_${createHash("sha256")
    .update(JSON.stringify(["learning", input.createId]))
    .digest("hex")
    .slice(0, 32)}` as SessionId;
  const now = Date.now();
  await mkdir(join(labs, "../learning", "lessons"), { recursive: true });
  await saveFixture(join(labs, "../learning"), sessionId, {
    commands: [],
    createdAt: now,
    createId: input.createId,
    entries: [],
    id: sessionId,
    kind: "learning",
    mechanics: input.mechanics,
    revision: 1,
    turn: { kind: "none" },
    updatedAt: now,
    version: 2,
  });
  const opened = await store.open(sessionId);
  if (!opened) {
    throw new Error("The historical fixture was not readable.");
  }
  return opened.record;
}

export function create(
  sessions: Sessions,
  mechanics: Mechanics = "choice"
): Promise<Session> {
  const labs = roots.get(sessions);
  if (!labs) {
    throw new Error("create() needs a sessions value started by start().");
  }
  return historical(sessions, labs, "journey", mechanics);
}

export function sessionFile(labs: string, session: SessionId): string {
  return join(labs, "../learning", "lessons", `${session}.json`);
}

export async function savedText(
  labs: string,
  session: SessionId
): Promise<string> {
  return await readFile(sessionFile(labs, session), "utf8");
}

export async function settled(
  session: Session
): Promise<readonly StreamEvent[]> {
  const feed = await session.watch();
  const seen: StreamEvent[] = [];
  for await (const event of feed.events) {
    seen.push(event);
    if (event.type === "agent_end") {
      break;
    }
  }
  feed.close();
  return seen;
}

export async function send(
  session: Session,
  commandId: string,
  action: DurableInput
): Promise<CommandOutcome> {
  const outcome = await session.submit({ action, id: id(commandId) });
  await settled(session);
  return outcome;
}

export function pending(view: RecordView): QuestionId[] {
  return view.questions.flatMap((state) =>
    state.kind === "pending" ? [state.entry.id] : []
  );
}

export function unansweredCalls(messages: readonly Message[]): string[] {
  return messages.flatMap((message, index) =>
    message.role === "assistant"
      ? message.content.flatMap((block) =>
          block.type === "toolCall" &&
          !messages
            .slice(index + 1)
            .some(
              (later) =>
                later.role === "toolResult" && later.toolCallId === block.id
            )
            ? [block.id]
            : []
        )
      : []
  );
}

export function answer(
  question: QuestionId,
  values: readonly string[]
): DurableInput {
  return {
    answer: { confidence: 70, kind: "submit", values },
    kind: "answer",
    question,
  };
}

export function only<T>(values: readonly T[]): T {
  assert.equal(values.length, 1);
  const [value] = values;
  assert.ok(value !== undefined);
  return value;
}

export function record(feed: SessionFeed): Promise<StreamEvent[]> {
  return (async () => {
    const seen: StreamEvent[] = [];
    for await (const event of feed.events) {
      seen.push(event);
    }
    return seen;
  })();
}

export function afterEachSave(
  t: TestContext,
  hook: (path: string) => Promise<void> | void
): () => void {
  const real = fsp.rename;
  fsp.rename = async (from, to) => {
    await real(from, to);
    const path = String(to);
    if (path.endsWith(".json")) {
      await hook(path);
    }
  };
  syncBuiltinESMExports();
  const restore = () => {
    fsp.rename = real;
    syncBuiltinESMExports();
  };
  t.after(restore);
  return restore;
}

export function failSave(
  t: TestContext,
  at: number,
  outcome: "unchanged" | "unknown"
): void {
  const realRename = fsp.rename;
  const realOpen = fsp.open;
  let saves = 0;
  let failSync = false;
  fsp.rename = async (from, to) => {
    if (!String(to).endsWith(".json")) {
      return await realRename(from, to);
    }
    saves += 1;
    if (saves === at && outcome === "unchanged") {
      throw new Error("injected rename failure");
    }
    await realRename(from, to);
    failSync = saves === at;
  };
  fsp.open = async (path, flags, mode) => {
    const handle = await realOpen(path, flags, mode);
    if (failSync && flags === "r") {
      failSync = false;
      handle.sync = () => Promise.reject(new Error("injected sync failure"));
    }
    return handle;
  };
  syncBuiltinESMExports();
  t.after(() => {
    fsp.rename = realRename;
    fsp.open = realOpen;
    syncBuiltinESMExports();
  });
}
