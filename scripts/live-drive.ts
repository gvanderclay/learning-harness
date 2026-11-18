import { fork } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import {
  chmod,
  type FileHandle,
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { allowedEnvironment } from "@learning-harness/models";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type {
  CommandWire,
  HistoryItemWire,
  SnapshotWire,
  StreamEvent,
} from "../packages/contract/src/index.ts";
import {
  AnswerInputSchema,
  CourseStartSchema,
} from "../packages/contract/src/index.ts";
import { decodeFile } from "../packages/record/src/index.ts";
import { completion, terminate } from "./live-backend-launch.ts";
import { LaunchError, liveOptions } from "./live-config.ts";
import { liveContextLayout } from "./live-context-layout.ts";

const root = resolve(import.meta.dirname, "..");
const State = Type.Object({
  pid: Type.Integer({ minimum: 1 }),
  port: Type.Integer({ maximum: 65_535, minimum: 1 }),
  sessionId: Type.Optional(Type.String({ pattern: "^learning_[0-9a-f]{32}$" })),
  supervisorPid: Type.Integer({ minimum: 1 }),
  token: Type.String({ minLength: 1 }),
});
type DriveState = import("typebox").Static<typeof State>;
const usage =
  "Usage: just live-drive start [PROVIDER/MODEL] | new [choice|recall] | lesson COURSE/LESSON | say FILE | answer FILE | continue | abort | wait [SECONDS] | show [N] | stop";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") {
      return false;
    }
    throw error;
  }
}
async function loadState(directory: string): Promise<DriveState | undefined> {
  try {
    const raw: unknown = JSON.parse(
      await readFile(join(directory, "state.json"), "utf8")
    );
    if (!Value.Check(State, raw)) {
      throw new LaunchError(
        "Invalid live-drive state; inspect .scratch/live-drive/state.json."
      );
    }
    return raw;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}
async function saveState(directory: string, state: DriveState): Promise<void> {
  const temp = join(directory, `state.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, `${JSON.stringify(state)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    await rename(temp, join(directory, "state.json"));
  } finally {
    await rm(temp, { force: true });
  }
}
async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { mode: 0o700, recursive: true });
  if ((await realpath(path)) !== resolve(path)) {
    throw new LaunchError(
      "live-drive scratch directories must not be symlinks."
    );
  }
  await chmod(path, 0o700);
}
async function start(
  directory: string,
  backendModule?: string,
  override?: string
): Promise<void> {
  const layout = liveContextLayout(process.env.LH_CONTEXT_LAYOUT);
  const slash = override?.indexOf("/") ?? -1;
  if (override && (slash < 1 || slash === override.length - 1)) {
    throw new LaunchError(
      "Use just live-drive start PROVIDER/MODEL, for example mistral/mistral-medium-latest."
    );
  }
  await privateDirectory(directory);
  // Serialise startup so concurrent CLI invocations cannot create two backends.
  const lockPath = join(directory, "start.lock");
  let lock: FileHandle;
  try {
    lock = await open(lockPath, "wx", 0o600);
  } catch (error) {
    throw new LaunchError(
      "Cannot lock live-drive startup; another start may be in progress (start.lock).",
      { cause: error }
    );
  }
  try {
    const previous = await loadState(directory);
    if (previous && alive(previous.pid)) {
      throw new LaunchError(
        "Backend already running; use just live-drive stop first."
      );
    }
    await privateDirectory(join(directory, "labs"));
    await privateDirectory(join(directory, "debug"));
    const foldersFile = join(directory, "allowed-folders.json");
    try {
      await writeFile(foldersFile, `${JSON.stringify({ folders: [] })}\n`, {
        flag: "wx",
        mode: 0o600,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
      if (!(await lstat(foldersFile)).isFile()) {
        throw new LaunchError(
          "Scratch allowed-folders.json must be a regular file.",
          { cause: error }
        );
      }
    }
    const config = {
      ...liveOptions([], root, {}),
      // The launcher reads this one variable; the backend process still sees only its allowlist.
      ...layout,
      debugCaptureDirectory: join(directory, "debug"),
      foldersFile,
      modelsFile: join(directory, "models.json"),
      ...(override
        ? {
            modelOverride: {
              id: override.slice(slash + 1),
              provider: override.slice(0, slash),
            },
          }
        : {}),
      labsDirectory: join(directory, "labs"),
      learningDirectory: join(directory, "learning"),
      token: randomBytes(32).toString("hex"),
    };
    const child = fork(
      new URL("./live-backend-launch.ts", import.meta.url),
      [],
      {
        detached: true,
        env: allowedEnvironment(process.env),
        execArgv: [],
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      }
    );
    const done = completion(child);
    let timer: NodeJS.Timeout | undefined;
    try {
      const ready = new Promise<{ pid: number; port: number }>(
        (accept, reject) => {
          const schema = Type.Object({
            kind: Type.Literal("ready"),
            pid: State.properties.pid,
            port: State.properties.port,
          });
          const failed = Type.Object({
            kind: Type.Literal("failed"),
            message: Type.String(),
          });
          child.on("message", (value: unknown) => {
            if (Value.Check(schema, value)) {
              accept({ pid: value.pid, port: value.port });
            } else if (Value.Check(failed, value)) {
              reject(new LaunchError(value.message));
            }
          });
          timer = setTimeout(
            () => reject(new LaunchError("Backend startup timed out.")),
            50_000
          );
          done.then(
            () =>
              reject(new LaunchError("Backend exited before it was ready.")),
            reject
          );
        }
      );
      child.send(
        { config, ...(backendModule ? { backendModule } : {}) },
        () => {
          /* Readiness handles a closed channel. */
        }
      );
      const { pid, port } = await ready;
      if (!child.pid) {
        throw new LaunchError("Backend has no PID.");
      }
      await saveState(directory, {
        pid,
        port,
        supervisorPid: child.pid,
        token: config.token,
      });
      await new Promise<void>((accept, reject) =>
        child.send({ kind: "detach" }, (error) =>
          error ? reject(error) : accept()
        )
      );
      child.unref();
      console.log(
        `Backend started: pid=${pid}, port=${port} (supervisor=${child.pid})`
      );
      console.log(`Learning folder: ${config.learningDirectory}`);
      console.log(
        `Session folder: ${join(config.learningDirectory, "lessons")}`
      );
      console.log(`Private debug captures: ${config.debugCaptureDirectory}`);
    } catch (error) {
      await terminate(child, done, 6000);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
  }
}
function clip(value: string, limit = 400): string {
  const text = value.replace(/\s+/gu, " ").trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}
function brief(item: HistoryItemWire): string {
  if (item.kind === "text") {
    return `[${item.author}${item.failed ? " FAILED" : ""}] ${clip(item.text, 700)}`;
  }
  if (item.kind === "question") {
    const q = item.question;
    return `[question ${q.kind} id=${q.id}] ${clip(q.text, 700)} ${item.answer ? `answer=${clip(JSON.stringify(item.answer))}` : "PENDING"}${"options" in q ? `\n  ${q.options.map((o) => `${o.value}=${clip(o.label, 120)}`).join(" | ")}` : ""}`;
  }
  if (item.kind === "source-read") {
    return `[source-read ${item.tool}] ${clip(item.target)}: ${clip(item.text)}`;
  }
  return `[${item.kind}] ${clip(JSON.stringify(item))}`;
}
async function request(
  state: DriveState,
  method: string,
  path: string,
  body?: unknown,
  signal = AbortSignal.timeout(10_000)
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:${state.port}${path}`, {
      headers: {
        authorization: `Bearer ${state.token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
    });
  } catch (error) {
    throw new LaunchError(
      "Cannot reach live-drive backend. Command acceptance may be uncertain; inspect the saved record before resubmitting.",
      { cause: error }
    );
  }
  if (!response.ok) {
    const problem = (await response.json()) as { code?: string };
    throw new LaunchError(
      `HTTP ${response.status}: ${problem.code ?? "request failed"}. Use show to inspect the session.`
    );
  }
  return response;
}
function sessionPath(state: DriveState): string {
  if (!state.sessionId) {
    throw new LaunchError("No session; run just live-drive new first.");
  }
  return `/v1/sessions/${state.sessionId}`;
}
async function snapshot(state: DriveState): Promise<SnapshotWire> {
  return (await (
    await request(state, "GET", sessionPath(state))
  ).json()) as SnapshotWire;
}
async function savedRecord(directory: string, state: DriveState) {
  const { lesson } = await snapshot(state);
  const owner = lesson
    ? join(directory, "learning/courses", lesson.course, "lessons")
    : join(directory, "learning/lessons");
  return decodeFile(
    JSON.parse(await readFile(join(owner, `${state.sessionId}.json`), "utf8"))
  );
}
async function toolSummary(
  directory: string,
  state: DriveState,
  turn?: string
): Promise<void> {
  const record = await savedRecord(directory, state);
  const target =
    turn ?? (record.turn.kind === "none" ? undefined : record.turn.id);
  console.log("Saved turn tools:");
  for (const entry of record.entries) {
    if (!("turn" in entry) || entry.turn !== target) {
      continue;
    }
    if (entry.kind === "assistant") {
      for (const part of entry.message.content) {
        if (part.type === "toolCall") {
          console.log(
            `Tool call ${part.name}: ${clip(JSON.stringify(part.arguments))}`
          );
        }
      }
    } else if (entry.kind === "tool") {
      const text = entry.message.content
        .map((part) => (part.type === "text" ? part.text : "[image]"))
        .join("");
      console.log(
        `Tool result ${entry.message.toolName}${entry.message.isError ? " ERROR" : ""}: ${clip(text)}`
      );
    }
  }
}
async function* events(response: Response): AsyncGenerator<StreamEvent> {
  if (!response.body) {
    throw new LaunchError("Event stream has no body.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      // biome-ignore lint/performance/noAwaitInLoops: Consume the bounded live SSE stream sequentially.
      const chunk = await reader.read();
      if (chunk.done) {
        throw new LaunchError("Event stream closed before the turn ended.");
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      let end = buffer.indexOf("\n\n");
      while (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        end = buffer.indexOf("\n\n");
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (data) {
          yield JSON.parse(data) as StreamEvent;
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
function printEvent(event: StreamEvent): void {
  switch (event.type) {
    case "snapshot":
      console.log(
        `Snapshot: phase=${event.snapshot.phase} revision=${event.snapshot.revision}`
      );
      for (const item of event.snapshot.history.slice(-4)) {
        console.log(brief(item));
      }
      break;
    case "agent_start":
      console.log(`Turn running: ${event.turnId}`);
      break;
    case "tool_call_start":
      console.log(`Tool started: ${event.name}`);
      break;
    case "message_end":
      console.log(brief(event.item));
      break;
    case "question":
      console.log(
        brief({
          id: event.question.id,
          kind: "question",
          question: event.question,
        })
      );
      break;
    case "error":
      throw new LaunchError(`Stream error: ${clip(event.message)}`);
    case "agent_end":
      console.log(
        `Turn ended: phase=${event.phase} recovery=${event.recovery.kind} revision=${event.revision}`
      );
      break;
    default:
      break;
  }
}
async function wait(
  directory: string,
  state: DriveState,
  seconds: number
): Promise<void> {
  const cancel = new AbortController();
  const timer = setTimeout(() => cancel.abort(), seconds * 1000);
  let turn: string | undefined;
  try {
    const response = await request(
      state,
      "GET",
      `${sessionPath(state)}/events`,
      undefined,
      cancel.signal
    );
    for await (const event of events(response)) {
      printEvent(event);
      if (event.type === "agent_start") {
        turn = event.turnId;
      }
      if (event.type === "agent_end") {
        await toolSummary(directory, state, turn);
        return;
      }
    }
  } catch (error) {
    if (cancel.signal.aborted) {
      throw new LaunchError(
        "Wait timed out; backend is still running. Use wait again or abort.",
        { cause: error }
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
    cancel.abort();
  }
}
function count(
  raw: string | undefined,
  fallback: number,
  minimum: number
): number {
  const n = raw === undefined ? fallback : Number(raw);
  if (!(Number.isSafeInteger(n) && n >= minimum && n <= 86_400)) {
    throw new LaunchError("Expected a bounded non-negative integer.");
  }
  return n;
}
async function stop(
  directory: string,
  state: DriveState | undefined
): Promise<void> {
  if (state && alive(state.pid)) {
    // Authenticate before signalling a recorded PID: stale/reused PIDs must not kill an unrelated process.
    await request(state, "GET", "/v1/labs");
    process.kill(state.pid, "SIGTERM");
    const deadline = Date.now() + 7000;
    while (alive(state.pid) || alive(state.supervisorPid)) {
      if (Date.now() >= deadline) {
        if (alive(state.pid)) {
          process.kill(state.pid, "SIGKILL");
        }
        throw new LaunchError(
          "Backend required SIGKILL; run stop again to verify shutdown and clear state."
        );
      }
      // biome-ignore lint/performance/noAwaitInLoops: Wait for the owned supervisor to stop before clearing state.
      await delay(25);
    }
  }
  await rm(join(directory, "state.json"), { force: true });
  console.log(
    "Backend stopped; state cleared. Saved records and captures retained."
  );
}

async function learnerAction(
  command: string,
  arg: string | undefined,
  state: DriveState
): Promise<CommandWire["action"]> {
  if (command === "say" && arg) {
    const text = await readFile(resolve(arg), "utf8");
    if (!text.trim()) {
      throw new LaunchError("Learner message file is empty.");
    }
    return { kind: "message", text };
  }
  if (command === "answer" && arg) {
    const answer: unknown = JSON.parse(await readFile(resolve(arg), "utf8"));
    if (!Value.Check(AnswerInputSchema, answer)) {
      throw new LaunchError(
        "Answer file must contain AnswerInput JSON (see contract/openapi.json)."
      );
    }
    const pending = (await snapshot(state)).history.find(
      (item) => item.kind === "question" && !item.answer
    );
    if (pending?.kind !== "question") {
      throw new LaunchError("No pending question.");
    }
    return { answer, kind: "answer", question: pending.question.id };
  }
  if (command === "continue") {
    return { kind: "continue" };
  }
  throw new LaunchError(usage);
}

function validatedArgs(
  args: readonly string[]
): readonly [string, string | undefined] {
  const [command, arg, ...extra] = args;
  if (
    !command ||
    extra.length ||
    (!["start", "new", "lesson", "say", "answer", "wait", "show"].includes(
      command
    ) &&
      arg !== undefined)
  ) {
    throw new LaunchError(usage);
  }
  return [command, arg];
}

async function startLesson(
  directory: string,
  state: DriveState,
  arg: string | undefined
): Promise<void> {
  const [course, lesson, extra] = (arg ?? "").split("/");
  if (!(course && lesson) || extra !== undefined) {
    throw new LaunchError(usage);
  }
  const path = `/v1/courses/${encodeURIComponent(course)}/lessons/${encodeURIComponent(lesson)}`;
  const lessonDetail = (await (await request(state, "GET", path)).json()) as {
    courseVersion?: unknown;
  };
  const body = { courseVersion: lessonDetail.courseVersion };
  if (!Value.Check(CourseStartSchema, body)) {
    throw new LaunchError(
      "The backend did not return a current course version."
    );
  }
  const created = (await (
    await request(state, "POST", `${path}/attempt`, body)
  ).json()) as { id: string };
  await saveState(directory, { ...state, sessionId: created.id });
  console.log(
    `Course lesson started: ${course}/${lesson} session=${created.id}`
  );
  console.log(
    `Record: ${join(directory, "learning/courses", course, "lessons", `${created.id}.json`)}`
  );
}

/** Executable substitutions and scratch-root override are offline test seams, never CLI options. */
export async function runLiveDrive(
  args: readonly string[],
  options: { readonly directory?: string; readonly backendModule?: string } = {}
): Promise<void> {
  const directory = options.directory ?? join(root, ".scratch/live-drive");
  const [command, arg] = validatedArgs(args);
  if (command === "start") {
    return start(directory, options.backendModule, arg);
  }
  const state = await loadState(directory);
  if (command === "stop") {
    return stop(directory, state);
  }
  if (!(state && alive(state.pid))) {
    throw new LaunchError("Backend is not running; use just live-drive start.");
  }
  if (command === "new") {
    const mechanics = arg ?? "choice";
    if (mechanics !== "choice" && mechanics !== "recall") {
      throw new LaunchError(usage);
    }
    const created = (await (
      await request(state, "POST", "/v1/learning-sessions", {
        createId: randomUUID(),
        mechanics,
      })
    ).json()) as { id: string };
    await saveState(directory, { ...state, sessionId: created.id });
    console.log(`Session created: ${created.id} mechanics=${mechanics}`);
    console.log(
      `Record: ${join(directory, "learning/lessons", `${created.id}.json`)}`
    );
    return;
  }
  if (command === "lesson") {
    return startLesson(directory, state, arg);
  }
  const path = sessionPath(state);
  if (command === "show") {
    const n = count(arg, 8, 0);
    const view = await snapshot(state);
    console.log(
      `Session ${view.id}: phase=${view.phase} recovery=${view.recovery.kind} revision=${view.revision} items=${view.history.length}`
    );
    for (const item of n === 0 ? [] : view.history.slice(-n)) {
      console.log(brief(item));
    }
    return;
  }
  if (command === "wait") {
    return wait(directory, state, count(arg, 240, 1));
  }
  if (command === "abort") {
    await request(state, "POST", `${path}/abort`);
    console.log("Abort accepted.");
    return;
  }
  const action = await learnerAction(command, arg, state);
  const id = randomUUID();
  console.log(`Submitting ${action.kind}: command=${id}`);
  const receipt = (await (
    await request(state, "POST", `${path}/commands`, { action, id })
  ).json()) as { revision: number; turn: string | null };
  console.log(
    `${action.kind} accepted: command=${id} revision=${receipt.revision} turn=${receipt.turn ?? "none"}`
  );
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await runLiveDrive(process.argv.slice(2));
  } catch (error) {
    console.error(
      error instanceof LaunchError
        ? error.message
        : "live-drive failed; check scratch state and input files."
    );
    process.exitCode = 1;
  }
}
