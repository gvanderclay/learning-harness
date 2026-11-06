import {
  isQuestionTool,
  type QuestionEntry,
} from "@learning-harness/questions";
import { Value } from "typebox/value";
import type { SessionFile } from "./file.ts";
import { learningSessionIdFor } from "./ids.ts";
import type { TranscriptEntry } from "./index.ts";
import {
  answerDetailsSchema,
  probeRefusalSchema,
  probeSuccessSchema,
} from "./schema.ts";
import {
  type AssistantEntry,
  type Batch,
  batches,
  conclusions,
  handoffId,
  PROBE_DONE,
  runsTools,
  sameRef,
  type ToolEntry,
  toolCalls,
} from "./transcript.ts";

const faceKinds: Record<string, QuestionEntry["face"]["kind"]> = {
  ask_user_question: "ask",
  probe: "probe",
  recall: "recall",
};

function duplicates(values: readonly string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) !== index);
}

function questionProblems(entry: AssistantEntry): string[] {
  const calls = toolCalls(entry.message);
  if (
    entry.questions.length > 0 &&
    (!runsTools(entry.message) || entry.message.stopReason === "length")
  ) {
    return [`${entry.id} has questions but its calls never ran`];
  }
  const problems = duplicates(
    entry.questions.map((question) => String(question.source.ordinal))
  ).map((ordinal) => `${entry.id} has two questions for call ${ordinal}`);
  for (const question of entry.questions) {
    const call = calls[question.source.ordinal];
    const expectedId = JSON.stringify([entry.id, question.source.ordinal]);
    if (
      question.source.assistantId !== entry.id ||
      question.id !== expectedId ||
      !call ||
      !isQuestionTool(call.name) ||
      faceKinds[call.name] !== question.face.kind ||
      question.face.kind !== question.key.kind
    ) {
      problems.push(`question ${question.id} does not match its call`);
    }
  }
  return problems;
}

function owner(
  entries: readonly TranscriptEntry[],
  index: number
): AssistantEntry | undefined {
  for (let at = index - 1; at >= 0; at -= 1) {
    const entry = entries[at];
    if (entry?.kind !== "tool") {
      return entry?.kind === "assistant" ? entry : undefined;
    }
  }
}

function toolProblem(
  entries: readonly TranscriptEntry[],
  index: number,
  entry: ToolEntry
): string | undefined {
  const assistant = owner(entries, index);
  if (!(assistant && runsTools(assistant.message))) {
    return `tool result ${entry.id} follows no assistant that ran tools`;
  }
  const call = toolCalls(assistant.message)[entry.source.ordinal];
  if (
    entry.source.assistantId !== assistant.id ||
    call?.id !== entry.message.toolCallId ||
    call.name !== entry.message.toolName
  ) {
    return `tool result ${entry.id} answers no call of ${assistant.id}`;
  }
}

function resultProblem({
  call,
  question,
  result,
}: Batch["calls"][number]): string | undefined {
  if (!result || result.message.isError) {
    return;
  }
  const { details } = result.message;
  if (question) {
    return Value.Check(answerDetailsSchema, details) &&
      details.question === question.id
      ? undefined
      : `question ${question.id} has a result that is not its answer`;
  }
  if (call.name !== PROBE_DONE) {
    return;
  }
  if (Value.Check(probeSuccessSchema, details)) {
    return sameRef(details.event.source, result.source)
      ? undefined
      : `conclusion ${details.event.id} names another call`;
  }
  return Value.Check(probeRefusalSchema, details)
    ? undefined
    : `${PROBE_DONE} result ${result.id} is neither a conclusion nor a refusal`;
}

function batchProblems(batch: Batch): string[] {
  const ordinals = batch.calls.flatMap(({ result }) =>
    result ? [String(result.source.ordinal)] : []
  );
  const callIds = batch.calls.map(({ call }) => call.id);
  return [
    ...duplicates(callIds).map(
      (id) => `${batch.assistant.id} has two calls with id ${id}`
    ),
    ...batch.calls.flatMap((call) => {
      const problem = resultProblem(call);
      return problem ? [problem] : [];
    }),
    ...(ordinals.length === new Set(ordinals).size
      ? []
      : [`${batch.assistant.id} has two results for one call`]),
  ];
}

function handoffProblems(entries: readonly TranscriptEntry[]): string[] {
  const concluded = conclusions(entries).map((event) => event.id);
  const handoffs = entries.flatMap((entry) =>
    entry.kind === "probe-handoff" ? [entry] : []
  );
  return [
    ...(concluded.length > 1 ? ["the probe concluded more than once"] : []),
    ...handoffs.flatMap((handoff) =>
      concluded.includes(handoff.conclusionId) &&
      handoff.id === handoffId(handoff.conclusionId)
        ? []
        : [`handoff ${handoff.id} follows no conclusion`]
    ),
    ...duplicates(handoffs.map((handoff) => handoff.conclusionId)).map(
      (id) => `conclusion ${id} has two handoffs`
    ),
  ];
}

export function fileProblems(file: SessionFile): string[] {
  const { entries } = file;
  return [
    ...(file.version === 2 &&
    (file.id !== learningSessionIdFor(file.createId) ||
      entries.some(
        (entry) => entry.kind === "user" && entry.origin === "lab-material"
      ))
      ? ["learning identity or material does not match its neutral record"]
      : []),
    ...duplicates(entries.map((entry) => entry.id)).map(
      (id) => `two entries have id ${id}`
    ),
    ...entries.flatMap((entry, index) => {
      if (entry.kind === "assistant") {
        return questionProblems(entry);
      }
      const problem =
        entry.kind === "tool" ? toolProblem(entries, index, entry) : undefined;
      return problem ? [problem] : [];
    }),
    ...batches(entries).flatMap(batchProblems),
    ...handoffProblems(entries),
    ...duplicates(file.commands.map((command) => command.receipt.id)).map(
      (id) => `command ${id} has two receipts`
    ),
  ];
}
