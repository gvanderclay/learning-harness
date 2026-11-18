import { isDeepStrictEqual } from "node:util";
import type {
  AssistantMessage,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  answer,
  compactForModel,
  isQuestionTool,
} from "@learning-harness/questions";
import { Value } from "typebox/value";
import { compactionProblems } from "./compaction.ts";
import {
  COURSE_EVIDENCE_TOOL,
  courseEvidenceJudgment,
} from "./course-evidence.ts";
import type { SessionFile } from "./file.ts";
import { turnFor } from "./ids.ts";
import type {
  AnswerDetails,
  CommandId,
  CommandReceipt,
  CommitResult,
  DurableInput,
  RecordChange,
  TranscriptEntry,
  TurnId,
} from "./index.ts";
import { associatedLabMaterial } from "./lab-material.ts";
import { planFromMermaid } from "./plan.ts";
import { conclusionEvidence, limitationText } from "./probe-conclusion.ts";
import { preparedTarget } from "./probe-preparation.ts";
import { resumableTurn } from "./recovery.ts";
import {
  placeholderSchema,
  probeRefusalSchema,
  probeSuccessSchema,
} from "./schema.ts";
import { NUDGE_TEXT, RESUME_TEXT } from "./texts.ts";
import {
  batches,
  type Call,
  closeDangling,
  conclusions,
  hasPendingQuestion,
  keepFinalQuestions,
  lastRole,
  PROBE_DONE,
  questionsIn,
  runsTools,
  sameRef,
  type ToolEntry,
  toolCalls,
  toView,
  withHandoff,
} from "./transcript.ts";

type Change<Kind extends RecordChange["kind"]> = Extract<
  RecordChange,
  { kind: Kind }
>;
type InputOf<Kind extends DurableInput["kind"]> = Extract<
  DurableInput,
  { kind: Kind }
>;
interface Reduced {
  readonly next: SessionFile;
  readonly result: CommitResult;
}
type Refusal = Extract<CommitResult, { kind: "conflict" | "unknown-question" }>;
interface Plan {
  readonly entries: readonly TranscriptEntry[];
  readonly kind: "append";
  readonly startsTurn: boolean;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => (left < right ? -1 : 1))
        .map(([key, item]) => [key, canonical(item)])
    );
  }
  return value;
}

function fingerprint(input: DurableInput): string {
  return JSON.stringify(canonical(input));
}

export function receiptFor(
  file: SessionFile,
  id: CommandId,
  input: DurableInput
): CommandReceipt | "id-reused" | null {
  const prior = file.commands.find((command) => command.receipt.id === id);
  if (!prior) {
    return null;
  }
  return prior.fingerprint === fingerprint(input) ? prior.receipt : "id-reused";
}

function assertUniqueIds(entries: readonly TranscriptEntry[]): void {
  const seen = new Set<string>();
  for (const { id } of entries) {
    if (seen.has(id)) {
      throw new Error(`Entry id ${id} is already saved.`);
    }
    seen.add(id);
  }
}

function saved(
  file: SessionFile,
  patch: Partial<
    Pick<
      SessionFile,
      | "commands"
      | "entries"
      | "turn"
      | "queuedSteers"
      | "compactions"
      | "courseSeal"
    >
  >,
  now: number
): SessionFile {
  if (patch.entries) {
    assertUniqueIds(patch.entries);
  }
  return { ...file, ...patch, revision: file.revision + 1, updatedAt: now };
}

function unchanged(file: SessionFile): Reduced {
  return { next: file, result: { kind: "committed", view: toView(file) } };
}

function committed(next: SessionFile): Reduced {
  return { next, result: { kind: "committed", view: toView(next) } };
}

function requireTurn(file: SessionFile, turn: TurnId): void {
  if (file.turn.kind !== "unfinished" || file.turn.id !== turn) {
    throw new Error(`Turn ${turn} is not the record's unfinished turn.`);
  }
}

