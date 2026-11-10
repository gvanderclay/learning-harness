import { createHash, randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  Agent,
  type AgentEvent,
  type AgentMessage,
  type BeforeToolCallContext,
  type BeforeToolCallResult,
} from "@earendil-works/pi-agent-core";
import type { AssistantMessageEvent } from "@earendil-works/pi-ai";
import type { LabsWire, StreamEvent } from "@learning-harness/contract";
import {
  type DebugCapture,
  debugCapture,
  debugCaptureDirectory as defaultDebugCaptureDirectory,
  type ModelRuntime,
} from "@learning-harness/models";
import {
  type EmbeddingEngine,
  PdfModelStore,
  PdfSemanticSearch,
} from "@learning-harness/pdf-search";
import {
  loadLearningProbePrompt,
  loadProbePrompt,
  loadTeacherPrompt,
  nodeIdsBefore,
  type PhaseTurn,
  phase,
  probeTurn,
  type TeacherHandoff,
  teacherHandoff,
  teacherTurn,
} from "@learning-harness/phases";
import { isQuestionTool, type Mechanics } from "@learning-harness/questions";
import {
  type CommandId,
  type CommandReceipt,
  type CommitResult,
  type DurableInput,
  openStore,
  type RecordChange,
  type RecordHandle,
  type RecordRecovery,
  RecordSaveError,
  type RecordStore,
  type RecordView,
  recordRecovery,
  type SessionId,
  type TurnId,
} from "@learning-harness/record";
import {
  deniedCheck,
  type FolderSource,
  memoryFolders,
  PdfLibrary,
  type SourceAccess,
  sourceTools,
} from "@learning-harness/sources";
import {
  type CourseReader,
  courseRecordDenial,
  courseTools,
} from "./course.ts";
import { decide } from "./decide.ts";
import { sessionAccessError } from "./errors.ts";
import { Subscriber } from "./feed.ts";
import {
  agentEnd,
  assessmentWire,
  history,
  questionWire,
  snapshot,
} from "./history.ts";
import { labIntroduction, labMaterial } from "./material.ts";
import { pdfTool } from "./pdf.ts";
import { PdfModelAcquisition, type PdfModelBackend } from "./pdf-model.ts";
import {
  agentMessages,
  preparePersistedRequest,
  readGate,
  unsavedCardError,
} from "./request.ts";

// biome-ignore lint/performance/noBarrelFile: session exposes diagnostics through its public boundary.
export { debugSession } from "./debug-timeline.ts";

export class SessionAccessError extends Error {
  readonly reason:
    | "missing-lab"
    | "invalid-lab"
    | "id-reused"
    | "unsupported-record"
    | "corrupt-record"
    | "store-unavailable";

  constructor(reason: SessionAccessError["reason"], options?: ErrorOptions) {
    super(reason, options);
    this.reason = reason;
  }
}

export interface Command {
  readonly action: DurableInput;
  readonly id: CommandId;
}
export type CommandOutcome =
  | {
      readonly kind: "accepted";
      readonly receipt: CommandReceipt;
      readonly replay: boolean;
    }
  | {
      readonly kind: "refused";
      readonly reason:
        | "busy"
        | "pending-question"
        | "already-answered"
        | "unknown-question"
        | "cannot-continue"
        | "id-reused"
        | "teacher-boundary"
        | "lab-already-associated"
        | "not-learning";
    };
export interface SessionView {
  readonly record: RecordView;
  readonly recovery: RecordRecovery;
}

/** Prompts a session composes from. A legacy selected-lab probe has no teacher; a teacher reads
 * the course only through the bounded reader. */
export interface SessionPrompts {
  readonly course?: CourseReader;
  readonly pdf?: {
    readonly library: PdfLibrary;
    readonly semantic: PdfSemanticSearch;
  };
  readonly probe: string;
  /** The learner's allowed folders, read-only; armed for the new-learning prober and teacher. */
  readonly sources?: SourceAccess;
  readonly teacher?: string;
}
export interface SessionFeed {
  close: () => void;
  /** First item is snapshot, then lifecycle initialization, then all events after the atomic cut. */
  readonly events: AsyncIterable<StreamEvent>;
}

