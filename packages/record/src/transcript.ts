import type { AssistantMessage, ToolCall } from "@earendil-works/pi-ai";
import {
  type CallRef,
  isQuestionTool,
  type LearnerAnswer,
  type Mechanics,
  type QuestionEntry,
  questionFromCall,
  questionTools,
} from "@learning-harness/questions";
import { Value } from "typebox/value";
import { attemptNumber } from "./course-attempt.ts";
import type { SessionFile } from "./file.ts";
import type {
  ProbeConcluded,
  QuestionState,
  RecordView,
  TranscriptEntry,
  TurnId,
} from "./index.ts";
import { courseLesson } from "./lesson.ts";
import { savedPlans } from "./plan.ts";
import { admitSourceGrounded } from "./probe-preparation.ts";
import { answerDetailsSchema, probeSuccessSchema } from "./schema.ts";
import {
  HANDOFF_TEXT,
  QUESTION_INTERRUPTED_TEXT,
  TOOL_INTERRUPTED_TEXT,
} from "./texts.ts";
import { learningTitle } from "./title.ts";

/** Course checks may deliberately be off-outcome (e.g. a prerequisite).
 * null is an explicit non-outcome, not a guessed mapping. */
function courseTeachingQuestion(
  call: ToolCall,
  outcomeCount: () => number
): boolean {
  const { courseOutcome, type } = call.arguments;
  if ((call.name !== "quiz" && call.name !== "explain") || type !== "check") {
    return courseOutcome === undefined;
  }
  return (
    courseOutcome === null ||
    (typeof courseOutcome === "number" &&
      Number.isInteger(courseOutcome) &&
      courseOutcome >= 1 &&
      courseOutcome <= outcomeCount())
  );
}

export type AssistantEntry = Extract<TranscriptEntry, { kind: "assistant" }>;
export type ToolEntry = Extract<TranscriptEntry, { kind: "tool" }>;

export const PROBE_DONE = "probe_done";

export interface Call {
  readonly call: ToolCall;
  readonly question: QuestionEntry | undefined;
  readonly ref: CallRef;
  readonly result: ToolEntry | undefined;
}

export interface Batch {
  readonly afterConclusion: boolean;
  readonly afterHandoff: boolean;
  readonly assistant: AssistantEntry;
  readonly calls: readonly Call[];
  readonly end: number;
}

/** pi-ai drops error and aborted responses from the wire, and Pi runs none of their calls. */
export function runsTools(message: AssistantMessage): boolean {
  return message.stopReason !== "error" && message.stopReason !== "aborted";
}

export function toolCalls(message: AssistantMessage): readonly ToolCall[] {
  return message.content.flatMap((block) =>
    block.type === "toolCall" ? [block] : []
  );
}

export function sameRef(left: CallRef, right: CallRef): boolean {
  return (
    left.assistantId === right.assistantId && left.ordinal === right.ordinal
  );
}

export function batches(entries: readonly TranscriptEntry[]): Batch[] {
  const found: Batch[] = [];
  let afterConclusion = false;
  let afterHandoff = false;
  for (const [index, entry] of entries.entries()) {
    afterConclusion ||= conclusionIn(entry) !== undefined;
    afterHandoff ||= entry.kind === "probe-handoff";
    if (entry.kind !== "assistant" || !runsTools(entry.message)) {
      continue;
    }
    const results: ToolEntry[] = [];
    let end = index + 1;
    for (let next = entries[end]; next?.kind === "tool"; next = entries[end]) {
      results.push(next);
      end += 1;
    }
    const calls = toolCalls(entry.message).map((call, ordinal) => ({
      call,
      question: entry.questions.find((q) => q.source.ordinal === ordinal),
      ref: { assistantId: entry.id, ordinal },
      result: results.find((result) => result.source.ordinal === ordinal),
    }));
    found.push({ afterConclusion, afterHandoff, assistant: entry, calls, end });
  }
  return found;
}