function planMessage(
  file: SessionFile,
  command: CommandId,
  input: InputOf<"message">,
  now: number
): Plan | Refusal {
  if (hasPendingQuestion(file.entries)) {
    return { kind: "conflict", reason: "pending-question" };
  }
  return {
    entries: [
      ...file.entries,
      {
        id: `input:${command}`,
        kind: "user",
        message: { content: input.text, role: "user", timestamp: now },
        origin: "learner",
      },
    ],
    kind: "append",
    startsTurn: true,
  };
}

function planAnswer(
  file: SessionFile,
  command: CommandId,
  input: InputOf<"answer">,
  now: number
): Plan | Refusal {
  const target = batches(file.entries)
    .flatMap((batch) => batch.calls.map((call) => ({ batch, call })))
    .find(({ call }) => call.question?.id === input.question);
  const question = target?.call.question;
  if (!(target && question)) {
    return { kind: "unknown-question" };
  }
  if (target.call.result) {
    return { kind: "conflict", reason: "already-answered" };
  }
  const learnerAnswer = answer(question, input.answer, now);
  const details: AnswerDetails = {
    answer: learnerAnswer,
    kind: "learner-answer",
    question: question.id,
  };
  const message: ToolResultMessage<AnswerDetails> = {
    content: [
      {
        text:
          compactForModel(learnerAnswer) +
          (file.probeConclusionPolicy &&
          target.call.call.name === "probe_finish_choice" &&
          learnerAnswer.kind === "ask" &&
          learnerAnswer.values.length === 1 &&
          learnerAnswer.values[0] === "begin-teaching" &&
          !learnerAnswer.dontKnow &&
          !learnerAnswer.other?.trim()
            ? '\nCall probe_done now with kind: "partial" and the same completion; omit partialChoice. The server resolves this saved Begin teaching approval. Do not offer another finish card for these limits.'
            : ""),
        type: "text",
      },
    ],
    details,
    isError: false,
    role: "toolResult",
    timestamp: now,
    toolCallId: target.call.call.id,
    toolName: target.call.call.name,
  };
  const result: ToolEntry = {
    id: `answer:${command}`,
    kind: "tool",
    message,
    source: target.call.ref,
    turn: target.batch.assistant.turn,
  };
  const entries = file.entries.toSpliced(target.batch.end, 0, result);
  return {
    entries,
    kind: "append",
    startsTurn: !(
      hasPendingQuestion(entries) ||
      (file.probeConclusionPolicy &&
        target.call.call.name === "probe_finish_choice" &&
        learnerAnswer.kind === "ask" &&
        learnerAnswer.values.length === 1 &&
        learnerAnswer.values[0] === "pause" &&
        !learnerAnswer.dontKnow &&
        !learnerAnswer.other?.trim())
    ),
  };
}

function planContinue(
  file: SessionFile,
  command: CommandId,
  now: number
): Plan | Refusal {
  const role = lastRole(file.entries);
  const resumable =
    resumableTurn(file.turn, file.entries) ||
    (file.queuedSteers?.length ?? 0) > 0 ||
    role === "user" ||
    role === "toolResult";
  if (!resumable || hasPendingQuestion(file.entries)) {
    return { kind: "conflict", reason: "cannot-continue" };
  }
  const entries: readonly TranscriptEntry[] =
    role === "assistant" && !file.queuedSteers?.length
      ? [
          ...file.entries,
          {
            id: `resume:${command}`,
            kind: "user",
            message: { content: RESUME_TEXT, role: "user", timestamp: now },
            origin: "resume",
          },
        ]
      : file.entries;
  return { entries, kind: "append", startsTurn: true };
}

/** A consumed internal ticket is not a learner receipt, but its turn identity stays owned. */
export function internalTurnCollision(
  file: SessionFile,
  command: CommandId
): boolean {
  return (
    file.teacherHandoff?.kind === "consumed" &&
    file.teacherHandoff.turn === turnFor(command)
  );
}

