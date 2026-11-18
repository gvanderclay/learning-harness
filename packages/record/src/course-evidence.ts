import { createHash } from "node:crypto";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import type { TranscriptEntry } from "./index.ts";
import { courseLesson, lessonOutcomeProblem } from "./lesson.ts";
import { currentPreparation, savedReceipts } from "./probe-preparation.ts";
import { answerIn, batches, type Call } from "./transcript.ts";

export interface CourseEvidencePolicy {
  readonly version: 1;
}

export const COURSE_EVIDENCE_TOOL = "course_record_evidence";
export const courseEvidenceInput = Type.Object(
  {
    answerRef: Type.String({
      description: "Exact answerRef in Pending course evidence.",
      minLength: 1,
    }),
    assistance: Type.Union(
      [
        Type.Literal("unaided"),
        Type.Literal("hinted"),
        Type.Literal("uncertain"),
      ],
      {
        description:
          "Did help make this specific answer easier before submission? Ordinary earlier instruction alone is not a hint.",
      }
    ),
    rationale: Type.String({
      description: "One private sentence explaining your judgments.",
      maxLength: 500,
      minLength: 1,
    }),
    standard: Type.Union(
      [
        Type.Literal("at-standard"),
        Type.Literal("below-standard"),
        Type.Literal("uncertain"),
      ],
      {
        description:
          "Judge the question's demand against the outcome and lesson standard, not the quality of this response.",
      }
    ),
    verdict: Type.Union(
      [
        Type.Literal("use-choice-result"),
        Type.Literal("correct"),
        Type.Literal("incorrect"),
        Type.Literal("partial"),
        Type.Literal("uncertain"),
      ],
      {
        description:
          "For a choice use use-choice-result. For own words compare strictly with the saved committed answer; allow equivalent wording.",
      }
    ),
  },
  { additionalProperties: false }
);

const judgmentSchema = Type.Object(
  {
    ...courseEvidenceInput.properties,
    outcome: Type.Integer({ minimum: 1 }),
    question: Type.String(),
    seal: Type.String({ pattern: "^[a-f0-9]{64}$" }),
    version: Type.Literal(1),
  },
  { additionalProperties: false }
);
type EvidenceJudgment = Static<typeof judgmentSchema>;

export interface CourseAnswerEvidence {
  readonly answer: NonNullable<ReturnType<typeof answerIn>>;
  readonly answerRef: string;
  readonly judgment?: EvidenceJudgment;
  /** 1-based position in this attempt's saved packet, not a mutable course outline. */
  readonly outcome: number | null;
  readonly phase: "probe" | "teach";
  readonly question: NonNullable<
    ReturnType<typeof batches>[number]["calls"][number]["question"]
  >;
  readonly source:
    | "sourced"
    | "unsourced"
    | "superseded"
    | "unbound"
    | "teaching";
}

function judgments(
  entries: readonly TranscriptEntry[]
): ReadonlyMap<string, EvidenceJudgment> {
  const saved = new Map<string, EvidenceJudgment>();
  for (const entry of entries) {
    if (
      entry.kind !== "tool" ||
      entry.message.isError ||
      entry.message.toolName !== COURSE_EVIDENCE_TOOL ||
      !Value.Check(judgmentSchema, entry.message.details)
    ) {
      continue;
    }
    // Append and decode both verify the entire server-built value, including absence
    // of duplicates. Do not cast arbitrary companion tool results into evidence.
    const { details } = entry.message;
    saved.set(details.answerRef, details);
  }
  return saved;
}

export function evidenceFormat({
  answer,
  outcome,
  question,
}: CourseAnswerEvidence): "choice" | "own-words" | undefined {
  if (
    outcome === null ||
    question.face.type === "predict" ||
    answer.kind === "skipped" ||
    answer.kind !== question.key.kind ||
    answer.dontKnow ||
    answer.other
  ) {
    return;
  }
  if (answer.kind === "recall" && answer.text.trim()) {
    return "own-words";
  }
  if (answer.kind === "probe" && answer.values.length > 0) {
    return "choice";
  }
}

function answeredCard({ question, result }: Call) {
  if (
    !(question && result?.id.startsWith("answer:")) ||
    question.face.kind === "ask"
  ) {
    return;
  }
  const answer = answerIn(question, result);
  return answer ? { answer, answerRef: result.id, question } : undefined;
}