export function questionsIn(input: {
  readonly assistantId: string;
  readonly askedAt: number;
  readonly before: readonly TranscriptEntry[];
  readonly mechanics: Mechanics;
  readonly courseEvidencePolicy?: RecordView["courseEvidencePolicy"];
  readonly courseOutcomes?: number;
  readonly message: AssistantMessage;
  readonly probeConclusionPolicy?: import("./probe-conclusion-schema.ts").ConclusionPolicy;
  readonly probePolicy?: "source-grounded" | "historical";
  readonly savedQuestions?: readonly QuestionEntry[];
}): QuestionEntry[] {
  if (!runsTools(input.message) || input.message.stopReason === "length") {
    return [];
  }
  const teaching = input.before.some((entry) => entry.kind === "probe-handoff");
  // New-policy probing admits graded cards only from an earlier accepted receipt; the shared
  // predicate also refuses a same-batch read/prepare/check or a used receipt.
  if (input.probePolicy === "source-grounded" && !teaching) {
    return [
      ...admitSourceGrounded({
        allowFinish: input.probeConclusionPolicy !== undefined,
        askedAt: input.askedAt,
        assistantId: input.assistantId,
        before: input.before,
        mechanics: input.mechanics,
        message: input.message,
        ...(input.savedQuestions
          ? { savedQuestions: input.savedQuestions }
          : {}),
      }).questions,
    ];
  }
  // The running prober cannot pose after its own conclusion; only the teacher can.
  if (conclusions(input.before).length > 0 && !teaching) {
    return [];
  }
  const nodeIds =
    savedPlans(input.before)
      .at(-1)
      ?.tree.nodes.map((node) => node.id) ?? [];
  const offered = new Set(
    questionTools(
      input.mechanics,
      teaching ? { nodeIds: () => nodeIds } : undefined,
      teaching && input.courseEvidencePolicy !== undefined
    ).map((tool) => tool.name)
  );
  let outcomes = input.courseOutcomes;
  const outcomeCount = () => {
    outcomes ??= courseLesson(input.before)?.outcomes.length ?? 0;
    return outcomes;
  };
  return toolCalls(input.message).flatMap((call, ordinal) => {
    if (!offered.has(call.name)) {
      return [];
    }
    if (
      teaching &&
      input.courseEvidencePolicy &&
      !courseTeachingQuestion(call, outcomeCount)
    ) {
      return [];
    }
    const built = questionFromCall(
      call,
      { assistantId: input.assistantId, ordinal },
      input.askedAt,
      { nodeIds }
    );
    return built.kind === "valid" &&
      (!built.entry.face.nodeId || nodeIds.includes(built.entry.face.nodeId))
      ? [built.entry]
      : [];
  });
}

export function answerIn(
  question: QuestionEntry,
  result: ToolEntry
): LearnerAnswer | undefined {
  const { details, isError } = result.message;
  return !isError &&
    Value.Check(answerDetailsSchema, details) &&
    details.question === question.id
    ? details.answer
    : undefined;
}

function resultText(result: ToolEntry): string {
  return result.message.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n");
}

export function questionStates(
  entries: readonly TranscriptEntry[]
): QuestionState[] {
  return batches(entries).flatMap((batch) =>
    batch.calls.flatMap(({ question, result }): QuestionState[] => {
      if (!question) {
        return [];
      }
      if (!result) {
        return [{ entry: question, kind: "pending" }];
      }
      const answer = answerIn(question, result);
      return answer
        ? [{ answer, entry: question, kind: "answered" }]
        : [{ entry: question, kind: "rejected", reason: resultText(result) }];
    })
  );
}

/** Actionable refusal for one call of an already-saved assistant message; the same predicate
 * the record used when it declined to save a card. */
export function questionRefusal(
  view: RecordView,
  assistantId: string,
  call: ToolCall
): string | undefined {
  const index = view.entries.findLastIndex(
    (entry) => entry.kind === "assistant" && entry.id === assistantId
  );
  const batch = view.entries[index];
  if (batch?.kind !== "assistant") {
    throw new Error(
      `Tool call ${call.id} belongs to no saved assistant message.`
    );
  }
  const teaching = view.entries
    .slice(0, index)
    .some((entry) => entry.kind === "probe-handoff");
  if (
    teaching &&
    view.courseEvidencePolicy &&
    !courseTeachingQuestion(
      call,
      () => courseLesson(view.entries.slice(0, index))?.outcomes.length ?? 0
    )
  ) {
    return "Set courseOutcome to a 1-based outcome from the saved lesson for a check; do not set it for predictions or asks.";
  }
  if (view.probePolicy !== "source-grounded" || teaching) {
    return;
  }
  const ordinal = toolCalls(batch.message).findIndex(
    (candidate) => candidate.id === call.id
  );
  return admitSourceGrounded({
    allowFinish: view.probeConclusionPolicy !== undefined,
    askedAt: batch.message.timestamp,
    assistantId,
    before: view.entries.slice(0, index),
    mechanics: view.mechanics,
    message: batch.message,
    savedQuestions: batch.questions,
  }).refusals.get(ordinal);
}