/** Record gates precede the contained spec loader in Handle, independently of session checks. */
export function labUseRefusal(
  file: SessionFile,
  lab: string
): Refusal | undefined {
  if (file.turn.kind === "unfinished") {
    return { kind: "conflict", reason: "busy" };
  }
  if (file.practice) {
    return { kind: "conflict", reason: "practice-material-fixed" };
  }
  if (hasPendingQuestion(file.entries)) {
    return { kind: "conflict", reason: "pending-question" };
  }
  if (file.association && file.association.lab !== lab) {
    return { kind: "conflict", reason: "lab-already-associated" };
  }
  return undefined;
}

function planUseLab(
  file: SessionFile,
  change: Change<"input">,
  context?: { id: string; spec: string }
): Plan | Refusal {
  if (change.input.kind !== "use-lab") {
    throw new Error("Expected use-lab input.");
  }
  const refusal = labUseRefusal(file, change.input.lab);
  if (refusal) {
    return refusal;
  }
  if (file.association) {
    return { entries: file.entries, kind: "append", startsTurn: false };
  }
  if (!context || context.id !== change.input.lab) {
    throw new Error(
      "A first lab association requires its contained spec snapshot."
    );
  }
  return {
    entries: [
      ...file.entries,
      {
        id: `lab-material:${change.command}`,
        kind: "user",
        message: {
          content: associatedLabMaterial(context.id, context.spec),
          role: "user",
          timestamp: change.now,
        },
        origin: "lab-material",
      },
    ],
    kind: "append",
    startsTurn: true,
  };
}

function planInput(
  file: SessionFile,
  change: Change<"input">,
  context?: { id: string; spec: string }
): Plan | Refusal {
  const { command, input, now } = change;
  switch (input.kind) {
    case "dismiss-steer":
      throw new Error("Dismissal is handled before planning a turn.");
    case "use-lab":
      return planUseLab(file, change, context);
    case "message":
      return planMessage(file, command, input, now);
    case "answer":
      return planAnswer(file, command, input, now);
    case "continue":
      return planContinue(file, command, now);
    default: {
      const exhaustive: never = input;
      return exhaustive;
    }
  }
}

function reduceInput(
  file: SessionFile,
  change: Change<"input">,
  context?: { id: string; spec: string }
): Reduced {
  const prior = receiptFor(file, change.command, change.input);
  if (prior === "id-reused") {
    return { next: file, result: { kind: "conflict", reason: "id-reused" } };
  }
  if (prior) {
    return {
      next: file,
      result: {
        kind: "accepted",
        receipt: prior,
        startTurn: null,
        view: toView(file),
      },
    };
  }
  if (internalTurnCollision(file, change.command)) {
    return { next: file, result: { kind: "conflict", reason: "id-reused" } };
  }
  if (
    change.input.kind === "dismiss-steer" ||
    (change.input.kind === "message" &&
      (change.queue ||
        file.turn.kind === "unfinished" ||
        file.queuedSteers?.length))
  ) {
    return reduceSteerInput(file, change);
  }
  if (change.input.kind === "use-lab") {
    const refusal = labUseRefusal(file, change.input.lab);
    if (refusal) {
      return { next: file, result: refusal };
    }
  }
  if (file.turn.kind === "unfinished") {
    throw new Error(
      `Turn ${file.turn.id} is unfinished; command ${change.command} must wait for it to settle.`
    );
  }
  const plan = planInput(file, change, context);
  if (plan.kind !== "append") {
    return { next: file, result: plan };
  }
  const turn = plan.startsTurn ? turnFor(change.command) : null;
  const receipt: CommandReceipt = {
    id: change.command,
    revision: file.revision + 1,
    turn,
  };
  const inputFile =
    file.teacherHandoff?.kind === "pending" && turn
      ? {
          ...file,
          teacherHandoff: {
            conclusionId: file.teacherHandoff.conclusionId,
            kind: "consumed" as const,
            turn,
          },
        }
      : file;
  const associatedFile =
    change.input.kind === "use-lab" && !inputFile.association && context
      ? {
          ...inputFile,
          association: {
            lab: context.id,
            materialEntryId: `lab-material:${change.command}`,
            spec: context.spec,
          },
        }
      : inputFile;
  const next = saved(
    associatedFile,
    {
      commands: [
        ...file.commands,
        { fingerprint: fingerprint(change.input), receipt },
      ],
      entries: plan.entries,
      turn: turn
        ? { command: change.command, id: turn, kind: "unfinished" }
        : file.turn,
    },
    change.now
  );
  return {
    next,
    result: { kind: "accepted", receipt, startTurn: turn, view: toView(next) },
  };
}

