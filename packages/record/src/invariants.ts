import { isDeepStrictEqual } from "node:util";
import {
  isQuestionTool,
  type QuestionEntry,
  questionFromCall,
} from "@learning-harness/questions";
import { Value } from "typebox/value";
import { compactionProblems } from "./compaction.ts";
import { courseAttemptProblem } from "./course-attempt.ts";
import { courseJudgmentProblems } from "./course-evidence.ts";
import type { SessionFile } from "./file.ts";
import { learningSessionIdFor } from "./ids.ts";
import type { TranscriptEntry } from "./index.ts";
import { associatedLabMaterial } from "./lab-material.ts";
import {
  courseLesson,
  type LessonPacket,
  lessonOutcomeProblem,
} from "./lesson.ts";
import { planFromMermaid, savedPlans } from "./plan.ts";
import { conclusionEvidence, limitationText } from "./probe-conclusion.ts";
import {
  admitSourceGrounded,
  lessonTarget,
  preparedTarget,
  savedPreparations,
  type Target,
} from "./probe-preparation.ts";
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
  questionsIn,
  runsTools,
  sameRef,
  type ToolEntry,
  toolCalls,
} from "./transcript.ts";

const faceKinds: Record<string, QuestionEntry["face"]["kind"]> = {
  ask_user_question: "ask",
  explain: "recall",
  probe: "probe",
  probe_finish_choice: "ask",
  probe_source_gap: "ask",
  quiz: "probe",
  recall: "recall",
};

function duplicates(values: readonly string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) !== index);
}

function savedCardsMatch(
  expected: readonly QuestionEntry[],
  saved: readonly QuestionEntry[],
  allowMissing: boolean
): boolean {
  // Only the final assistant without any saved results can be reposed on open.
  // Surviving cards must still match in full; do not repair a changed or extra card.
  const present = allowMissing
    ? expected.filter((card) =>
        saved.some((item) => item.source.ordinal === card.source.ordinal)
      )
    : expected;
  return isDeepStrictEqual(present, saved);
}

interface SavedCardOptions {
  readonly allowFinish: boolean;
  readonly allowMissing: boolean;
  readonly fixedTarget?: Target;
}

/** Only a missing/unexpected admitted card is an inconsistency; a refused call is legitimate. */
function admissionProblems(
  entry: AssistantEntry,
  before: readonly TranscriptEntry[],
  policy: "source-grounded" | "historical",
  mechanics: SessionFile["mechanics"],
  options: SavedCardOptions
): string[] {
  if (
    policy !== "source-grounded" ||
    before.some((item) => item.kind === "probe-handoff")
  ) {
    return [];
  }
  const admitted = admitSourceGrounded({
    allowFinish: options.allowFinish,
    ...(options.fixedTarget ? { fixedTarget: options.fixedTarget } : {}),
    askedAt: entry.message.timestamp,
    assistantId: entry.id,
    before,
    mechanics,
    message: entry.message,
    savedQuestions: entry.questions,
  });
  return savedCardsMatch(
    admitted.questions,
    entry.questions,
    options.allowMissing
  )
    ? []
    : [
        `${entry.id} has a question the source-grounded admission predicate would not save`,
      ];
}