export function hasPendingQuestion(
  entries: readonly TranscriptEntry[]
): boolean {
  return questionStates(entries).some((state) => state.kind === "pending");
}

function conclusionIn(entry: TranscriptEntry): ProbeConcluded | undefined {
  if (
    entry.kind !== "tool" ||
    entry.message.toolName !== PROBE_DONE ||
    entry.message.isError
  ) {
    return;
  }
  const { details } = entry.message;
  return Value.Check(probeSuccessSchema, details) ? details.event : undefined;
}

export function conclusions(
  entries: readonly TranscriptEntry[]
): ProbeConcluded[] {
  return entries.flatMap((entry) => {
    const event = conclusionIn(entry);
    return event ? [event] : [];
  });
}

export function concludedIn(
  entries: readonly TranscriptEntry[],
  turn: TurnId
): boolean {
  return entries.some(
    (entry) =>
      entry.kind === "tool" &&
      entry.turn === turn &&
      conclusionIn(entry) !== undefined
  );
}

export function lastRole(
  entries: readonly TranscriptEntry[]
): "assistant" | "user" | "toolResult" | null {
  for (const entry of entries.toReversed()) {
    switch (entry.kind) {
      case "assistant":
        if (runsTools(entry.message)) {
          return "assistant";
        }
        break;
      case "tool":
        return "toolResult";
      case "user":
      case "probe-handoff":
        return "user";
      default: {
        const exhaustive: never = entry;
        return exhaustive;
      }
    }
  }
  return null;
}

export function handoffId(conclusionId: string): string {
  return `handoff:${conclusionId}`;
}

export function withHandoff(
  entries: readonly TranscriptEntry[],
  now: number
): readonly TranscriptEntry[] {
  const [conclusion] = conclusions(entries);
  if (
    !conclusion ||
    entries.some(
      (entry) =>
        entry.kind === "probe-handoff" && entry.conclusionId === conclusion.id
    )
  ) {
    return entries;
  }
  return [
    ...entries,
    {
      conclusionId: conclusion.id,
      content: HANDOFF_TEXT,
      id: handoffId(conclusion.id),
      kind: "probe-handoff",
      timestamp: now,
    },
  ];
}

function interrupted(
  assistant: AssistantEntry,
  { call, ref }: Call,
  now: number
): ToolEntry {
  return {
    id: `interrupted:${ref.assistantId}:${ref.ordinal}`,
    kind: "tool",
    message: {
      content: [
        {
          text: isQuestionTool(call.name)
            ? QUESTION_INTERRUPTED_TEXT
            : TOOL_INTERRUPTED_TEXT,
          type: "text",
        },
      ],
      details: { kind: "interrupted" },
      isError: true,
      role: "toolResult",
      timestamp: now,
      toolCallId: call.id,
      toolName: call.name,
    },
    source: ref,
    turn: assistant.turn,
  };
}

function finalBatchEnd(entries: readonly TranscriptEntry[]): number {
  let end = entries.length;
  while (entries[end - 1]?.kind === "probe-handoff") {
    end -= 1;
  }
  return end;
}

export function closeDangling(
  entries: readonly TranscriptEntry[],
  keep: (call: Call, batch: Batch, finalBatch: boolean) => boolean,
  now: number
): {
  readonly closed: CallRef[];
  readonly entries: readonly TranscriptEntry[];
} {
  const finalEnd = finalBatchEnd(entries);
  const inserts = batches(entries).map((batch) => ({
    at: batch.end,
    results: batch.calls
      .filter(
        (call) => !(call.result || keep(call, batch, batch.end === finalEnd))
      )
      .map((call) => interrupted(batch.assistant, call, now)),
  }));
  const closed = inserts.flatMap(({ results }) =>
    results.map((result) => result.source)
  );
  if (closed.length === 0) {
    return { closed, entries };
  }
  const next: TranscriptEntry[] = [];
  let from = 0;
  for (const { at, results } of inserts) {
    next.push(...entries.slice(from, at), ...results);
    from = at;
  }
  next.push(...entries.slice(from));
  return { closed, entries: next };
}