export class SessionNotFoundError extends Error {
  constructor(id: string) {
    super(`Session ${id} does not exist.`);
  }
}

const QUESTION_AFTER_CONCLUSION =
  "The probe is already concluded, so no more questions can be posed. Say your closing sentence and end your turn.";

type Outcome = Extract<RecordChange, { kind: "settle" }>["outcome"];

interface Run {
  /** Which agent this run built; set when the run starts. */
  agent: PhaseTurn["kind"] | undefined;
  failure: { readonly error: unknown } | undefined;
  outcome: Outcome;
  readonly savedIds: WeakMap<AgentMessage, string>;
  saves: number;
  readonly stop: AbortController;
  streaming: { readonly id: string; text: string } | undefined;
  readonly turn: TurnId;
}

type Activity =
  | { readonly kind: "idle" }
  | {
      readonly kind: "running";
      readonly run: Run;
      readonly done: Promise<void>;
    }
  | {
      readonly kind: "closed";
      readonly reason: unknown;
      readonly settling: Promise<void>;
    };

const noop = (): undefined => undefined;

class Lane {
  #tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#tail.then(task);
    this.#tail = next.then(noop, noop);
    return next;
  }
}

function outcomeOf(stopReason: string): Outcome {
  switch (stopReason) {
    case "aborted":
      return "aborted";
    case "error":
      return "failed";
    default:
      return "complete";
  }
}

function refusalOf(
  result: Exclude<CommitResult, { kind: "accepted" | "committed" }>
): CommandOutcome {
  return {
    kind: "refused",
    reason: result.kind === "conflict" ? result.reason : "unknown-question",
  };
}

function outcomeAfter(run: Run): Outcome {
  if (run.failure) {
    return "failed";
  }
  return run.stop.signal.aborted ? "aborted" : run.outcome;
}

function nextId(run: Run): string {
  run.saves += 1;
  return `${run.turn}:${run.saves}`;
}

function settledEvents(view: RecordView): StreamEvent[] {
  // teacher_ready is the legacy tracer's terminal signal; new learning continues instead.
  const handoff = view.kind === "learning" ? null : teacherHandoff(view);
  return [
    ...view.questions.flatMap((state): StreamEvent[] =>
      state.kind === "pending"
        ? [{ question: questionWire(state.entry), type: "question" }]
        : []
    ),
    ...(handoff
      ? [
          {
            assessment: assessmentWire(handoff.conclusion.assessment),
            markerId: handoff.markerId,
            type: "teacher_ready" as const,
          },
        ]
      : []),
  ];
}

function executingNodeIds(view: RecordView): readonly string[] {
  const batch = view.entries.findLast((entry) => entry.kind === "assistant");
  return batch ? nodeIdsBefore(view, batch.id) : [];
}

/** Only runtime writer. Public callers never operate RecordHandle or Agent. */
export class Session {
  readonly id: SessionId;
  readonly #record: RecordHandle;
  readonly #prompts: SessionPrompts;
  readonly #models: ModelRuntime;
  readonly #debugCapture: DebugCapture | undefined;
  readonly #shutdown: AbortSignal;
  readonly #onClosed: (session: Session) => void;
  readonly #lane = new Lane();
  readonly #subscribers = new Set<Subscriber>();
  readonly #published = new Map<string, string>();
  #activity: Activity = { kind: "idle" };