export function courseAnswerEvidence(
  entries: readonly TranscriptEntry[]
): CourseAnswerEvidence[] {
  const lesson = courseLesson(entries);
  if (!lesson) {
    return [];
  }
  const saved = judgments(entries);
  const latestBrief = currentPreparation(entries)?.id;
  const result: CourseAnswerEvidence[] = [];
  // Preserve durable answer order (not wall-clock sort, tool IDs, or judgment order).
  const indices = new Map(entries.map(({ id }, index) => [id, index]));
  for (const batch of batches(entries)) {
    for (const call of batch.calls) {
      const answered = answeredCard(call);
      if (!answered) {
        continue;
      }
      const binding = batch.afterHandoff
        ? teachingBinding(
            call.call.arguments.courseOutcome,
            lesson.outcomes.length
          )
        : probeBinding(
            entries.slice(0, indices.get(batch.assistant.id)),
            call.call.arguments.supportReceipt,
            latestBrief
          );
      const judgment = saved.get(answered.answerRef);
      result.push({
        ...answered,
        phase: batch.afterHandoff ? "teach" : "probe",
        ...binding,
        ...(judgment ? { judgment } : {}),
      });
    }
  }
  return result.sort(
    (left, right) =>
      (indices.get(left.answerRef) ?? 0) - (indices.get(right.answerRef) ?? 0)
  );
}

function teachingBinding(
  authored: unknown,
  length: number
): Pick<CourseAnswerEvidence, "outcome" | "source"> {
  return {
    outcome:
      typeof authored === "number" &&
      Number.isInteger(authored) &&
      authored >= 1 &&
      authored <= length
        ? authored
        : null,
    source: "teaching",
  };
}

function probeBinding(
  before: readonly TranscriptEntry[],
  receiptId: unknown,
  latestBrief: string | undefined
): Pick<CourseAnswerEvidence, "outcome" | "source"> {
  const lesson = courseLesson(before);
  const brief = currentPreparation(before);
  const receipt = savedReceipts(before).find((item) => item.id === receiptId);
  if (
    !(lesson && brief && receipt) ||
    receipt.briefId !== brief.id ||
    lessonOutcomeProblem(lesson, brief.criteria)
  ) {
    return { outcome: null, source: "unbound" };
  }
  const index = brief.criteria.findIndex(
    (criterion) => criterion.id === receipt.criterionId
  );
  if (index < 0) {
    return { outcome: null, source: "unbound" };
  }
  const source = receipt.mode === "sourced" ? "sourced" : "unsourced";
  return {
    outcome: index + 1,
    source: receipt.briefId === latestBrief ? source : "superseded",
  };
}

/** Shared by the executing tool, the append gate and the saved-record validator. */
export function courseEvidenceJudgment(
  policy: CourseEvidencePolicy | undefined,
  entries: readonly TranscriptEntry[],
  input: unknown
): { judgment: EvidenceJudgment } | { error: string } {
  if (
    !(
      policy &&
      Value.Check(courseEvidenceInput, input) &&
      input.rationale.trim()
    )
  ) {
    return { error: "Invalid course evidence input." };
  }
  const evidence = courseAnswerEvidence(entries).find(
    (item) => item.answerRef === input.answerRef
  );
  if (
    !evidence ||
    evidence.outcome === null ||
    evidence.question.face.type === "predict"
  ) {
    return {
      error:
        "No submitted outcome check matches that answerRef. Use Pending course evidence.",
    };
  }
  if (evidence.judgment) {
    return {
      error:
        "A judgment is already saved for this answer. Continue without grading it again.",
    };
  }
  const { answer, question } = evidence;
  const format = evidenceFormat(evidence);
  if (
    format &&
    (format === "choice") === (input.verdict === "use-choice-result")
  ) {
    return {
      judgment: {
        ...input,
        outcome: evidence.outcome,
        question: question.id,
        seal: createHash("sha256")
          .update(JSON.stringify([question, answer]))
          .digest("hex"),
        version: 1,
      },
    };
  }
  return {
    error:
      "Only a submitted choice or nonblank own-words response can be judged. Use use-choice-result only for a choice.",
  };
}