function appendAssistant(
  file: SessionFile,
  change: Change<"message-end">,
  message: AssistantMessage
): Reduced {
  const ids = toolCalls(message).map((call) => call.id);
  if (runsTools(message) && new Set(ids).size !== ids.length) {
    throw new Error(
      `Assistant message ${change.messageId} repeats a tool call id, so its results cannot be matched.`
    );
  }
  const superseded = closeDangling(
    file.entries,
    () => false,
    message.timestamp
  );
  const next = saved(
    file,
    {
      entries: [
        ...superseded.entries,
        {
          id: change.messageId,
          kind: "assistant",
          message,
          questions: questionsIn({
            askedAt: message.timestamp,
            assistantId: change.messageId,
            before: superseded.entries,
            ...(file.courseEvidencePolicy
              ? { courseEvidencePolicy: file.courseEvidencePolicy }
              : {}),
            mechanics: file.mechanics,
            message,
            ...(file.probeConclusionPolicy
              ? { probeConclusionPolicy: file.probeConclusionPolicy }
              : {}),
            probePolicy: file.probePolicy ? "source-grounded" : "historical",
          }),
          turn: change.turn,
        },
      ],
    },
    message.timestamp
  );
  return committed(next);
}

function isPlaceholder(message: ToolResultMessage): boolean {
  return (
    !message.isError &&
    isQuestionTool(message.toolName) &&
    Value.Check(placeholderSchema, message.details)
  );
}

function assertResultAllowed(
  file: SessionFile,
  { call, question, ref }: Call,
  message: ToolResultMessage
): void {
  if (message.isError) {
    return;
  }
  if (message.toolName === COURSE_EVIDENCE_TOOL) {
    const expected = courseEvidenceJudgment(
      file.courseEvidencePolicy,
      file.entries,
      call.arguments
    );
    if (
      !(
        "judgment" in expected &&
        isDeepStrictEqual(expected.judgment, message.details)
      )
    ) {
      throw new Error(
        "Course evidence result does not match its saved question and answer."
      );
    }
    return;
  }
  if (question) {
    throw new Error(
      `Question ${question.id} got a result that is neither its placeholder nor an error.`
    );
  }
  if (
    message.toolName !== PROBE_DONE ||
    Value.Check(probeRefusalSchema, message.details)
  ) {
    return;
  }
  if (!Value.Check(probeSuccessSchema, message.details)) {
    throw new Error(
      `${PROBE_DONE} returned neither a conclusion nor a refusal.`
    );
  }
  if (!sameRef(message.details.event.source, ref)) {
    throw new Error("The conclusion names a call other than its own.");
  }
  if (file.probePolicy && !preparedTarget(file.entries)) {
    throw new Error(
      "A source-grounded probe cannot conclude without accepted preparation for the current target."
    );
  }
  if (conclusions(file.entries).length > 0) {
    throw new Error("The probe has already concluded.");
  }
  if (hasPendingQuestion(file.entries)) {
    throw new Error("The probe cannot conclude while a question is open.");
  }
  assertEvidenceResult(file, call, message.details.event);
}