export function keepFinalQuestions(
  call: Call,
  batch: Batch,
  finalBatch: boolean
): boolean {
  return (
    finalBatch &&
    (!batch.afterConclusion || batch.afterHandoff) &&
    call.question !== undefined
  );
}

/** LearnHarness src/core/phases.ts phaseAt3Lh at 713377f: raw tagged CALLS,
 * including failed/retried calls, mark teaching after the durable conclusion. */
export function learningPhase(
  entries: readonly TranscriptEntry[]
): "probe" | "plan" | "teach" {
  let phase: "probe" | "plan" | "teach" = "probe";
  for (const entry of entries) {
    if (phase === "probe" && conclusionIn(entry)) {
      phase = "plan";
    } else if (
      phase === "plan" &&
      entry.kind === "assistant" &&
      toolCalls(entry.message).some(
        (call) =>
          (call.name === "quiz" || call.name === "explain") &&
          typeof call.arguments.nodeId === "string" &&
          call.arguments.nodeId.length > 0
      )
    ) {
      phase = "teach";
    }
  }
  return phase;
}

/** Entry-derived state at a saved boundary; later metadata cannot leak into a checkpoint. */
export function prefixView(view: RecordView, through: number): RecordView {
  const entries = view.entries.slice(0, through + 1);
  const plans = savedPlans(entries);
  const phaseEvents = conclusions(entries);
  const { lab, ...base } = view;
  const handoff = view.teacherHandoff;
  let teacherHandoff: RecordView["teacherHandoff"] = { kind: "none" };
  if (
    handoff.kind !== "none" &&
    phaseEvents.some((event) => event.id === handoff.conclusionId)
  ) {
    teacherHandoff =
      handoff.kind === "consumed" &&
      entries.some(
        (entry) =>
          (entry.kind === "assistant" || entry.kind === "tool") &&
          entry.turn === handoff.turn
      )
        ? handoff
        : {
            automatic: false,
            conclusionId: handoff.conclusionId,
            kind: "pending",
          };
  }
  return {
    ...base,
    ...(lab &&
    entries.some(
      (entry) => entry.kind === "user" && entry.origin === "lab-material"
    )
      ? { lab }
      : {}),
    currentPlan: plans.at(-1) ?? null,
    entries,
    phaseEvents,
    plans,
    questions: questionStates(entries),
    teacherHandoff,
  };
}

export function toView(file: SessionFile): RecordView {
  const lesson = courseLesson(file.entries);
  const number = lesson && attemptNumber(file.createId, lesson);
  return {
    ...(file.compactions ? { compactions: file.compactions } : {}),
    ...(lesson ? { lesson } : {}),
    ...(file.practice ? { practice: file.practice } : {}),
    ...(number
      ? {
          courseAttempt: {
            number,
            ...(file.courseBuild === undefined
              ? {}
              : { build: file.courseBuild }),
            ...(file.courseSeal ? { seal: file.courseSeal } : {}),
          },
        }
      : {}),
    ...(file.courseEvidencePolicy
      ? { courseEvidencePolicy: file.courseEvidencePolicy }
      : {}),
    contextLayout: file.contextLayout ? "event-anchored" : "legacy",
    currentPlan: savedPlans(file.entries).at(-1) ?? null,
    entries: file.entries,
    id: file.id,
    kind: file.kind,
    plans: savedPlans(file.entries),
    teacherHandoff: file.teacherHandoff ?? { kind: "none" },
    title:
      lesson?.title ??
      (file.practice
        ? `Practice: ${file.practice.title}`
        : learningTitle(file.entries)),
    ...(file.association ? { lab: file.association.lab } : {}),
    mechanics: file.mechanics,
    phaseEvents: conclusions(file.entries),
    ...(file.probeConclusionPolicy
      ? { probeConclusionPolicy: file.probeConclusionPolicy }
      : {}),
    probePolicy: file.probePolicy ? "source-grounded" : "historical",
    questions: questionStates(file.entries),
    queuedSteers: file.queuedSteers ?? [],
    revision: file.revision,
    turn: file.turn,
  };
}
