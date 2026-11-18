import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as backoff } from "node:timers/promises";
import {
  Agent,
  type AgentEvent,
  type AgentMessage,
  type AgentTurnDecision,
  type BeforeToolCallContext,
  type BeforeToolCallResult,
} from "@earendil-works/pi-agent-core";
import {
  type AssistantMessage,
  type AssistantMessageEvent,
  isRetryableAssistantError,
  retryDelayMs,
} from "@earendil-works/pi-ai";
import type {
  CourseAttemptResultWire,
  CourseLessonWire,
  CourseListWire,
  CoursePageWire,
  LabsWire,
  StreamEvent,
} from "@learning-harness/contract";
import {
  LessonMaterialError,
  withBuildLock,
} from "@learning-harness/course-builder";
import {
  type DebugCapture,
  debugCapture,
  endClaudeCodeProcesses,
  type ModelRuntime,
  type ModelSettings,
  ModelSettingsError,
  providerRetryPolicy,
  type TaskRuntimes,
} from "@learning-harness/models";
import { PdfModelStore, PdfSemanticSearch } from "@learning-harness/pdf-search";
import {
  loadLearningProbePrompt,
  loadPracticePrompt,
  loadProberV2Prompt,
  loadSourceGroundedProbePrompt,
  loadTeacherPrompt,
  nodeIdsBefore,
  type PhaseTurn,
  phase,
  proberV2Tools,
  probeTurn,
  sourceGroundedProbeTurn,
  type TeacherHandoff,
  teacherHandoff,
  teacherTurn,
} from "@learning-harness/phases";
import { isQuestionTool, type Mechanics } from "@learning-harness/questions";
import {
  attemptCreateId,
  type CommandId,
  type CommandReceipt,
  type CommitResult,
  type CourseRemovalAction,
  CourseRemovalError,
  type CourseRemovalFault,
  type CourseRemovalPlan,
  currentTarget,
  type DurableInput,
  learningSessionIdFor,
  openStore,
  preparedTarget,
  questionRefusal,
  RecordAccessError,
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
  PdfLibrary,
  type SourceAccess,
  sourceTools,
} from "@learning-harness/sources";
import type { WebClient } from "@learning-harness/web";
import { type ArchiveReader, archiveTools } from "./archive.ts";
import { ensureCompacted } from "./compaction.ts";
import { type CourseReader, courseTools } from "./course.ts";
import {
  courseAttemptResult,
  courseOutcomeEvidence,
} from "./course-outcome-evidence.ts";
import { courseEvidenceTurn } from "./course-tutor-evidence.ts";
import { CourseCatalog, CourseLessonBoundError } from "./courses.ts";
import { decide } from "./decide.ts";
import { sessionAccessError } from "./errors.ts";
import { Subscriber } from "./feed.ts";
import {
  agentEnd,
  history as publicHistory,
  questionWire,
  snapshot,
} from "./history.ts";
import { labIntroduction } from "./material.ts";
import { pdfTool } from "./pdf.ts";
import { PdfModelAcquisition } from "./pdf-model.ts";
import { practiceTurn } from "./practice.ts";
import { probeFinishTool } from "./probe-finish-tool.ts";
import {
  probeCheckTool,
  probeGapTool,
  probePrepareTool,
} from "./probe-tools.ts";
import {
  agentMessages,
  preparePersistedRequest,
  readGate,
  unsavedCardError,
} from "./request.ts";
import { NUDGES_PER_RUN, nudgeText, stallOf } from "./stall.ts";
import { sessionStateTool } from "./state-tool.ts";
import { type SessionStorageOptions, sessionStorage } from "./storage.ts";
import { visualTool } from "./visual.ts";
import { webTools } from "./web.ts";

// biome-ignore lint/performance/noBarrelFile: session exposes diagnostics through its public boundary.
export { LessonMaterialError } from "@learning-harness/course-builder";
export { CourseRemovalError } from "@learning-harness/record";
export { CourseLessonBoundError } from "./courses.ts";
export { debugSession } from "./debug-timeline.ts";

export class SessionAccessError extends Error {
  readonly reason:
    | "missing-lab"
    | "course-attempt"
    | "attempt-busy"
    | "finished-attempt"
    | "stale-attempt"
    | "stale-build"
    | "stale-course"
    | "claim-not-available"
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
        | "finished-attempt"
        | "stale-attempt"
        | "pending-question"
        | "already-answered"
        | "unknown-question"
        | "cannot-continue"
        | "id-reused"
        | "lab-already-associated"
        | "practice-material-fixed"
        | "steer-not-queued";
    };
export interface SessionView {
  readonly record: RecordView;
  readonly recovery: RecordRecovery;
}

/** Prompts and resources a session composes from. The teacher reads the course only through the
 * bounded reader. */
export interface SessionPrompts {
  readonly archive?: ArchiveReader & {
    readonly save: (
      url: string,
      page: import("@learning-harness/web").WebPage
    ) => Promise<void>;
  };
  readonly course: CourseReader;
  readonly courseLesson?: string;
  readonly pdf: {
    readonly library: PdfLibrary;
    readonly semantic: PdfSemanticSearch;
  };
  readonly practice?: string;
  readonly probe: string;
  readonly probeEvidence?: string;
  /** New-policy prober prompt with the approved source-preparation and check additions. */
  readonly probeSourceGrounded: string;
  readonly probeV2?: string;
  /** The learner's allowed folders, read-only; armed for the prober and the teacher. */
  readonly sources: SourceAccess;
  readonly teacher: string;
  readonly teacherPartial?: string;
  readonly web?: WebClient | null;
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
  /** Hidden nudges this run has saved, and whether one answered a reply with text (stall.ts). */
  nudges: number;
  outcome: Outcome;
  proseNudged: boolean;
  retries: number;
  retry: AssistantMessage | undefined;
  readonly savedIds: WeakMap<AgentMessage, string>;
  saves: number;
  readonly stop: AbortController;
  streaming: { readonly id: string; text: string } | undefined;
  readonly tools: Map<string, string>;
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
  #pending = 0;

  get busy(): boolean {
    return this.#pending > 0;
  }

  run<T>(task: () => Promise<T>): Promise<T> {
    this.#pending += 1;
    const next = this.#tail.then(task).finally(() => {
      this.#pending -= 1;
    });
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

function savedAssistant(
  run: Run,
  message: AssistantMessage,
  messageId: string
): void {
  run.savedIds.set(message, messageId);
  run.streaming = undefined;
  run.outcome = outcomeOf(message.stopReason);
  if (message.stopReason !== "error" && message.stopReason !== "aborted") {
    run.retries = 0;
  }
}

function nextId(run: Run): string {
  run.saves += 1;
  return `${run.turn}:${run.saves}`;
}

function settledEvents(view: RecordView): StreamEvent[] {
  return view.questions.flatMap((state): StreamEvent[] =>
    state.kind === "pending"
      ? [{ question: questionWire(state.entry), type: "question" }]
      : []
  );
}