function assertEvidenceResult(
  file: SessionFile,
  call: Call["call"],
  event: import("./index.ts").ProbeConcluded
): void {
  if (file.probeConclusionPolicy) {
    const batch = batches(file.entries).at(-1);
    const checked = conclusionEvidence(
      file.entries,
      call.arguments as unknown as {
        assessment: import("./index.ts").ProbeAssessment;
        completion?: unknown;
      },
      {
        mutates:
          batch?.calls.some((item) => item.call.name === "probe_prepare") ??
          false,
      }
    );
    if (!checked.ok) {
      throw new Error(checked.error);
    }
    if (!isDeepStrictEqual(checked.completion, event.completion)) {
      throw new Error(
        "The conclusion does not contain its validated canonical completion evidence."
      );
    }
    const inputAssessment = call.arguments
      .assessment as unknown as import("./index.ts").ProbeAssessment;
    const expectedAssessment =
      checked.completion.kind === "partial"
        ? {
            ...inputAssessment,
            forLearner: `${inputAssessment.forLearner ?? ""}\n\nAssessment limits:\n${limitationText(checked.completion)}`,
          }
        : inputAssessment;
    if (!isDeepStrictEqual(expectedAssessment, event.assessment)) {
      throw new Error(
        "The conclusion does not contain its assessment and exact learner-facing limits."
      );
    }
  }
}

function appendResult(
  file: SessionFile,
  change: Change<"message-end">,
  message: ToolResultMessage
): Reduced {
  if (isPlaceholder(message)) {
    return unchanged(file);
  }
  const batch = batches(file.entries).at(-1);
  const call =
    batch?.end === file.entries.length
      ? batch.calls.find(
          (candidate) =>
            !candidate.result && candidate.call.id === message.toolCallId
        )
      : undefined;
  if (!call) {
    throw new Error(
      `Tool result ${message.toolCallId} answers no open call of the current batch.`
    );
  }
  if (call.call.name !== message.toolName) {
    throw new Error(
      `Tool result ${message.toolCallId} names ${message.toolName}, but its call is ${call.call.name}.`
    );
  }
  assertResultAllowed(file, call, message);
  if (
    !message.isError &&
    message.toolName === "plan_init" &&
    !Value.Check(probeRefusalSchema, message.details)
  ) {
    if (file.teacherHandoff?.kind !== "consumed") {
      throw new Error("Only the durable teacher can save a plan.");
    }
    const { mermaid } = call.call.arguments;
    const expected =
      typeof mermaid === "string" ? planFromMermaid(mermaid) : null;
    if (!(expected?.ok && isDeepStrictEqual(expected, message.details))) {
      throw new Error(
        "plan_init returned a tree other than its validated map."
      );
    }
  }
  return committed(
    saved(
      file,
      {
        entries: [
          ...file.entries,
          {
            id: change.messageId,
            kind: "tool",
            message,
            source: call.ref,
            turn: change.turn,
          },
        ],
      },
      message.timestamp
    )
  );
}

function reduceMessage(
  file: SessionFile,
  change: Change<"message-end">
): Reduced {
  requireTurn(file, change.turn);
  const { message } = change;
  switch (message.role) {
    case "system":
      return unchanged(file);
    case "user":
      throw new Error(
        "Learner input is saved by an input change before the run, never at message_end."
      );
    case "assistant":
      return appendAssistant(file, change, message);
    case "toolResult":
      return appendResult(file, change, message);
    default: {
      const exhaustive: never = message;
      return exhaustive;
    }
  }
}

function reduceSettle(file: SessionFile, change: Change<"settle">): Reduced {
  // Abort can arrive while the final complete/stalled save is awaiting fsync. Only that
  // still-current ticket may be amended; never rewrite an older turn.
  if (
    file.turn.kind === "settled" &&
    file.turn.id === change.turn &&
    (file.turn.outcome === "complete" || file.turn.outcome === "stalled") &&
    change.outcome !== "complete"
  ) {
    const current =
      file.teacherHandoff?.kind === "pending"
        ? {
            ...file,
            teacherHandoff: { ...file.teacherHandoff, automatic: false },
          }
        : file;
    return committed(
      saved(
        current,
        { turn: { id: change.turn, kind: "settled", outcome: change.outcome } },
        change.now
      )
    );
  }
  requireTurn(file, change.turn);
  const closed = closeDangling(
    file.entries,
    (call, batch, final) => keepFinalQuestions(call, batch, final),
    change.now
  );
  const [conclusion] = conclusions(closed.entries);
  const nextFile =
    conclusion && (!file.teacherHandoff || file.teacherHandoff.kind === "none")
      ? {
          ...file,
          teacherHandoff: {
            automatic: change.outcome === "complete",
            conclusionId: conclusion.id,
            kind: "pending" as const,
          },
        }
      : file;
  return committed(
    saved(
      nextFile,
      {
        entries: withHandoff(closed.entries, change.now),
        turn: { id: change.turn, kind: "settled", outcome: change.outcome },
      },
      change.now
    )
  );
}