function questionProblems(
  entry: AssistantEntry,
  before: readonly TranscriptEntry[],
  policy: "source-grounded" | "historical",
  mechanics: SessionFile["mechanics"],
  options: SavedCardOptions
): string[] {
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
  problems.push(
    ...admissionProblems(entry, before, policy, mechanics, options)
  );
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
    if (call && (call.name === "quiz" || call.name === "explain")) {
      const nodeIds =
        savedPlans(before)
          .at(-1)
          ?.tree.nodes.map((node) => node.id) ?? [];
      const built = questionFromCall(call, question.source, question.askedAt, {
        nodeIds,
      });
      if (
        !before.some((item) => item.kind === "probe-handoff") ||
        built.kind !== "valid" ||
        built.entry.face.nodeId !== question.face.nodeId ||
        built.entry.face.type !== question.face.type
      ) {
        problems.push(
          `teacher question ${question.id} has no valid save-time plan tag`
        );
      }
    } else if (
      question.face.nodeId !== undefined ||
      question.face.type !== undefined
    ) {
      problems.push(
        `non-teacher question ${question.id} carries a teaching tag`
      );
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

function teachingProblems(file: SessionFile): string[] {
  const problems: string[] = [];
  if (file.teacherHandoff && file.teacherHandoff.kind !== "none") {
    const handoff = file.teacherHandoff;
    if (
      !(
        conclusions(file.entries).some(
          (event) => event.id === handoff.conclusionId
        ) &&
        file.entries.some(
          (entry) =>
            entry.kind === "probe-handoff" &&
            entry.conclusionId === handoff.conclusionId
        )
      )
    ) {
      problems.push("teacher handoff has no durable conclusion/marker");
    }
  }
  for (const entry of file.entries) {
    if (
      entry.kind !== "tool" ||
      entry.message.toolName !== "plan_init" ||
      entry.message.isError ||
      Value.Check(probeRefusalSchema, entry.message.details)
    ) {
      continue;
    }
    const assistant = file.entries.find(
      (item) => item.id === entry.source.assistantId
    );
    const call =
      assistant?.kind === "assistant"
        ? toolCalls(assistant.message)[entry.source.ordinal]
        : undefined;
    const expected =
      typeof call?.arguments.mermaid === "string"
        ? planFromMermaid(call.arguments.mermaid)
        : null;
    if (
      file.teacherHandoff?.kind !== "consumed" ||
      !expected?.ok ||
      !isDeepStrictEqual(expected, entry.message.details)
    ) {
      problems.push(`plan result ${entry.id} is not its validated teacher map`);
    }
  }
  return problems;
}

function associationProblems(file: SessionFile): string[] {
  const material = file.entries.filter(
    (candidate) =>
      candidate.kind === "user" && candidate.origin === "lab-material"
  );
  const { association } = file;
  if (!association) {
    return material.length ? ["material without association"] : [];
  }
  const [entry] = material;
  if (
    material.length !== 1 ||
    entry?.kind !== "user" ||
    entry.id !== association.materialEntryId ||
    entry.message.content !==
      associatedLabMaterial(association.lab, association.spec)
  ) {
    return ["association does not match exact material"];
  }
  const prefix = "lab-material:";
  const command = entry.id.startsWith(prefix)
    ? entry.id.slice(prefix.length)
    : null;
  const receipt = file.commands.find((item) => item.receipt.id === command);
  if (
    !receipt ||
    receipt.fingerprint !==
      JSON.stringify({ kind: "use-lab", lab: association.lab })
  ) {
    return ["association has no exact accepted command"];
  }
  return [];
}

function steerProblems(file: SessionFile): string[] {
  const queued = file.queuedSteers ?? [];
  const problems = duplicates(queued.map((steer) => steer.id)).map(
    (id) => `two queued steers have id ${id}`
  );
  for (const steer of queued) {
    const accepted = file.commands.some(
      (command) =>
        steer.id === `input:${command.receipt.id}` &&
        command.fingerprint ===
          JSON.stringify({ kind: "message", text: steer.text })
    );
    if (!accepted || file.entries.some((entry) => entry.id === steer.id)) {
      problems.push(`queued steer ${steer.id} has no exclusive accepted input`);
    }
  }
  return problems;
}

function conclusionProblems(file: SessionFile): string[] {
  if (!file.probeConclusionPolicy) {
    return [];
  }
  return file.entries.flatMap((entry, index) => {
    if (
      entry.kind !== "tool" ||
      entry.message.toolName !== PROBE_DONE ||
      entry.message.isError ||
      !Value.Check(probeSuccessSchema, entry.message.details)
    ) {
      return [];
    }
    const prefix = file.entries.slice(0, index);
    const batch = batches(prefix).at(-1);
    const call = batch?.calls.find((item) =>
      sameRef(item.ref, entry.source)
    )?.call;
    if (!call) {
      return ["completion has no owning call"];
    }
    const input = call.arguments as unknown as {
      assessment: import("./index.ts").ProbeAssessment;
      completion?: unknown;
    };
    const checked = conclusionEvidence(prefix, input, {
      mutates:
        batch?.calls.some((item) => item.call.name === "probe_prepare") ??
        false,
    });
    if (!checked.ok) {
      return [checked.error];
    }
    const expected =
      checked.completion.kind === "partial"
        ? {
            ...input.assessment,
            forLearner: `${input.assessment.forLearner ?? ""}\n\nAssessment limits:\n${limitationText(checked.completion)}`,
          }
        : input.assessment;
    return isDeepStrictEqual(
      checked.completion,
      entry.message.details.event.completion
    ) && isDeepStrictEqual(expected, entry.message.details.event.assessment)
      ? []
      : ["conclusion differs from its canonical completion and limits"];
  });
}
function courseLessonProblems(
  file: SessionFile,
  lesson: LessonPacket | undefined
): string[] {
  const entries = file.entries.filter(
    (entry) => entry.kind === "user" && entry.origin === "lesson-material"
  );
  if (!entries.length) {
    return file.courseEvidencePolicy
      ? ["course evidence requires a course lesson"]
      : [];
  }
  if (
    !lesson ||
    entries.length !== 1 ||
    file.entries[0]?.id !== "lesson-material" ||
    file.kind !== "learning"
  ) {
    return ["course lesson packet must be the immutable creation entry"];
  }
  if (
    file.courseEvidencePolicy &&
    (file.mechanics !== "choice" ||
      !file.probePolicy ||
      !file.probeConclusionPolicy)
  ) {
    return [
      "course evidence requires the existing source-grounded choice conclusion policy",
    ];
  }
  const preparations = savedPreparations(file.entries);
  const problems = preparations.flatMap((preparation) => {
    const problem = lessonOutcomeProblem(lesson, preparation.criteria);
    return problem ? [problem] : [];
  });
  if (
    preparations.some(
      (preparation) =>
        preparation.goal !== lesson.goal || preparation.targetRevision !== 1
    )
  ) {
    problems.push("course lesson target is fixed");
  }
  if (
    file.entries.some(
      (entry) =>
        entry.kind === "tool" &&
        !entry.message.isError &&
        (entry.message.details as { kind?: string } | undefined)?.kind ===
          "probe-target"
    )
  ) {
    problems.push("course lesson target cannot reopen");
  }
  return problems;
}

function courseTeachingProblems(
  file: SessionFile,
  lesson: LessonPacket | undefined,
  allowMissingFinalCards: boolean
): string[] {
  if (!file.courseEvidencePolicy) {
    return [];
  }
  const handoff = file.entries.findIndex(
    (entry) => entry.kind === "probe-handoff"
  );
  if (handoff < 0) {
    return [];
  }
  return file.entries.flatMap((entry, index) => {
    if (index <= handoff || entry.kind !== "assistant") {
      return [];
    }
    const expected = questionsIn({
      askedAt: entry.message.timestamp,
      assistantId: entry.id,
      before: file.entries.slice(0, index),
      courseEvidencePolicy: file.courseEvidencePolicy,
      courseOutcomes: lesson?.outcomes.length ?? 0,
      mechanics: file.mechanics,
      message: entry.message,
    });
    return savedCardsMatch(
      expected,
      entry.questions,
      allowMissingFinalCards && index === file.entries.length - 1
    )
      ? []
      : ["saved course teaching card does not match its authored question"];
  });
}

export function fileProblems(
  file: SessionFile,
  allowMissingFinalCards: boolean
): string[] {
  const { entries } = file;
  const lesson = courseLesson(entries);
  const [first] = entries;
  const fixedTarget =
    lesson && first?.kind === "user" && first.origin === "lesson-material"
      ? lessonTarget(lesson)
      : undefined;
  return [
    ...(file.probeConclusionPolicy &&
    (file.mechanics !== "choice" ||
      !file.probePolicy ||
      file.kind !== "learning")
      ? ["answer-evidence policy requires source-grounded choice learning"]
      : []),
    ...courseLessonProblems(file, lesson),
    ...[courseAttemptProblem(file, lesson)].filter(
      (problem) => problem !== undefined
    ),
    ...courseJudgmentProblems(file.courseEvidencePolicy, entries, lesson),
    ...courseTeachingProblems(file, lesson, allowMissingFinalCards),
    ...steerProblems(file),
    ...compactionProblems(entries, file.compactions),
    ...((file.kind === "practice") !== (file.practice !== undefined) ||
    (file.practice &&
      (file.probePolicy ||
        file.association ||
        file.practice.source === file.id))
      ? [
          "practice requires its own material and no learning policy or lab association",
        ]
      : []),
    ...(file.id !== learningSessionIdFor(file.createId) ||
    associationProblems(file).length > 0
      ? ["learning identity or material does not match its neutral record"]
      : []),
    ...duplicates(entries.map((entry) => entry.id)).map(
      (id) => `two entries have id ${id}`
    ),
    ...entries.flatMap((entry, index) => {
      if (entry.kind === "assistant") {
        return questionProblems(
          entry,
          entries.slice(0, index),
          file.probePolicy ? "source-grounded" : "historical",
          file.mechanics,
          {
            allowFinish: file.probeConclusionPolicy !== undefined,
            allowMissing:
              allowMissingFinalCards && index === entries.length - 1,
            ...(fixedTarget ? { fixedTarget } : {}),
          }
        );
      }
      const problem =
        entry.kind === "tool" ? toolProblem(entries, index, entry) : undefined;
      return problem ? [problem] : [];
    }),
    ...batches(entries).flatMap(batchProblems),
    ...entries.flatMap((entry, index) =>
      entry.kind === "tool" &&
      entry.message.toolName === PROBE_DONE &&
      !entry.message.isError &&
      Value.Check(probeSuccessSchema, entry.message.details) &&
      file.probePolicy &&
      !preparedTarget(entries.slice(0, index))
        ? ["a source-grounded conclusion has no accepted preparation"]
        : []
    ),
    ...conclusionProblems(file),
    ...handoffProblems(entries),
    ...teachingProblems(file),
    ...duplicates(file.commands.map((command) => command.receipt.id)).map(
      (id) => `command ${id} has two receipts`
    ),
  ];
}