function coursePromptSuffix(prompts: SessionPrompts, view: RecordView): string {
  return view.lesson ? `\n\n${prompts.courseLesson ?? ""}` : "";
}
function proberPrompt(prompts: SessionPrompts, view: RecordView): string {
  if (view.contextLayout === "event-anchored") {
    if (!prompts.probeV2) {
      throw new Error("Event-anchored prober prompt is unavailable.");
    }
    return prompts.probeV2;
  }
  return view.probeConclusionPolicy
    ? (prompts.probeEvidence ?? prompts.probeSourceGrounded)
    : prompts.probeSourceGrounded;
}
function stampedProber(view: RecordView, agent: PhaseTurn["kind"]): boolean {
  return agent === "probe" && view.contextLayout === "event-anchored";
}
function offerPreparedRoster(view: RecordView, v2: boolean): boolean {
  return v2 || preparedTarget(view.entries);
}
function proberText(turn: PhaseTurn, view: RecordView): PhaseTurn {
  return stampedProber(view, turn.kind)
    ? {
        ...turn,
        tools: proberV2Tools(
          turn.tools,
          view.mechanics,
          view.courseEvidencePolicy !== undefined
        ),
      }
    : turn;
}
function planningPrompt(prompts: SessionPrompts, view: RecordView): string {
  return view.phaseEvents.some(
    (event) => (event.completion?.limits.length ?? 0) > 0
  )
    ? (prompts.teacherPartial ?? prompts.teacher)
    : prompts.teacher;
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
  readonly #models: ModelRuntime | (() => Promise<TaskRuntimes>);
  readonly #debugCapture: DebugCapture | undefined;
  readonly #shutdown: AbortSignal;
  readonly #onClosed: (session: Session) => void;
  readonly #onShutdown: () => void;
  readonly #lane = new Lane();
  readonly #subscribers = new Set<Subscriber>();
  readonly #published = new Map<string, string>();
  #activity: Activity = { kind: "idle" };
  #deleting = false;
  #courseReserved = false;
  #publishedSteers: string;

  constructor(input: {
    readonly record: RecordHandle;
    readonly prompts: SessionPrompts;
    readonly models: ModelRuntime | (() => Promise<TaskRuntimes>);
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
    this.#publishedSteers = JSON.stringify(
      input.record.view().queuedSteers.map(({ id, text }) => ({ id, text }))
    );
    for (const item of publicHistory(input.record.view())) {
      this.#published.set(item.id, JSON.stringify(item));
    }
    const { shutdown } = input;
    this.#onShutdown = () => this.#end(shutdown.reason);
    shutdown.addEventListener("abort", this.#onShutdown, { once: true });
  }

  view(): SessionView {
    const record = this.#record.view();
    return {
      record,
      recovery: this.#recovery(record),
    };
  }

  #recovery(record: RecordView): SessionView["recovery"] {
    return this.#activity.kind === "running" || record.courseAttempt?.seal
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

  /** Shares the acceptance lane with answers, Continue, and messages. No wait for
   * an active turn: the displayed revision cannot authorize its future output. */
  finishCourse(
    expectedRevision: number,
    history: readonly RecordView[]
  ): Promise<CourseAttemptResultWire> {
    return this.#lane
      .run(async () => {
        this.#assertOpen();
        if (this.#activity.kind === "running") {
          throw new SessionAccessError("attempt-busy");
        }
        const view = this.#record.view();
        const attempt = view.courseAttempt;
        if (
          !attempt ||
          view.revision !== expectedRevision ||
          view.turn.kind === "unfinished"
        ) {
          throw new SessionAccessError("stale-attempt");
        }
        if (attempt.seal) {
          throw new SessionAccessError("finished-attempt");
        }
        const result = courseAttemptResult(
          view,
          attempt.number,
          history,
          Date.now()
        );
        const change = await this.#commit({
          kind: "finish-course",
          seal: { expectedRevision, result, version: 1 },
        });
        const finished =
          change.kind === "committed" &&
          change.view.courseAttempt?.seal?.result;
        if (!finished) {
          throw new SessionAccessError("stale-attempt");
        }
        this.#publish(agentEnd(this.view()));
        return finished;
      })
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
    await endClaudeCodeProcesses(this.id);
  }

  /** Gate commands in the acceptance lane before aborting, so no new turn can sneak in
   * between abort settlement and removal. Failure leaves a readable, stopped session. */
  async delete(remove: () => Promise<boolean>): Promise<void> {
    await this.#lane.run(() => {
      this.#assertOpen();
      this.#deleting = true;
      return Promise.resolve();
    });
    try {
      await this.abort();
      if (!(await remove())) {
        throw new SessionNotFoundError(this.id);
      }
      this.#publish({ type: "session_deleted" });
      this.#end(new SessionNotFoundError(this.id));
    } catch (error) {
      // Removal may have retired the record handle; reconnect must read disk again.
      this.#end(error);
      throw error;
    } finally {
      this.#deleting = false;
    }
  }

  /** Refuse busy rather than stopping a tutor/acceptance lane to force deletion. */
  reserveCourseRemoval(): (result: "intact" | "removed" | "uncertain") => void {
    if (
      this.#lane.busy ||
      this.#activity.kind !== "idle" ||
      this.#deleting ||
      this.#courseReserved
    ) {
      throw new CourseRemovalError("course-busy");
    }
    this.#courseReserved = true;
    return (result) => {
      if (result === "removed") {
        this.#publish({ type: "session_deleted" });
        this.#end(new SessionNotFoundError(this.id));
      } else if (result === "uncertain") {
        this.#close(new CourseRemovalError("course-recovery"));
      }
      this.#courseReserved = false;
    };
  }

  watch(): Promise<SessionFeed> {
    return this.#lane.run(() => Promise.resolve(this.#subscribe()));
  }

  teacherHandoff(): TeacherHandoff | null {
    return teacherHandoff(this.#record.view());
  }

  #stop(): Promise<void> {
    endClaudeCodeProcesses(this.id).catch(noop);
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
    const view = this.#record.view();
    const decision = decide(
      view,
      this.#activity.kind === "running",
      command,
      this.#record.receipt(command.id, command.action)
    );
    if (decision.kind === "replay") {
      return decision.outcome;
    }
    if (view.courseAttempt?.seal) {
      return { kind: "refused", reason: "finished-attempt" };
    }
    switch (decision.kind) {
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
      queue:
        this.#activity.kind === "running" && command.action.kind === "message",
    });
    if (result.kind === "committed") {
      throw new Error("An input change always accepts or refuses.");
    }
    if (result.kind !== "accepted") {
      return refusalOf(result);
    }
    this.#publishHistory();
    this.#publishSteers();
    if (result.startTurn && this.#activity.kind !== "closed") {
      this.#start(result.startTurn);
    } else if (this.#activity.kind === "idle") {
      this.#publish(agentEnd(this.view()));
    }
    return { kind: "accepted", receipt: result.receipt, replay: false };
  }

  #assertOpen(): void {
    // biome-ignore lint/suspicious/noUnnecessaryConditions: the acceptance-lane callback sets this flag before awaiting abort/removal (delete.test.ts exercises the interleaving).
    if (this.#deleting) {
      throw new SessionNotFoundError(this.id);
    }
    if (this.#activity.kind === "closed") {
      throw this.#activity.reason;
    }
    // biome-ignore lint/suspicious/noUnnecessaryConditions: Sessions reserves this handle across awaits; a queued command can observe it (course-removal.test.ts).
    if (this.#courseReserved) {
      throw new CourseRemovalError("course-busy");
    }
  }

  /**
   * A learner may queue or dismiss a steer while the summary is being written (decisions.md §35).
   * Those writes advance the record revision but leave the transcript and checkpoints the summary
   * covered unchanged; entries are append-only, so equal length and tail mean equal content. Only
   * then does the checkpoint take the current revision; any other change keeps the stale guard.
   */
  #rebaseCompaction(
    change: RecordChange,
    summarized: RecordView
  ): RecordChange {
    if (change.kind !== "compaction") {
      return change;
    }
    const now = this.#record.view();
    const unchanged =
      now.entries.length === summarized.entries.length &&
      now.entries.at(-1)?.id === summarized.entries.at(-1)?.id &&
      (now.compactions?.length ?? 0) === (summarized.compactions?.length ?? 0);
    return unchanged ? { ...change, revision: now.revision } : change;
  }

  async #commit(change: RecordChange): Promise<CommitResult> {
    try {
      return await this.#record.commit(change);
    } catch (error) {
      if (
        error instanceof RecordSaveError ||
        (error instanceof RecordAccessError && error.reason === "stale-attempt")
      ) {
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
    endClaudeCodeProcesses(this.id).catch(noop);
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
    this.#shutdown.removeEventListener("abort", this.#onShutdown);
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
    for (const item of publicHistory(view)) {
      const json = JSON.stringify(item);
      if (this.#published.get(item.id) !== json) {
        this.#published.set(item.id, json);
        this.#publish({ item, revision: view.revision, type: "message_end" });
      }
    }
  }

  #publishSteers(): void {
    const view = this.#record.view();
    const steers = view.queuedSteers.map(({ id, text }) => ({ id, text }));
    const json = JSON.stringify(steers);
    if (json === this.#publishedSteers) {
      return;
    }
    this.#publishedSteers = json;
    this.#publish({ revision: view.revision, steers, type: "queued_steers" });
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
      for (const [occurrence, name] of run.tools) {
        subscriber.push({
          name,
          occurrence,
          turnId: run.turn,
          type: "tool_call_start",
        });
      }
      return subscriber;
    }
    if (!view.record.courseAttempt?.seal) {
      for (const event of settledEvents(view.record)) {
        subscriber.push(event);
      }
    }
    subscriber.push(agentEnd(view));
    return subscriber;
  }

  #start(turn: TurnId): void {
    const run: Run = {
      agent: undefined,
      failure: undefined,
      nudges: 0,
      outcome: "complete",
      proseNudged: false,
      retries: 0,
      retry: undefined,
      savedIds: new WeakMap(),
      saves: 0,
      stop: new AbortController(),
      streaming: undefined,
      tools: new Map(),
      turn,
    };
    this.#publish({ turnId: turn, type: "agent_start" });
    const done = this.#run(run);
    this.#activity = { done, kind: "running", run };
  }

  #archiveAndWebTools(view: RecordView, run: Run) {
    return [
      ...(view.lesson && this.#prompts.archive
        ? archiveTools(this.#prompts.archive)
        : []),
      ...webTools(
        this.#prompts.web,
        view.lesson && this.#prompts.archive
          ? {
              failed: (error) =>
                this.#debugCapture
                  ?.run({ ctx: "web-archive", turn: run.turn })
                  .note(
                    `Archive write failed: ${error instanceof Error ? error.message : String(error)}`
                  ),
              save: this.#prompts.archive.save,
            }
          : undefined
      ),
    ];
  }

  /** Rebuild from saved state before every request. Layout-stamped probers keep a stable
   * prepared roster; historical source-grounded sessions still hide it until acceptance. */
  #planFor(view: RecordView, run: Run, models: TaskRuntimes): PhaseTurn {
    const { course, sources, pdf } = this.#prompts;
    // A run keeps the agent it started with: after probe_done saves, the closing request in
    // the same run still speaks as the prober; only the next run becomes the teacher.
    const agent =
      run.agent ?? (phase(view).kind === "probe" ? "probe" : "teacher");
    const v2 = stampedProber(view, agent);
    const discoveredPdfPaths =
      agent === "probe" && view.probePolicy === "source-grounded";
    const files = [
      ...sourceTools(sources, v2),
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
          return ordinal < 0 ? rawId : JSON.stringify([assistant.id, ordinal]);
        },
        library: pdf.library,
        runtime: models.reading,
        semantic: pdf.semantic,
        turn: run.turn,
        ...(discoveredPdfPaths ? { discoveredPaths: true } : {}),
        ...(this.#debugCapture ? { capture: this.#debugCapture } : {}),
      }),
      ...this.#archiveAndWebTools(view, run),
    ];
    if (view.practice) {
      if (!this.#prompts.practice) {
        throw new Error("Practice prompt is unavailable.");
      }
      return practiceTurn(
        this.#prompts.practice,
        () => this.#record.view(),
        files
      );
    }
    // B4: a stamped learning session can re-read its saved state in any phase; practice never
    // gets the stamp, and an unstamped session keeps today's declarations exactly.
    const state =
      view.contextLayout === "event-anchored"
        ? [sessionStateTool(() => this.#record.view())]
        : [];
    if (agent === "teacher") {
      const partialTeacher =
        planningPrompt(this.#prompts, view) +
        coursePromptSuffix(this.#prompts, view);
      const turn = courseEvidenceTurn(
        teacherTurn(
          partialTeacher,
          view.mechanics,
          () => executingNodeIds(this.#record.view()),
          view.courseEvidencePolicy !== undefined
        ),
        view,
        () => this.#record.view()
      );
      return {
        ...turn,
        tools: [
          ...turn.tools,
          ...courseTools(course),
          ...files,
          visualTool({
            runtime: models.reading,
            turn: run.turn,
            ...(this.#debugCapture ? { capture: this.#debugCapture } : {}),
          }),
          ...state,
        ],
      };
    }
    const gate = (rawToolCallId: string) =>
      readGate(this.#record.view(), rawToolCallId);
    if (view.probePolicy === "source-grounded") {
      const offerPrepared = offerPreparedRoster(view, v2);
      const context = {
        access: sources,
        runtime: models.checker,
        turn: run.turn,
        view: () => this.#record.view(),
        ...(this.#debugCapture ? { capture: this.#debugCapture } : {}),
      };
      const prepare = [
        probePrepareTool(context),
        probeGapTool(context),
        ...(offerPrepared ? [probeCheckTool(context)] : []),
        ...(offerPrepared && view.probeConclusionPolicy
          ? [probeFinishTool()]
          : []),
      ];
      const turn = sourceGroundedProbeTurn(
        proberPrompt(this.#prompts, view) +
          coursePromptSuffix(this.#prompts, view),
        view.mechanics,
        gate,
        prepare,
        [...files, ...state],
        offerPrepared,
        view.probeConclusionPolicy !== undefined,
        view.courseEvidencePolicy !== undefined
      );
      return courseEvidenceTurn(proberText(turn, view), view, () =>
        this.#record.view()
      );
    }
    return probeTurn(this.#prompts.probe, view.mechanics, gate, [
      ...files,
      ...state,
    ]);
  }

  async #run(run: Run): Promise<void> {
    let capture: ReturnType<DebugCapture["run"]> | undefined;
    try {
      const models =
        typeof this.#models === "function"
          ? await this.#models()
          : {
              checker: this.#models,
              reading: this.#models,
              tutor: this.#models,
            };
      run.stop.signal.throwIfAborted();
      const plan = this.#planFor(this.#record.view(), run, models);
      run.agent = plan.kind;
      capture = this.#debugCapture?.run({
        ctx: plan.kind === "probe" ? "prober" : plan.kind,
        turn: run.turn,
      });
      capture?.note("run start");
      const agent = this.#buildAgent(run, plan, models, capture);
      run.stop.signal.addEventListener("abort", () => agent.abort(), {
        once: true,
      });
      agent.subscribe((event) => this.#onAgentEvent(run, event));
      await this.#deliverSteers(run, agent);
      // Pi coding-agent 1.5.2 agent-session.js:1509–1527,3192–3225 retries a
      // failed request after removing it from context. Its :837–846 resets the
      // counter on success. Our append-only record has no context-edit entries,
      // so transient attempts are not committed as tutor replies (decision §50).
      while (
        !(run.stop.signal.aborted || this.#shutdown.aborted || this.#isClosed())
      ) {
        run.outcome = "complete";
        // biome-ignore lint/performance/noAwaitInLoops: each provider retry follows the completed previous attempt.
        await agent.continue();
        const failed = run.retry;
        run.retry = undefined;
        if (!failed || run.failure || run.stop.signal.aborted) {
          break;
        }
        agent.state.messages = agent.state.messages.filter(
          (message) => message !== failed
        );
        run.retries += 1;
        capture?.note(`provider retry scheduled (${run.retries}/3)`);
        await backoff(
          retryDelayMs(providerRetryPolicy(models.tutor), run.retries),
          undefined,
          { signal: run.stop.signal }
        );
        // Input queued while backing off remains durable and enters at this boundary.
        await this.#deliverSteers(run, agent);
      }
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
    models: TaskRuntimes,
    capture?: ReturnType<DebugCapture["run"]>
  ): Agent {
    const agent = new Agent({
      beforeToolCall: (context) =>
        Promise.resolve(this.#refuseQuestion(run, context)),
      finishTurn: async (
        turn,
        signal
      ): Promise<AgentTurnDecision | undefined> => {
        if (
          turn.message.stopReason === "error" ||
          turn.message.stopReason === "aborted"
        ) {
          return;
        }
        const decision = await plan.finishTurn(turn, signal);
        if (decision?.action === "end" || run.outcome !== "complete") {
          return decision ?? undefined;
        }
        if (await this.#deliverSteers(run, agent)) {
          return;
        }
        return decision ?? (await this.#nudge(run, turn.message, capture));
      },
      initialState: {
        messages: agentMessages(plan, this.#record.view()),
        model: models.tutor.model,
        thinkingLevel: models.tutor.thinking,
        tools: [...plan.tools],
      },
      prepareRequest: async (current) => {
        const prepare = () =>
          preparePersistedRequest({
            committed: this.#record.view(),
            current,
            plan: (view) => this.#planFor(view, run, models),
            savedIds: run.savedIds,
          });
        const prepared = prepare();
        const summarized = this.#record.view();
        await ensureCompacted({
          commit: (change) =>
            this.#lane.run(() =>
              this.#commit(this.#rebaseCompaction(change, summarized))
            ),
          messages: prepared.context.messages,
          project: prepared.project,
          requestTailTokens: prepared.requestTailTokens,
          runtime: models.tutor,
          signal: run.stop.signal,
          turn: run.turn,
          view: summarized,
          ...(this.#debugCapture ? { capture: this.#debugCapture } : {}),
        });
        run.stop.signal.throwIfAborted();
        return this.#record.view().revision === summarized.revision
          ? prepared
          : prepare();
      },
      sessionId: this.id,
      steeringMode: "all",
      streamFn: capture?.stream(models.tutor.stream) ?? models.tutor.stream,
      toolExecution: "sequential",
    });
    return agent;
  }

  /** The question stopper wins. A durable queue, not Pi's disposable vehicle, owns undelivered input. */
  #deliverSteers(run: Run, agent: Agent): Promise<boolean> {
    return this.#lane.run(async () => {
      if (
        run.stop.signal.aborted ||
        this.#shutdown.aborted ||
        this.#isClosed()
      ) {
        return false;
      }
      const queued = this.#record.view().queuedSteers;
      if (
        !queued.length ||
        this.#record.view().questions.some((state) => state.kind === "pending")
      ) {
        return false;
      }
      await this.#commit({
        kind: "deliver-steers",
        now: Date.now(),
        turn: run.turn,
      });
      for (const steer of queued) {
        const message: AgentMessage = {
          content: steer.text,
          role: "user",
          timestamp: steer.timestamp,
        };
        run.savedIds.set(message, steer.id);
        agent.steer(message);
      }
      this.#publishHistory();
      this.#publishSteers();
      return true;
    });
  }

  /**
   * A completed reply that stalls its turn (stall.ts) gets a hidden nudge saved after it, and the
   * same run asks again; the request rebuilt from the record ends at the nudge. The budget keeps a
   * model that keeps stalling from looping; exhaustion saves explicit Try again recovery.
   */
  async #nudge(
    run: Run,
    message: AssistantMessage,
    capture?: ReturnType<DebugCapture["run"]>
  ): Promise<AgentTurnDecision | undefined> {
    if (
      run.failure ||
      run.stop.signal.aborted ||
      this.#shutdown.aborted ||
      this.#isClosed() ||
      run.agent === undefined ||
      run.agent === "practice"
    ) {
      return;
    }
    const view = this.#record.view();
    const reply = view.entries.at(-1);
    if (reply?.kind !== "assistant" || run.savedIds.get(message) !== reply.id) {
      return;
    }
    const stall = stallOf(run.agent, view);
    if (!stall) {
      return;
    }
    if (run.nudges >= NUDGES_PER_RUN || (!stall.silent && run.proseNudged)) {
      run.outcome = "stalled";
      return;
    }
    run.nudges += 1;
    run.proseNudged ||= !stall.silent;
    capture?.note(`nudge (${stall.reason})`);
    try {
      await this.#commit({
        kind: "nudge",
        messageId: nextId(run),
        now: Date.now(),
        reason: stall.reason,
        text: nudgeText(view, stall.reason, run.nudges === NUDGES_PER_RUN),
        turn: run.turn,
      });
    } catch (error) {
      run.failure = { error };
      run.stop.abort();
      throw error;
    }
    return { action: "continue" };
  }

  #refuseQuestion(
    run: Run,
    { assistantMessage, toolCall }: BeforeToolCallContext
  ): BeforeToolCallResult | undefined {
    const view = this.#record.view();
    if (
      run.agent === "probe" &&
      stampedProber(view, run.agent) &&
      phase(view).kind === "probe" &&
      !preparedTarget(view.entries) &&
      [
        "probe",
        "recall",
        "probe_question_check",
        "probe_finish_choice",
        "probe_done",
      ].includes(toolCall.name)
    ) {
      return {
        block: true,
        reason: `No diagnostic brief is accepted for target revision ${currentTarget(view.entries).revision}. Commit one with probe_prepare first.`,
      };
    }
    if (!isQuestionTool(toolCall.name)) {
      return;
    }
    // The running prober asks nothing after its own conclusion; only a fresh teacher run asks
    // again, against its own registry.
    if (phase(view).kind !== "probe" && run.agent !== "teacher") {
      return {
        block: true,
        reason: QUESTION_AFTER_CONCLUSION,
        terminate: true,
      };
    }
    const assistantId = run.savedIds.get(assistantMessage);
    if (view.probePolicy === "source-grounded") {
      if (assistantId === undefined) {
        return {
          block: true,
          reason:
            "The running assistant message is not saved yet. End the turn and retry after it is saved.",
        };
      }
      const refusal = questionRefusal(view, assistantId, toolCall);
      if (refusal !== undefined) {
        return { block: true, reason: refusal };
      }
    }
    const invalid = unsavedCardError(view, assistantId, toolCall);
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
      const occurrence = JSON.stringify([streaming.id, ordinal]);
      run.tools.set(occurrence, block.name);
      this.#publish({
        name: block.name,
        occurrence,
        turnId: run.turn,
        type: "tool_call_start",
      });
    }
  }

  /** A retryable payload runs no tools and is never published as a saved tutor reply. */
  #deferRetry(run: Run, message: AgentMessage): boolean {
    if (
      message.role === "assistant" &&
      isRetryableAssistantError(message) &&
      run.retries < 3 &&
      !run.stop.signal.aborted
    ) {
      run.outcome = "failed";
      run.retry = message;
      // Replace any partial streamed prose, and complete starts from unexecuted calls.
      if (run.streaming) {
        this.#publish({
          messageId: run.streaming.id,
          mode: "replace",
          text: "",
          turnId: run.turn,
          type: "text_delta",
        });
      }
      for (const occurrence of run.tools.keys()) {
        const [assistantId, ordinal] = JSON.parse(occurrence) as [
          string,
          number,
        ];
        this.#finishTool(run, { assistantId, ordinal }, assistantId, true);
      }
      run.streaming = undefined;
      return true;
    }
    return false;
  }

  /** Throwing stops Pi's loop before the next tool runs or the next request starts. */
  async #save(run: Run, message: AgentMessage): Promise<void> {
    if (message.role === "system" || run.savedIds.has(message)) {
      return;
    }
    if (this.#deferRetry(run, message)) {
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
      savedAssistant(run, message, messageId);
    }
    if (message.role === "toolResult") {
      const view = this.#record.view();
      const entry = view.entries.find(
        (candidate) => candidate.id === messageId
      );
      if (entry?.kind === "tool") {
        this.#finishTool(run, entry.source, messageId, entry.message.isError);
      } else {
        // Question placeholders are deliberately not transcript results: the committed
        // pending card owns the answer. Their runtime completion still ends live work.
        const assistant = view.entries.findLast(
          (candidate) => candidate.kind === "assistant"
        );
        if (assistant?.kind === "assistant") {
          const ordinal = assistant.message.content
            .filter((block) => block.type === "toolCall")
            .findIndex((call) => call.id === message.toolCallId);
          if (ordinal >= 0) {
            this.#finishTool(
              run,
              { assistantId: assistant.id, ordinal },
              messageId,
              message.isError
            );
          }
        }
      }
    }
    this.#publishHistory();
  }

  #finishTool(
    run: Run,
    source: { readonly assistantId: string; readonly ordinal: number },
    messageId: string,
    failed: boolean
  ): void {
    const occurrence = JSON.stringify([source.assistantId, source.ordinal]);
    if (!run.tools.delete(occurrence)) {
      return;
    }
    this.#publish({
      failed,
      messageId,
      occurrence,
      turnId: run.turn,
      type: "tool_call_end",
    });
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
      // An abort that arrived while the complete/stalled settlement was saving amends it, so the
      // record (and its automatic handoff intent) matches what the learner asked for.
      if (
        (outcome === "complete" || outcome === "stalled") &&
        outcomeAfter(run) !== outcome
      ) {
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
    // Settlement saves interrupted results for streamed calls never executed after Abort.
    // Publish those completions before history so clients do not finish a sibling twice.
    for (const entry of this.#record.view().entries) {
      if (entry.kind === "tool" && entry.turn === run.turn) {
        this.#finishTool(run, entry.source, entry.id, entry.message.isError);
      }
    }
    // Aborted/error assistant payloads never execute tools or save interrupted results.
    // Their streamed starts still need live completion, identified by the saved assistant.
    // This changes no saved transcript or replay/admission behavior.
    for (const occurrence of run.tools.keys()) {
      const [assistantId, ordinal] = JSON.parse(occurrence) as [string, number];
      this.#finishTool(run, { assistantId, ordinal }, assistantId, true);
    }
    // Either await may have let shutdown close the session; closed must stay closed.
    if ((await this.#handOff(run)) || this.#isClosed()) {
      return;
    }
    this.#activity = { kind: "idle" };
    this.#publishHistory();
    if (run.failure || outcomeAfter(run) === "failed") {
      this.#publish({
        message:
          run.failure?.error instanceof ModelSettingsError
            ? run.failure.error.message
            : "The tutor could not finish the reply. Your saved input is kept.",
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

const confirmationLife = 5 * 60 * 1000;
const maxConfirmations = 64;

function courseVersionOf(incarnation: string, publication: string): string {
  return createHash("sha256")
    .update(JSON.stringify([incarnation, publication]))
    .digest("hex");
}

function assertClaimAvailable(
  prior: Omit<CourseLessonWire, "courseVersion">
): void {
  if (!prior.progressAvailable) {
    throw new SessionAccessError("corrupt-record");
  }
  if (prior.action !== "start") {
    throw new SessionAccessError("claim-not-available");
  }
  if (!prior.claimAvailable) {
    throw new SessionAccessError("corrupt-record");
  }
}

function canReplayWithoutManifest(
  position: RecordView["courseAttempt"],
  incarnation: string,
  courseVersion: string
): boolean {
  // No manifest cannot authorize creation. Replay needs the exact still-open
  // attempt's saved publication and the current owner/epoch.
  const saved = position?.build?.split(":").at(-1);
  if (!saved || position?.seal) {
    return false;
  }
  if (courseVersionOf(incarnation, saved) !== courseVersion) {
    throw new SessionAccessError("stale-course");
  }
  return true;
}

async function withCourseWriterLock<T>(
  learning: string,
  task: () => Promise<T>
): Promise<T> {
  try {
    for (const name of ["build.lock", "build.lock-recovery"]) {
      // biome-ignore lint/performance/noAwaitInLoops: Check control paths before the PID lock may read either.
      const existing = await lstat(join(learning, name)).catch(
        (error: unknown) => {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
          }
        }
      );
      if (existing && (!existing.isFile() || existing.nlink !== 1)) {
        throw new CourseRemovalError("course-layout");
      }
    }
    return await withBuildLock(learning, task);
  } catch (error) {
    if (
      (error instanceof Error &&
        error.message.startsWith("Another course build")) ||
      (error as NodeJS.ErrnoException).code === "EEXIST"
    ) {
      throw new CourseRemovalError("course-busy", { cause: error });
    }
    throw error;
  }
}

export class Sessions {
  readonly storeId: string;
  readonly #learning: string;
  readonly #confirmations = new Map<
    string,
    {
      readonly plan: CourseRemovalPlan;
      readonly expires: number;
      readonly version: string;
    }
  >();
  #courseWork = 0;
  readonly #courseCreation = new Lane();
  #removing: string | undefined;
  readonly #store: RecordStore;
  readonly #courses: CourseCatalog;
  readonly #lessonPrompt: string;
  readonly #learningPrompt: string;
  readonly #probeSourceGrounded: string;
  readonly #probeEvidence: string;
  readonly #probeV2: string;
  readonly #teacherPartial: string;
  readonly #teacherPrompt: string;
  readonly #practicePrompt: string;
  readonly #web: WebClient | null | undefined;
  readonly #course: CourseReader;
  readonly #models: ModelRuntime | (() => Promise<TaskRuntimes>);
  readonly modelSettings: ModelSettings | undefined;
  readonly #debugCaptureDirectory: string | undefined;
  readonly #contextLayout: "event-anchored" | undefined;
  /** The learner's app-wide allowed folders and the locations refused inside them. */
  readonly sources: SourceAccess;
  readonly #live = new Map<SessionId, Session>();
  readonly #ownership = new Map<SessionId, { lane: Lane; pending: number }>();
  readonly #adopted = new Set<Session>();
  readonly pdfModel: PdfModelAcquisition;
  readonly #pdf: {
    readonly library: PdfLibrary;
    readonly semantic: PdfSemanticSearch;
  };
  readonly #shutdown = new AbortController();
  #closed: Promise<void> | undefined;

  private constructor(input: {
    readonly courses: CourseCatalog;
    readonly learning: string;
    readonly store: RecordStore;
    readonly storeId: string;
    readonly lessonPrompt: string;
    readonly learningPrompt: string;
    readonly probeSourceGrounded: string;
    readonly probeEvidence: string;
    readonly probeV2: string;
    readonly teacherPartial: string;
    readonly teacherPrompt: string;
    readonly practicePrompt: string;
    readonly models: ModelRuntime | (() => Promise<TaskRuntimes>);
    readonly modelSettings?: ModelSettings;
    readonly debugCaptureDirectory?: string;
    readonly contextLayout?: "event-anchored";
    readonly sources: SourceAccess;
    readonly pdf: {
      readonly library: PdfLibrary;
      readonly semantic: PdfSemanticSearch;
    };
    readonly pdfModel: PdfModelAcquisition;
    readonly web?: WebClient | null;
  }) {
    this.#store = input.store;
    this.#learning = input.learning;
    this.#courses = input.courses;
    this.storeId = input.storeId;
    this.#lessonPrompt = input.lessonPrompt;
    this.#learningPrompt = input.learningPrompt;
    this.#probeSourceGrounded = input.probeSourceGrounded;
    this.#probeEvidence = input.probeEvidence;
    this.#probeV2 = input.probeV2;
    this.#teacherPartial = input.teacherPartial;
    this.#teacherPrompt = input.teacherPrompt;
    this.#practicePrompt = input.practicePrompt;
    this.#web = input.web;
    this.#models = input.models;
    this.#debugCaptureDirectory = input.debugCaptureDirectory;
    this.#contextLayout = input.contextLayout;
    this.modelSettings = input.modelSettings;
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

  static async start(
    options: SessionStorageOptions & {
      /** Stamps every learning session this manager creates; practice is never stamped. */
      readonly contextLayout?: "event-anchored";
      readonly labsDirectory: string;
      readonly promptsDirectory: string;
      readonly models: ModelRuntime | (() => Promise<TaskRuntimes>);
      readonly modelSettings?: ModelSettings;
      /** Crash-point injection for disposable fixture tests only. */
      readonly courseRemovalFault?: CourseRemovalFault;
      /** Injectable backend capability; null simulates an unavailable binary. */
      readonly web?: WebClient | null;
    }
  ): Promise<Sessions> {
    const [
      lessonPrompt,
      learningPrompt,
      probeSourceGrounded,
      teacherPrompt,
      practicePrompt,
      probeEvidence,
      teacherPartial,
      probeV2,
    ] = await Promise.all([
      readFile(join(options.promptsDirectory, "course-lesson.md"), "utf8"),
      loadLearningProbePrompt(options.promptsDirectory),
      loadSourceGroundedProbePrompt(options.promptsDirectory),
      loadTeacherPrompt(options.promptsDirectory),
      loadPracticePrompt(options.promptsDirectory),
      loadSourceGroundedProbePrompt(options.promptsDirectory, true),
      loadTeacherPrompt(options.promptsDirectory, true),
      loadProberV2Prompt(options.promptsDirectory),
    ]);
    const labs = await realpath(options.labsDirectory);
    const { captureDirectory, storeDirectory, modelDirectory, sources } =
      await sessionStorage(labs, options, homedir());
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
    const learning = await realpath(options.learningDirectory);
    const storeId = createHash("sha256").update(learning).digest("hex");
    const store = await openStore(labs, learning, options.courseRemovalFault);
    try {
      if (store.courseRemovalPending) {
        await withCourseWriterLock(learning, () =>
          store.recoverCourseRemoval()
        );
      }
    } catch (error) {
      await store.close();
      throw error;
    }
    return new Sessions({
      learning,
      ...(options.contextLayout
        ? { contextLayout: options.contextLayout }
        : {}),
      courses: new CourseCatalog(learning, (course, lessons, mode) =>
        store.readCourseProgress(course, lessons, mode)
      ),
      ...(captureDirectory ? { debugCaptureDirectory: captureDirectory } : {}),
      learningPrompt,
      lessonPrompt,
      models: options.models,
      ...(options.modelSettings
        ? { modelSettings: options.modelSettings }
        : {}),
      pdf,
      pdfModel,
      practicePrompt,
      probeEvidence,
      probeSourceGrounded,
      probeV2,
      sources,
      store,
      storeId,
      teacherPartial,
      teacherPrompt,
      ...(options.web === undefined ? {} : { web: options.web }),
    });
  }

  reviewInbox(): ReturnType<RecordStore["reviewInbox"]> {
    this.#assertOpen();
    return this.#store.reviewInbox();
  }

  review(
    command: Parameters<RecordStore["review"]>[0]
  ): ReturnType<RecordStore["review"]> {
    this.#assertOpen();
    return this.#store.review(command);
  }

  async list(): Promise<LabsWire["labs"]> {
    this.#assertOpen();
    try {
      return (await this.#store.list()).map(({ id, spec }) => ({
        id,
        ...labIntroduction(spec, id),
      }));
    } catch (error) {
      throw sessionAccessError(error);
    }
  }

  listCourses(): Promise<CourseListWire> {
    return this.#duringCourseWork(() => this.#courses.list());
  }

  coursePage(id: string): Promise<CoursePageWire | undefined> {
    return this.#duringCourseWork(async () => {
      const [loaded, incarnation] = await Promise.all([
        this.#courses.page(id),
        this.#store.courseIncarnation(id, "display"),
      ]);
      if (loaded && incarnation) {
        return {
          ...loaded.data,
          courseVersion: courseVersionOf(incarnation, loaded.publication),
        };
      }
    });
  }

  courseLesson(
    course: string,
    lesson: string
  ): Promise<CourseLessonWire | undefined> {
    return this.#duringCourseWork(async () => {
      const [detail, incarnation] = await Promise.all([
        this.#courses.lesson(course, lesson),
        this.#store.courseIncarnation(course, "display"),
      ]);
      if (detail && incarnation) {
        return {
          ...detail,
          courseVersion: courseVersionOf(incarnation, detail.build),
        };
      }
    });
  }

  async #identity(
    course: string
  ): Promise<
    { incarnation: string; publication: string; version: string } | undefined
  > {
    const incarnation = await this.#store.courseIncarnation(course);
    const publication = incarnation
      ? await this.#courses.publication(course)
      : undefined;
    if (incarnation && publication) {
      return {
        incarnation,
        publication,
        version: courseVersionOf(incarnation, publication),
      };
    }
  }

  async #duringCourseWork<T>(task: () => Promise<T>): Promise<T> {
    this.#assertOpen();
    if (this.#removing) {
      throw new CourseRemovalError("course-busy");
    }
    if (this.#store.courseRemovalPending) {
      throw new CourseRemovalError("course-recovery");
    }
    this.#courseWork += 1;
    try {
      return await task();
    } finally {
      this.#courseWork -= 1;
    }
  }

  async #duringRemoval<T>(
    course: string,
    task: (removed: () => void) => Promise<T>
  ): Promise<T> {
    this.#assertOpen();
    if (this.#removing || this.#courseWork) {
      throw new CourseRemovalError("course-busy");
    }
    if (this.#store.courseRemovalPending) {
      throw new CourseRemovalError("course-recovery");
    }
    this.#removing = course;
    let committed = false;
    const release: ReturnType<Session["reserveCourseRemoval"]>[] = [];
    try {
      for (const session of this.#adopted) {
        if (session.view().record.lesson?.course === course) {
          release.push(session.reserveCourseRemoval());
        }
      }
      return await withCourseWriterLock(this.#learning, () =>
        task(() => {
          committed = true;
        })
      );
    } catch (error) {
      if (committed) {
        throw new CourseRemovalError("course-recovery", { cause: error });
      }
      throw error;
    } finally {
      const uncommitted = this.#store.courseRemovalPending
        ? "uncertain"
        : "intact";
      const outcome = committed ? "removed" : uncommitted;
      for (const unreserve of release) {
        unreserve(outcome);
      }
      this.#removing = undefined;
    }
  }

  prepareCourseRemoval(
    course: string,
    action: CourseRemovalAction,
    version: string
  ) {
    return this.#duringRemoval(course, async () => {
      const identity = await this.#identity(course);
      if (!identity) {
        return;
      }
      if (identity.version !== version) {
        throw new SessionAccessError("stale-course");
      }
      const plan = await this.#store.prepareCourseRemoval(course, action);
      if (plan.entries.some((entry) => entry.path === "build.json")) {
        await this.#courses.assertBuildOwner(course).catch((error: unknown) => {
          throw new CourseRemovalError("course-layout", { cause: error });
        });
      }
      const confirmation = randomUUID();
      const now = performance.now();
      for (const [key, value] of this.#confirmations) {
        if (
          value.expires <= now ||
          this.#confirmations.size >= maxConfirmations
        ) {
          this.#confirmations.delete(key);
        }
      }
      this.#confirmations.set(confirmation, {
        expires: now + confirmationLife,
        plan,
        version,
      });
      return { confirmation };
    });
  }

  removeCourse(
    course: string,
    action: CourseRemovalAction,
    confirmation: string
  ) {
    return this.#duringRemoval(course, async (removed) => {
      const saved = this.#confirmations.get(confirmation);
      if (
        !saved ||
        saved.plan.course !== course ||
        saved.plan.action !== action
      ) {
        throw new CourseRemovalError("stale-confirmation");
      }
      this.#confirmations.delete(confirmation);
      if (
        saved.expires <= performance.now() ||
        (await this.#identity(course))?.version !== saved.version
      ) {
        throw new CourseRemovalError("stale-confirmation");
      }
      await this.#store.removeCourse(saved.plan);
      removed();
      if (action === "delete") {
        return { action } as const;
      }
      const identity = await this.#identity(course);
      if (!identity) {
        throw new CourseRemovalError("course-recovery");
      }
      return { action, courseVersion: identity.version } as const;
    });
  }

  setCourseLessonClaim(
    course: string,
    lesson: string,
    {
      build,
      claimed,
      courseVersion,
    }: {
      readonly build: string;
      readonly claimed: boolean;
      readonly courseVersion: string;
    }
  ): Promise<CourseLessonWire | undefined> {
    return this.#own(Sessions.#initialCourseId(course, lesson), async () => {
      this.#assertOpen();
      const assertCurrent = async () => {
        if ((await this.#courses.publication(course)) !== build) {
          throw new SessionAccessError("stale-build");
        }
      };
      const identity = await this.#identity(course);
      if (!identity) {
        return;
      }
      if (identity.publication !== build) {
        throw new SessionAccessError("stale-build");
      }
      if (identity.version !== courseVersion) {
        throw new SessionAccessError("stale-course");
      }
      const prior = await this.#courses.lesson(course, lesson);
      if (!prior) {
        await assertCurrent();
        return;
      }
      if (prior.build !== build) {
        throw new SessionAccessError("stale-build");
      }
      assertClaimAvailable(prior);
      await this.#store
        .setCourseClaim({
          assertCurrent,
          build,
          claimed,
          course,
          incarnation: identity.incarnation,
          lesson,
        })
        .catch((error: unknown) => {
          throw sessionAccessError(error);
        });
      const next = await this.#courses.lesson(course, lesson);
      // The out-of-process builder has its own lock. A publication racing a
      // write cannot see the claim, which remains bound to the requested build.
      if (next?.build !== build) {
        throw new SessionAccessError("stale-build");
      }
      if (!next.claimAvailable || (next.state === "claimed") !== claimed) {
        throw new SessionAccessError("corrupt-record");
      }
      return { ...next, courseVersion };
    });
  }

  courseEvidence(course: string, lesson: string) {
    return this.#duringCourseWork(async () => {
      const history = await this.#courseHistory(course, lesson);
      const view = history.at(-1);
      // Carry On owns the open attempt even after a rebuild. Its evidence is
      // projected against the saved packet and chain, never the new build.
      return view &&
        (!view.courseAttempt?.seal || (await this.#courses.matchesBuild(view)))
        ? courseOutcomeEvidence(view, history.slice(0, -1))
        : undefined;
    });
  }

  courseAttemptResult(course: string, lesson: string, session: SessionId) {
    return this.#duringCourseWork(async () => {
      const view = await this.#readCourseAttempt(course, lesson, session);
      return view?.courseAttempt?.seal?.result;
    });
  }

  finishCourseLesson(
    course: string,
    lesson: string,
    id: SessionId,
    expectedRevision: number
  ): Promise<CourseAttemptResultWire | undefined> {
    return this.#own(Sessions.#initialCourseId(course, lesson), async () => {
      this.#assertOpen();
      const saved = await this.#readCourseAttempt(course, lesson, id);
      if (!saved) {
        return;
      }
      const seal = saved.courseAttempt?.seal;
      if (seal) {
        if (seal.expectedRevision !== expectedRevision) {
          throw new SessionAccessError("stale-attempt");
        }
        return seal.result;
      }
      const history = await this.#courseHistory(course, lesson);
      if (history.at(-1)?.id !== id) {
        throw new SessionAccessError("stale-attempt");
      }
      return (await this.#open(id)).finishCourse(
        expectedRevision,
        history.slice(0, -1)
      );
    });
  }

  retakeCourseLesson(
    course: string,
    lesson: string,
    predecessor: SessionId
  ): Promise<SessionId | undefined> {
    return this.#own(Sessions.#initialCourseId(course, lesson), async () => {
      this.#assertOpen();
      const incarnation = await this.#store.courseIncarnation(course);
      if (!incarnation) {
        return;
      }
      const history = await this.#courseHistory(course, lesson, true);
      const index = history.findIndex(({ id }) => id === predecessor);
      const prior = history[index];
      if (!prior) {
        return;
      }
      const position = prior.courseAttempt;
      if (
        !position?.seal ||
        position.chainStart !== history.at(-1)?.courseAttempt?.chainStart
      ) {
        throw new SessionAccessError("stale-attempt");
      }
      const successor = history[index + 1];
      if (successor) {
        // A replay is not authority to resume an older build via Take Again.
        if (!(await this.#courses.matchesBuild(successor))) {
          throw new SessionAccessError("stale-attempt");
        }
        if (!successor.courseAttempt?.seal) {
          await Sessions.#startCourseAttempt(await this.#open(successor.id));
        }
        return successor.id;
      }
      const material = await this.#courses
        .retakePacket(course, lesson, prior)
        .catch((error: unknown) => {
          if (
            error instanceof LessonMaterialError ||
            error instanceof CourseLessonBoundError
          ) {
            throw new SessionAccessError("stale-attempt", { cause: error });
          }
          throw error;
        });
      if (!material) {
        throw new SessionAccessError("stale-attempt");
      }
      const session = await this.#createCourseAttempt(
        material,
        position.ordinal + 1,
        position.chainStart,
        incarnation
      );
      await Sessions.#startCourseAttempt(session);
      return session.id;
    });
  }

  static #initialCourseId(course: string, lesson: string): SessionId {
    return learningSessionIdFor(attemptCreateId(course, lesson, 1));
  }

  #readCourseAttempt(course: string, lesson: string, id: SessionId) {
    return this.#store
      .readCourseAttempt(course, lesson, id)
      .catch((error: unknown) => {
        throw sessionAccessError(error);
      });
  }

  #courseHistory(
    course: string,
    lesson: string,
    allowMissingFinalCards = false
  ) {
    return this.#store
      .readCourseHistory(course, lesson, allowMissingFinalCards)
      .catch((error: unknown) => {
        throw sessionAccessError(error);
      });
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

  createLearning(input: {
    readonly practiceFrom?: SessionId;
    readonly mechanics: Mechanics;
    readonly createId: string;
  }): Promise<Session> {
    return this.#own(learningSessionIdFor(input.createId), async () => {
      this.#assertOpen();
      const record = await this.#store
        .createLearning({
          ...input,
          ...(this.#contextLayout
            ? { contextLayout: this.#contextLayout }
            : {}),
        })
        .catch((error: unknown) => {
          throw sessionAccessError(error);
        });
      return this.#adopt(record);
    });
  }

  async #startOwner(course: string, version: string) {
    const incarnation = await this.#store.courseIncarnation(course);
    if (!incarnation) {
      return;
    }
    const publication = await this.#courses.startPublication(course);
    if (publication === "invalid") {
      return;
    }
    if (
      publication !== "missing" &&
      courseVersionOf(incarnation, publication) !== version
    ) {
      throw new SessionAccessError("stale-course");
    }
    return { incarnation, publication };
  }

  attemptCourseLesson(
    course: string,
    lesson: string,
    courseVersion: string
  ): Promise<Session | undefined> {
    return this.#own(Sessions.#initialCourseId(course, lesson), async () => {
      this.#assertOpen();
      const owner = await this.#startOwner(course, courseVersion);
      if (!owner) {
        return;
      }
      const { incarnation, publication } = owner;
      const latest = (await this.#courseHistory(course, lesson, true)).at(-1);
      const position = latest?.courseAttempt;
      if (
        publication === "missing" &&
        !canReplayWithoutManifest(position, incarnation, courseVersion)
      ) {
        return;
      }
      if (latest && !position?.seal) {
        const session = await this.#open(latest.id);
        await Sessions.#startCourseAttempt(session);
        return session;
      }
      const material = await this.#courses.startPacket(course, lesson, latest);
      if (material === "finished") {
        throw new SessionAccessError("finished-attempt");
      }
      if (!material) {
        return;
      }
      if (
        !material.build.endsWith(`:${publication}`) ||
        (await this.#identity(course))?.version !== courseVersion
      ) {
        throw new SessionAccessError("stale-course");
      }
      const ordinal = (position?.ordinal ?? 0) + 1;
      const session = await this.#createCourseAttempt(
        material,
        ordinal,
        ordinal,
        incarnation
      );
      await Sessions.#startCourseAttempt(session);
      return session;
    });
  }

  async #createCourseAttempt(
    material: NonNullable<Awaited<ReturnType<CourseCatalog["retakePacket"]>>>,
    ordinal: number,
    chainStart: number,
    incarnation: string
  ): Promise<Session> {
    const { build, packet } = material;
    // Serialize our own short writer-lock acquisitions. The builder's lock
    // still refuses an independent active publisher rather than waiting.
    const record = await this.#courseCreation
      .run(() =>
        withCourseWriterLock(this.#learning, async () => {
          this.#assertOpen();
          const publication = await this.#courses.publication(packet.course);
          if (!(publication && build.endsWith(`:${publication}`))) {
            throw new SessionAccessError("stale-course");
          }
          return this.#store.createCourseAttempt({
            build,
            chainStart,
            incarnation,
            lesson: packet,
            ordinal,
            ...(this.#contextLayout
              ? { contextLayout: this.#contextLayout }
              : {}),
          });
        })
      )
      .catch((error: unknown) => {
        throw sessionAccessError(error);
      });
    return this.#adopt(record);
  }

  static async #startCourseAttempt(session: Session): Promise<void> {
    const result = await session.submit({
      action: { kind: "continue" },
      id: "course-attempt-start" as CommandId,
    });
    if (result.kind === "refused" && result.reason === "finished-attempt") {
      throw new SessionAccessError("finished-attempt");
    }
  }

  delete(id: SessionId): Promise<void> {
    return this.#own(id, async () => {
      this.#assertOpen();
      const lesson =
        this.#live.get(id)?.view().record.lesson ??
        (await this.#store.lessonFor(id).catch((error: unknown) => {
          throw sessionAccessError(error);
        }));
      if (lesson) {
        throw new SessionAccessError("course-attempt");
      }
      await endClaudeCodeProcesses(id);
      const remove = () => this.#store.deleteLearning(id);
      const session = this.#live.get(id);
      try {
        if (session) {
          await session.delete(remove);
        } else if (!(await remove())) {
          throw new SessionNotFoundError(id);
        }
      } catch (error) {
        throw sessionAccessError(error);
      }
    });
  }

  /** Reads and repairs the saved record; never starts a run. A session closed by a failed save is
   * read again from disk. */
  open(id: SessionId): Promise<Session> {
    return this.#own(id, () => this.#open(id));
  }

  /** Keep one lane until all queued owners finish; pruning sooner can split an identity's queue. */
  #own<T>(id: SessionId, task: () => Promise<T>): Promise<T> {
    return this.#duringCourseWork(() => this.#ownSession(id, task));
  }

  #ownSession<T>(id: SessionId, task: () => Promise<T>): Promise<T> {
    let owner = this.#ownership.get(id);
    if (!owner) {
      owner = { lane: new Lane(), pending: 0 };
      this.#ownership.set(id, owner);
    }
    owner.pending += 1;
    const current = owner;
    return current.lane.run(task).finally(() => {
      current.pending -= 1;
      if (current.pending === 0) {
        this.#ownership.delete(id);
      }
    });
  }

  async #open(id: SessionId): Promise<Session> {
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
    await endClaudeCodeProcesses();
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
    const { lesson } = record.view();
    const session = new Session({
      ...(capture ? { capture } : {}),
      models: this.#models,
      onClosed: (closed) => {
        // Keep a closed run tracked until Abort settles, but never retain it afterwards.
        closed
          .abort()
          .then(noop, noop)
          .then(() => this.#adopted.delete(closed));
        if (this.#live.get(id) === closed) {
          this.#live.delete(id);
        }
      },
      prompts: {
        course: this.#course,
        ...(lesson
          ? {
              archive: {
                list: () => this.#courses.archiveList(lesson.course),
                read: (
                  name: string,
                  range: import("@learning-harness/course-builder").ArchiveRange
                ) => this.#courses.archiveRead(lesson.course, name, range),
                save: (
                  url: string,
                  page: import("@learning-harness/web").WebPage
                ) =>
                  this.#courses.archivePage(url, page, {
                    at: new Date().toISOString(),
                    course: lesson.course,
                    lesson: lesson.lesson,
                    session: id,
                  }),
              },
            }
          : {}),
        courseLesson: this.#lessonPrompt,
        pdf: this.#pdf,
        practice: this.#practicePrompt,
        probe: this.#learningPrompt,
        probeEvidence: this.#probeEvidence,
        probeSourceGrounded: this.#probeSourceGrounded,
        probeV2: this.#probeV2,
        sources: this.sources,
        teacher: this.#teacherPrompt,
        teacherPartial: this.#teacherPartial,
        ...(this.#web === undefined ? {} : { web: this.#web }),
      },
      record,
      shutdown: this.#shutdown.signal,
    });
    this.#live.set(id, session);
    this.#adopted.add(session);
    return session;
  }
}