/** Called only by the still-running success path, never by open/watch. Consumption and
 * its run ticket share one rename; a crash after that ticket requires explicit Continue. */
function reduceTeacherHandoff(
  file: SessionFile,
  change: Change<"teacher-handoff">
): Reduced {
  if (
    file.teacherHandoff?.kind !== "pending" ||
    !file.teacherHandoff.automatic ||
    file.turn.kind !== "settled" ||
    file.turn.outcome !== "complete" ||
    hasPendingQuestion(file.entries)
  ) {
    return unchanged(file);
  }
  const base = `teacher-handoff:${file.teacherHandoff.conclusionId}`;
  const used = new Set<TurnId>(
    file.commands.flatMap((item) =>
      item.receipt.turn ? [item.receipt.turn] : []
    )
  );
  // Receipt IDs reserve the identity even when their command did not start a turn.
  for (const item of file.commands) {
    used.add(turnFor(item.receipt.id));
  }
  used.add(file.turn.id);
  for (const entry of file.entries) {
    if (entry.kind === "assistant" || entry.kind === "tool") {
      used.add(entry.turn);
    }
  }
  let command = base as CommandId;
  let suffix = 0;
  while (used.has(turnFor(command))) {
    suffix += 1;
    command = `${base}:${suffix}` as CommandId;
  }
  const turn = turnFor(command);
  const next = saved(
    {
      ...file,
      teacherHandoff: {
        conclusionId: file.teacherHandoff.conclusionId,
        kind: "consumed",
        turn,
      },
    },
    { turn: { command, id: turn, kind: "unfinished" } },
    change.now
  );
  return committed(next);
}

/** The session's hidden note after this turn's completed reply that called no tool (spec §6.6). */
function reduceNudge(file: SessionFile, change: Change<"nudge">): Reduced {
  requireTurn(file, change.turn);
  const last = file.entries.at(-1);
  if (
    last?.kind !== "assistant" ||
    last.turn !== change.turn ||
    last.message.stopReason !== "stop" ||
    toolCalls(last.message).length > 0
  ) {
    throw new Error(
      "A nudge follows only this turn's completed reply that called no tool."
    );
  }
  if (hasPendingQuestion(file.entries)) {
    throw new Error("A nudge cannot follow while a question is open.");
  }
  return committed(
    saved(
      file,
      {
        entries: [
          ...file.entries,
          {
            id: change.messageId,
            kind: "user",
            message: {
              content: change.text ?? NUDGE_TEXT[change.reason],
              role: "user",
              timestamp: change.now,
            },
            origin: "nudge",
          },
        ],
      },
      change.now
    )
  );
}