  constructor(input: {
    readonly record: RecordHandle;
    readonly prompts: SessionPrompts;
    readonly models: ModelRuntime;
    readonly capture?: DebugCapture;
    readonly onClosed: (session: Session) => void;
    readonly shutdown: AbortSignal;
  }) {
    this.#record = input.record;
    this.#prompts = input.prompts;
    this.#models = input.models;
    this.#debugCapture = input.capture;
    this.#shutdown = input.shutdown;
    this.#onClosed = input.onClosed;
    this.id = input.record.view().id;
    for (const item of history(input.record.view())) {
      this.#published.set(item.id, JSON.stringify(item));
    }
    const { shutdown } = input;
    shutdown.addEventListener("abort", () => this.#end(shutdown.reason), {
      once: true,
    });
  }

  view(): SessionView {
    const record = this.#record.view();
    return {
      record,
      recovery: this.#recovery(record),
    };
  }

  #recovery(record: RecordView): SessionView["recovery"] {
    return this.#activity.kind === "running"
      ? { kind: "none" }
      : recordRecovery(record);
  }

  submit(command: Command): Promise<CommandOutcome> {
    return this.#lane
      .run(() => this.#accept(command))
      .catch((error: unknown) => {
        throw sessionAccessError(error);
      });
  }

  /** Read-only acceptance evidence, serialized after any earlier acceptance/save. */
  commandStatus(
    command: Command
  ): Promise<CommandReceipt | "id-reused" | null> {
    return this.#lane
      .run(() => {
        this.#assertOpen();
        return Promise.resolve(
          this.#record.receipt(command.id, command.action)
        );
      })
      .catch((error: unknown) => {
        throw sessionAccessError(error);
      });
  }

  /** Runs in the acceptance lane, so an abort sent right after a command reaches the run it starts. */
  async abort(): Promise<void> {
    const { settling } = await this.#lane.run(() =>
      Promise.resolve({ settling: this.#stop() })
    );
    await settling;
  }

  watch(): Promise<SessionFeed> {
    return this.#lane.run(() => Promise.resolve(this.#subscribe()));
  }

  teacherHandoff(): TeacherHandoff | null {
    return teacherHandoff(this.#record.view());
  }

  #stop(): Promise<void> {
    const activity = this.#activity;
    switch (activity.kind) {
      case "idle":
        return Promise.resolve();
      case "running":
        activity.run.stop.abort();
        return activity.done;
      case "closed":
        return activity.settling;
      default: {
        const exhaustive: never = activity;
        return exhaustive;
      }
    }
  }

  async #accept(command: Command): Promise<CommandOutcome> {
    this.#assertOpen();
    const decision = decide(
      this.#record.view(),
      this.#activity.kind === "running",
      command,
      this.#record.receipt(command.id, command.action)
    );
    switch (decision.kind) {
      case "replay":
        return decision.outcome;
      case "refuse":
        return { kind: "refused", reason: decision.reason };
      case "accept":
        break;
      default: {
        const exhaustive: never = decision;
        return exhaustive;
      }
    }
    const result = await this.#commit({
      command: command.id,
      input: command.action,
      kind: "input",
      now: Date.now(),
    });
    if (result.kind === "committed") {
      throw new Error("An input change always accepts or refuses.");
    }
    if (result.kind !== "accepted") {
      return refusalOf(result);
    }
    this.#publishHistory();
    if (result.startTurn && this.#activity.kind !== "closed") {
      this.#start(result.startTurn);
    }
    return { kind: "accepted", receipt: result.receipt, replay: false };
  }

  #assertOpen(): void {
    if (this.#activity.kind === "closed") {
      throw this.#activity.reason;
    }
  }

  async #commit(change: RecordChange): Promise<CommitResult> {
    try {
      return await this.#record.commit(change);
    } catch (error) {
      if (error instanceof RecordSaveError) {
        this.#close(error);
      }
      throw error;
    }
  }

  #close(reason: unknown): void {
    if (this.#activity.kind === "closed") {
      return;
    }
    this.#publish({
      message: "Saved state is unavailable. Reconnect to restore history.",
      retryable: true,
      type: "error",
    });
    this.#end(reason);
  }

  #end(reason: unknown): void {
    const activity = this.#activity;
    if (activity.kind === "closed") {
      return;
    }
    let settling = Promise.resolve();
    if (activity.kind === "running") {
      activity.run.stop.abort();
      settling = activity.done;
    }
    this.#activity = { kind: "closed", reason, settling };
    for (const subscriber of [...this.#subscribers]) {
      subscriber.close();
    }
    this.#onClosed(this);
  }

  #publish(event: StreamEvent): void {
    for (const subscriber of this.#subscribers) {
      subscriber.push(event);
    }
  }

  #publishHistory(): void {
    const view = this.#record.view();
    for (const item of history(view)) {
      const json = JSON.stringify(item);
      if (this.#published.get(item.id) !== json) {
        this.#published.set(item.id, json);
        this.#publish({ item, revision: view.revision, type: "message_end" });
      }
    }
  }

  #subscribe(): SessionFeed {
    this.#assertOpen();
    const view = this.view();
    const subscriber = new Subscriber(view.record.revision, (closed) =>
      this.#subscribers.delete(closed)
    );
    this.#subscribers.add(subscriber);
    subscriber.push({ snapshot: snapshot(view), type: "snapshot" });
    if (this.#activity.kind === "running") {
      const { run } = this.#activity;
      subscriber.push({ turnId: run.turn, type: "agent_start" });
      if (run.streaming && run.streaming.text.length > 0) {
        subscriber.push({
          messageId: run.streaming.id,
          mode: "replace",
          text: run.streaming.text,
          turnId: run.turn,
          type: "text_delta",
        });
      }
      return subscriber;
    }
    for (const event of settledEvents(view.record)) {
      subscriber.push(event);
    }
    subscriber.push(agentEnd(view));
    return subscriber;
  }

  #start(turn: TurnId): void {
    const run: Run = {
      agent: undefined,
      failure: undefined,
      outcome: "complete",
      savedIds: new WeakMap(),
      saves: 0,
      stop: new AbortController(),
      streaming: undefined,
      turn,
    };
    this.#publish({ turnId: turn, type: "agent_start" });
    const done = this.#run(run);
    this.#activity = { done, kind: "running", run };
  }

  /** A fresh agent per turn from the saved record: the prober until the saved conclusion, then
   * for new learning a teacher with its own prompt and registry over the same transcript. */
  #turnPlan(run: Run): PhaseTurn {
    const view = this.#record.view();
    const { course, sources, teacher, pdf } = this.#prompts;
    const files = sources
      ? [
          ...sourceTools(sources),
          ...(pdf
            ? [
                pdfTool({
                  access: sources,
                  callIdentity: (rawId) => {
                    const assistant = this.#record
                      .view()
                      .entries.findLast((entry) => entry.kind === "assistant");
                    if (assistant?.kind !== "assistant") {
                      return rawId;
                    }
                    const ordinal = assistant.message.content
                      .filter((block) => block.type === "toolCall")
                      .findIndex((call) => call.id === rawId);
                    return ordinal < 0
                      ? rawId
                      : JSON.stringify([assistant.id, ordinal]);
                  },
                  library: pdf.library,
                  runtime: this.#models,
                  semantic: pdf.semantic,
                  turn: run.turn,
                  ...(this.#debugCapture
                    ? { capture: this.#debugCapture }
                    : {}),
                }),
              ]
            : []),
        ]
      : [];
    if (phase(view).kind !== "probe" && view.kind === "learning" && teacher) {
      const turn = teacherTurn(teacher, view.mechanics, () =>
        executingNodeIds(this.#record.view())
      );
      return {
        ...turn,
        tools: [
          ...turn.tools,
          ...(course ? courseTools(course) : []),
          ...files,
        ],
      };
    }
    return probeTurn(
      this.#prompts.probe,
      view.mechanics,
      (rawToolCallId) => readGate(this.#record.view(), rawToolCallId),
      view.kind === "learning" ? "teacher" : "assessment-only",
      files
    );
  }

  async #run(run: Run): Promise<void> {
    const plan = this.#turnPlan(run);
    run.agent = plan.kind;
    const capture = this.#debugCapture?.run({
      ctx: plan.kind === "probe" ? "prober" : plan.kind,
      turn: run.turn,
    });
    capture?.note("run start");
    const agent = this.#buildAgent(run, plan, capture);
    run.stop.signal.addEventListener("abort", () => agent.abort(), {
      once: true,
    });
    agent.subscribe((event) => this.#onAgentEvent(run, event));
    try {
      await agent.continue();
    } catch (error) {
      if (!run.stop.signal.aborted) {
        run.failure ??= { error };
      }
    }
    capture?.note(`run end (${outcomeAfter(run)})`);
    await this.#settle(run);
  }

  #buildAgent(
    run: Run,
    plan: PhaseTurn,
    capture?: ReturnType<DebugCapture["run"]>
  ): Agent {
    return new Agent({
      beforeToolCall: (context) =>
        Promise.resolve(this.#refuseQuestion(run, context)),
      finishTurn: plan.finishTurn,
      initialState: {
        messages: agentMessages(plan, this.#record.view()),
        model: this.#models.model,
        thinkingLevel: this.#models.thinking,
        tools: [...plan.tools],
      },
      prepareRequest: (current) =>
        preparePersistedRequest({
          committed: this.#record.view(),
          current,
          plan,
          savedIds: run.savedIds,
        }),
      sessionId: this.id,
      streamFn: capture?.stream(this.#models.stream) ?? this.#models.stream,
      toolExecution: "sequential",
    });
  }

  #refuseQuestion(
    run: Run,
    { assistantMessage, toolCall }: BeforeToolCallContext
  ): BeforeToolCallResult | undefined {
    if (!isQuestionTool(toolCall.name)) {
      return;
    }
    const view = this.#record.view();
    // The running prober asks nothing after its own conclusion; only a fresh teacher run asks
    // again, against its own registry.
    if (phase(view).kind !== "probe" && run.agent !== "teacher") {
      return {
        block: true,
        reason: QUESTION_AFTER_CONCLUSION,
        terminate: true,
      };
    }
    const invalid = unsavedCardError(
      view,
      run.savedIds.get(assistantMessage),
      toolCall
    );
    return invalid === undefined ? undefined : { block: true, reason: invalid };
  }

  async #onAgentEvent(run: Run, event: AgentEvent): Promise<void> {
    if (run.failure) {
      return;
    }
    switch (event.type) {
      case "message_start":
        if (event.message.role === "assistant") {
          run.streaming = { id: nextId(run), text: "" };
        }
        return;
      case "message_update":
        this.#progress(run, event.assistantMessageEvent);
        return;
      case "message_end":
        await this.#save(run, event.message);
        return;
      default:
        return;
    }
  }

  #progress(run: Run, event: AssistantMessageEvent): void {
    const { streaming } = run;
    if (!streaming) {
      return;
    }
    if (event.type === "text_delta") {
      streaming.text += event.delta;
      this.#publish({
        messageId: streaming.id,
        mode: "append",
        text: event.delta,
        turnId: run.turn,
        type: "text_delta",
      });
      return;
    }
    if (event.type === "toolcall_start") {
      const block = event.partial.content[event.contentIndex];
      if (block?.type !== "toolCall") {
        return;
      }
      const ordinal = event.partial.content
        .slice(0, event.contentIndex)
        .filter((earlier) => earlier.type === "toolCall").length;
      this.#publish({
        name: block.name,
        occurrence: JSON.stringify([streaming.id, ordinal]),
        turnId: run.turn,
        type: "tool_call_start",
      });
    }
  }

  /** Throwing stops Pi's loop before the next tool runs or the next request starts. */
  async #save(run: Run, message: AgentMessage): Promise<void> {
    if (message.role === "system") {
      return;
    }
    const messageId =
      message.role === "assistant" && run.streaming
        ? run.streaming.id
        : nextId(run);
    try {
      await this.#commit({
        kind: "message-end",
        message,
        messageId,
        turn: run.turn,
      });
    } catch (error) {
      run.failure = { error };
      run.stop.abort();
      throw error;
    }
    if (message.role === "assistant") {
      run.savedIds.set(message, messageId);
      run.streaming = undefined;
      run.outcome = outcomeOf(message.stopReason);
    }
    this.#publishHistory();
  }

  /**
   * The automatic probe-to-teacher handoff: only here, right after the concluding run settled
   * complete, inside the same live run, so it can neither repeat nor happen on reopen. The
   * record consumes its automatic intent atomically; a stop before this point leaves
   * teacher-pending for an explicit Continue.
   */
  async #handOff(run: Run): Promise<boolean> {
    const settled = this.#record.view();
    if (
      run.failure ||
      outcomeAfter(run) !== "complete" ||
      this.#shutdown.aborted ||
      settled.teacherHandoff.kind !== "pending" ||
      !settled.teacherHandoff.automatic
    ) {
      return false;
    }
    let result: CommitResult;
    try {
      result = await this.#commit({ kind: "teacher-handoff", now: Date.now() });
    } catch (error) {
      this.#close(error);
      return true;
    }
    let turn: TurnId | null = null;
    if (result.kind === "accepted") {
      turn = result.startTurn;
    } else if (
      result.kind === "committed" &&
      result.view.turn.kind === "unfinished"
    ) {
      turn = result.view.turn.id;
    }
    if (!turn) {
      return false;
    }
    if (run.stop.signal.aborted || this.#shutdown.aborted || this.#isClosed()) {
      // A stop arrived while the handoff was being saved. Settle the consumed ticket without a
      // request, so reopening offers Continue instead of a turn that silently never ran.
      try {
        await this.#commit({
          kind: "settle",
          now: Date.now(),
          outcome: "aborted",
          turn,
        });
      } catch (error) {
        this.#close(error);
        return true;
      }
      return this.#isClosed();
    }
    this.#publishHistory();
    this.#start(turn);
    return true;
  }

  /** Read through a method: awaits in between can close the session, which narrowing ignores. */
  #isClosed(): boolean {
    return this.#activity.kind === "closed";
  }

  async #settle(run: Run): Promise<void> {
    if (this.#isClosed()) {
      return;
    }
    const outcome = outcomeAfter(run);
    try {
      await this.#commit({
        kind: "settle",
        now: Date.now(),
        outcome,
        turn: run.turn,
      });
      // An abort that arrived while the complete settlement was saving amends it, so the
      // record (and its automatic handoff intent) matches what the learner asked for.
      if (outcome === "complete" && outcomeAfter(run) !== "complete") {
        await this.#commit({
          kind: "settle",
          now: Date.now(),
          outcome: outcomeAfter(run),
          turn: run.turn,
        });
      }
    } catch (error) {
      this.#close(error);
      return;
    }
    // Either await may have let shutdown close the session; closed must stay closed.
    if ((await this.#handOff(run)) || this.#isClosed()) {
      return;
    }
    this.#activity = { kind: "idle" };
    this.#publishHistory();
    if (run.failure) {
      this.#publish({
        message:
          "The tutor could not finish the reply. Your saved input is kept.",
        retryable: false,
        type: "error",
      });
    }
    const view = this.view();
    for (const event of settledEvents(view.record)) {
      this.#publish(event);
    }
    this.#publish(agentEnd(view));
  }
}