/** Queue/dismiss and their exact command receipt share one durable write. */
function reduceSteerInput(file: SessionFile, change: Change<"input">): Reduced {
  const queue = file.queuedSteers ?? [];
  let queuedSteers: NonNullable<SessionFile["queuedSteers"]>;
  let turn: TurnId | null = null;
  if (change.input.kind === "dismiss-steer") {
    const target = change.input.steer;
    if (!queue.some((steer) => steer.id === target)) {
      return {
        next: file,
        result: { kind: "conflict", reason: "steer-not-queued" },
      };
    }
    queuedSteers = queue.filter((steer) => steer.id !== target);
  } else if (change.input.kind === "message") {
    if (
      hasPendingQuestion(file.entries) &&
      !change.queue &&
      file.turn.kind !== "unfinished"
    ) {
      return {
        next: file,
        result: { kind: "conflict", reason: "pending-question" },
      };
    }
    queuedSteers = [
      ...queue,
      {
        id: `input:${change.command}`,
        text: change.input.text,
        timestamp: change.now,
      },
    ];
    turn =
      change.queue || file.turn.kind === "unfinished"
        ? null
        : turnFor(change.command);
  } else {
    throw new Error("Only a learner message or queued dismissal belongs here.");
  }
  const receipt: CommandReceipt = {
    id: change.command,
    revision: file.revision + 1,
    turn,
  };
  const inputFile =
    file.teacherHandoff?.kind === "pending" && turn
      ? {
          ...file,
          teacherHandoff: {
            conclusionId: file.teacherHandoff.conclusionId,
            kind: "consumed" as const,
            turn,
          },
        }
      : file;
  const next = saved(
    inputFile,
    {
      commands: [
        ...file.commands,
        { fingerprint: fingerprint(change.input), receipt },
      ],
      queuedSteers,
      turn: turn
        ? { command: change.command, id: turn, kind: "unfinished" }
        : file.turn,
    },
    change.now
  );
  return {
    next,
    result: { kind: "accepted", receipt, startTurn: turn, view: toView(next) },
  };
}

function reduceDelivery(
  file: SessionFile,
  change: Change<"deliver-steers">
): Reduced {
  requireTurn(file, change.turn);
  if (!file.queuedSteers?.length || hasPendingQuestion(file.entries)) {
    return unchanged(file);
  }
  return committed(
    saved(
      file,
      {
        entries: [
          ...file.entries,
          ...file.queuedSteers.map(
            (steer): TranscriptEntry => ({
              id: steer.id,
              kind: "user",
              message: {
                content: steer.text,
                role: "user",
                timestamp: steer.timestamp,
              },
              origin: "learner",
            })
          ),
        ],
        queuedSteers: [],
      },
      change.now
    )
  );
}

export function reduce(
  file: SessionFile,
  change: RecordChange,
  labContext?: { id: string; spec: string }
): Reduced {
  if (file.courseSeal) {
    return {
      next: file,
      result: { kind: "conflict", reason: "finished-attempt" },
    };
  }
  switch (change.kind) {
    case "finish-course": {
      if (
        file.revision !== change.seal.expectedRevision ||
        file.turn.kind === "unfinished"
      ) {
        return {
          next: file,
          result: { kind: "conflict", reason: "stale-attempt" },
        };
      }
      // An earlier wall-clock reading cannot predate the saved revision or creation.
      const finishedAt = Math.max(
        change.seal.result.finishedAt,
        file.updatedAt,
        file.createdAt
      );
      const courseSeal = {
        ...change.seal,
        result: { ...change.seal.result, finishedAt },
      };
      return committed(saved(file, { courseSeal }, finishedAt));
    }
    case "deliver-steers":
      return reduceDelivery(file, change);
    case "compaction": {
      requireTurn(file, change.compaction.turn);
      if (
        change.revision !== file.revision ||
        file.entries.at(-1)?.id !== change.compaction.afterEntryId
      ) {
        throw new Error("Compaction was built from stale saved state.");
      }
      const compactions = [...(file.compactions ?? []), change.compaction];
      const problems = compactionProblems(file.entries, compactions);
      if (problems.length) {
        throw new Error(problems.join("; "));
      }
      return committed(
        saved(file, { compactions }, change.compaction.timestamp)
      );
    }
    case "input":
      return reduceInput(file, change, labContext);
    case "message-end":
      return reduceMessage(file, change);
    case "nudge":
      return reduceNudge(file, change);
    case "settle":
      return reduceSettle(file, change);
    case "teacher-handoff":
      return reduceTeacherHandoff(file, change);
    default: {
      const exhaustive: never = change;
      return exhaustive;
    }
  }
}