/** Resolve existing ancestors too, so a symlink cannot put private captures in the course. */
async function physicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  try {
    return await realpath(absolute);
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "ENOENT")
    ) {
      return absolute;
    }
    const parent = dirname(absolute);
    return parent === absolute
      ? absolute
      : join(await physicalPath(parent), relative(parent, absolute));
  }
}

export class Sessions {
  readonly storeId: string;
  readonly #store: RecordStore;
  readonly #labsDirectory: string;
  readonly #prompt: string;
  readonly #learningPrompt: string;
  readonly #teacherPrompt: string;
  readonly #course: CourseReader;
  readonly #models: ModelRuntime;
  readonly #debugCaptureDirectory: string | undefined;
  /** The learner's app-wide allowed folders and the locations refused inside them. */
  readonly sources: SourceAccess;
  readonly #live = new Map<SessionId, Session>();
  readonly #adopted = new Set<Session>();
  readonly pdfModel: PdfModelAcquisition;
  readonly #pdf: {
    readonly library: PdfLibrary;
    readonly semantic: PdfSemanticSearch;
  };
  readonly #shutdown = new AbortController();
  #closed: Promise<void> | undefined;

  private constructor(input: {
    readonly store: RecordStore;
    readonly storeId: string;
    readonly labsDirectory: string;
    readonly prompt: string;
    readonly learningPrompt: string;
    readonly teacherPrompt: string;
    readonly models: ModelRuntime;
    readonly debugCaptureDirectory?: string;
    readonly sources: SourceAccess;
    readonly pdf: {
      readonly library: PdfLibrary;
      readonly semantic: PdfSemanticSearch;
    };
    readonly pdfModel: PdfModelAcquisition;
  }) {
    this.#store = input.store;
    this.storeId = input.storeId;
    this.#labsDirectory = input.labsDirectory;
    this.#prompt = input.prompt;
    this.#learningPrompt = input.learningPrompt;
    this.#teacherPrompt = input.teacherPrompt;
    this.#models = input.models;
    this.#debugCaptureDirectory = input.debugCaptureDirectory;
    this.sources = input.sources;
    this.#pdf = input.pdf;
    this.pdfModel = input.pdfModel;
    const { store } = input;
    this.#course = {
      list: async () =>
        (await store.list()).map(({ id, spec }) => ({ id, spec })),
      readLab: (lab) => store.readLab(lab),
    };
  }

  static async start(options: {
    readonly labsDirectory: string;
    readonly promptsDirectory: string;
    readonly models: ModelRuntime;
    readonly debugCaptureDirectory?: string;
    /** Explicit trusted paths; offline seams never originate from tutor/native requests. */
    readonly pdf?: {
      readonly storeDirectory: string;
      readonly modelDirectory: string;
      readonly model?: PdfModelBackend;
      readonly embedding?: EmbeddingEngine;
    };
    /** The saved allowed-folder list and app-private locations (credential store, settings).
     * Absent: an unsaved, initially empty list, so the tutor's file tools exist but read nothing. */
    readonly sources?: {
      readonly folders: FolderSource;
      readonly protectedRoots: readonly string[];
    };
  }): Promise<Sessions> {
    const [prompt, learningPrompt, teacherPrompt] = await Promise.all([
      loadProbePrompt(options.promptsDirectory),
      loadLearningProbePrompt(options.promptsDirectory),
      loadTeacherPrompt(options.promptsDirectory),
    ]);
    const labs = await realpath(options.labsDirectory);
    const captureDirectory = options.debugCaptureDirectory
      ? await physicalPath(options.debugCaptureDirectory)
      : undefined;
    if (captureDirectory) {
      const fromCourse = relative(labs, captureDirectory);
      if (
        fromCourse === "" ||
        !(fromCourse === ".." || fromCourse.startsWith(`..${sep}`))
      ) {
        throw new Error(
          "Debug capture directory must be outside the course directory."
        );
      }
    }
    const appSupport = join(
      homedir(),
      "Library/Application Support/dev.learningharness.app"
    );
    const storeDirectory = resolve(
      options.pdf?.storeDirectory ?? join(appSupport, "pdf-store")
    );
    const modelDirectory = resolve(
      options.pdf?.modelDirectory ?? join(appSupport, "pdf-models")
    );
    const privatePaths = await Promise.all(
      [storeDirectory, modelDirectory].map(async (path) => ({
        path,
        physical: await physicalPath(path),
      }))
    );
    const reserved = {
      home: homedir(),
      protectedRoots: [
        join(homedir(), ".pi", "agent"),
        join(homedir(), ".agents"),
      ],
    };
    const deniedDirectory = deniedCheck(reserved);
    for (const { path, physical } of privatePaths) {
      const inside = (root: string, child: string) => {
        const rel = relative(root, child);
        return (
          rel === "" ||
          !(rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep))
        );
      };
      if (
        [path, physical].some(
          (candidate) => inside(labs, candidate) || inside(candidate, labs)
        ) ||
        deniedDirectory(path) ||
        deniedDirectory(physical)
      ) {
        throw new Error(
          "PDF private directories must be outside the course and credential/agent locations."
        );
      }
    }
    const sources: SourceAccess = {
      folders: options.sources?.folders ?? memoryFolders(),
      protection: {
        denied: courseRecordDenial(labs),
        home: homedir(),
        protectedRoots: [
          ...(options.sources?.protectedRoots ?? []),
          defaultDebugCaptureDirectory(),
          ...(captureDirectory ? [captureDirectory] : []),
          storeDirectory,
          modelDirectory,
        ],
      },
    };
    const pdfOptions = {
      modelDirectory,
      protection: sources.protection,
      storeDirectory,
    };
    const pdf = {
      library: new PdfLibrary(pdfOptions),
      semantic: new PdfSemanticSearch({
        ...pdfOptions,
        ...(options.pdf?.embedding ? { embedding: options.pdf.embedding } : {}),
      }),
    };
    const pdfModel = new PdfModelAcquisition(
      options.pdf?.model ??
        new PdfModelStore({
          directory: modelDirectory,
          protection: sources.protection,
        })
    );
    const storeId = createHash("sha256").update(labs).digest("hex");
    const store = await openStore(options.labsDirectory);
    return new Sessions({
      ...(captureDirectory ? { debugCaptureDirectory: captureDirectory } : {}),
      labsDirectory: options.labsDirectory,
      learningPrompt,
      models: options.models,
      pdf,
      pdfModel,
      prompt,
      sources,
      store,
      storeId,
      teacherPrompt,
    });
  }

  async list(): Promise<LabsWire["labs"]> {
    this.#assertOpen();
    try {
      return (await this.#store.list()).map(({ spec, ...lab }) => ({
        ...lab,
        ...labIntroduction(spec, lab.id),
        sessions: [...lab.sessions],
      }));
    } catch (error) {
      throw sessionAccessError(error);
    }
  }

  async listLearning(): Promise<
    Pick<LabsWire, "learningSessions" | "unavailableLearningSessions">
  > {
    this.#assertOpen();
    try {
      const listed = await this.#store.listLearning();
      return { ...listed, learningSessions: [...listed.learningSessions] };
    } catch (error) {
      throw sessionAccessError(error);
    }
  }

  async createLearning(input: {
    readonly mechanics: Mechanics;
    readonly createId: string;
  }): Promise<Session> {
    this.#assertOpen();
    const record = await this.#store
      .createLearning(input)
      .catch((error: unknown) => {
        throw sessionAccessError(error);
      });
    return this.#adopt(record);
  }

  async create(input: {
    readonly lab: string;
    readonly mechanics: Mechanics;
    readonly createId?: string;
  }): Promise<Session> {
    this.#assertOpen();
    const record = await this.#store
      .create({
        createId: input.createId ?? randomUUID(),
        initialMaterial: () => labMaterial(this.#labsDirectory, input.lab),
        lab: input.lab,
        mechanics: input.mechanics,
      })
      .catch((error: unknown) => {
        throw sessionAccessError(error);
      });
    return this.#adopt(record);
  }

  /** Reads and repairs the saved record; never starts a run. A session closed by a failed save is
   * read again from disk. */
  async open(id: SessionId): Promise<Session> {
    this.#assertOpen();
    const live = this.#live.get(id);
    if (live) {
      return live;
    }
    const opened = await this.#store.open(id).catch((error: unknown) => {
      throw sessionAccessError(error);
    });
    if (!opened) {
      throw new SessionNotFoundError(id);
    }
    return this.#adopt(opened.record);
  }

  /** Ends every feed and refuses new work at once, then waits for running turns before releasing
   * the store. */
  close(): Promise<void> {
    this.#closed ??= this.#release();
    return this.#closed;
  }

  async #release(): Promise<void> {
    this.#shutdown.abort(new Error("The session manager is closed."));
    const modelClosed = this.pdfModel.close();
    try {
      await Promise.allSettled(
        [...this.#adopted].map((session) => session.abort())
      );
    } finally {
      try {
        await modelClosed;
      } finally {
        try {
          await this.#pdf.semantic.dispose();
        } finally {
          await this.#store.close();
        }
      }
    }
  }

  #assertOpen(): void {
    if (this.#shutdown.signal.aborted) {
      throw this.#shutdown.signal.reason;
    }
  }

  #adopt(record: RecordHandle): Session {
    this.#assertOpen();
    const { id } = record.view();
    const live = this.#live.get(id);
    if (live) {
      return live;
    }
    const capture = debugCapture(this.#debugCaptureDirectory, id);
    const session = new Session({
      ...(capture ? { capture } : {}),
      models: this.#models,
      onClosed: (closed) => {
        if (this.#live.get(id) === closed) {
          this.#live.delete(id);
        }
      },
      prompts:
        record.view().kind === "learning"
          ? {
              course: this.#course,
              pdf: this.#pdf,
              probe: this.#learningPrompt,
              sources: this.sources,
              teacher: this.#teacherPrompt,
            }
          : { probe: this.#prompt },
      record,
      shutdown: this.#shutdown.signal,
    });
    this.#live.set(id, session);
    this.#adopted.add(session);
    return session;
  }
}
