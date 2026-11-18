import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import type { TranscriptEntry } from "./index.ts";
import {
  courseLesson,
  type LessonPacket,
  lessonOutcomeProblem,
} from "./lesson.ts";
import {
  type CheckReceipt,
  type Preparation,
  preparationIn,
  receiptIn,
} from "./probe-preparation.ts";
import {
  answerIn,
  type Batch,
  batches,
  type Call,
  type ToolEntry,
} from "./transcript.ts";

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

interface BoundAnswer {
  readonly briefId?: string;
  readonly row: CourseAnswerEvidence;
}

/** Course target revision is fixed. Keep the latest accepted brief and the
 * first receipt for each id, just as the saved-prefix lookup does. */
class ProbeBindings {
  readonly #lesson: LessonPacket | undefined;
  readonly #receipts = new Map<string, CheckReceipt>();
  #brief: Preparation | undefined;
  #mappedBrief: Preparation | undefined;

  constructor(lesson: LessonPacket | undefined) {
    this.#lesson = lesson;
  }

  get latestBriefId(): string | undefined {
    return this.#brief?.id;
  }

  consume(entry: ToolEntry): void {
    if (!this.#lesson) {
      return;
    }
    const preparation = preparationIn(entry);
    if (preparation?.targetRevision === 1) {
      this.#brief = preparation;
      this.#mappedBrief = lessonOutcomeProblem(
        this.#lesson,
        preparation.criteria
      )
        ? undefined
        : preparation;
    }
    const receipt = receiptIn(entry);
    if (receipt && !this.#receipts.has(receipt.id)) {
      this.#receipts.set(receipt.id, receipt);
    }
  }

  binding(receiptId: unknown): ReturnType<typeof probeBinding> {
    return probeBinding(
      this.#mappedBrief,
      typeof receiptId === "string" ? this.#receipts.get(receiptId) : undefined
    );
  }
}

function answerBindings(
  batch: Batch | undefined,
  lesson: LessonPacket | undefined,
  probe: ProbeBindings
): Map<ToolEntry, BoundAnswer> {
  const pending = new Map<ToolEntry, BoundAnswer>();
  if (!(batch && lesson)) {
    return pending;
  }
  for (const call of batch.calls) {
    const answered = answeredCard(call);
    if (!(answered && call.result)) {
      continue;
    }
    const binding = batch.afterHandoff
      ? {
          row: teachingBinding(
            call.call.arguments.courseOutcome,
            lesson.outcomes.length
          ),
        }
      : probe.binding(call.call.arguments.supportReceipt);
    pending.set(call.result, {
      ...binding,
      row: {
        ...answered,
        phase: batch.afterHandoff ? "teach" : "probe",
        ...binding.row,
      },
    });
  }
  return pending;
}

function savedJudgment(
  entry: ToolEntry,
  input: unknown,
  answered: ReadonlyMap<string, BoundAnswer>,
  judgments: ReadonlyMap<string, EvidenceJudgment>,
  validation: { readonly policy: CourseEvidencePolicy | undefined } | undefined
): EvidenceJudgment | undefined {
  const { details } = entry.message;
  if (!validation) {
    return Value.Check(judgmentSchema, details) ? details : undefined;
  }
  const expected = judgmentFor(
    validation.policy,
    (ref) => {
      const item = answered.get(ref);
      const judgment = judgments.get(ref);
      return item
        ? { ...item.row, ...(judgment ? { judgment } : {}) }
        : undefined;
    },
    input
  );
  return "judgment" in expected && isDeepStrictEqual(expected.judgment, details)
    ? expected.judgment
    : undefined;
}

/** Rebuild attribution once per saved prefix. A receipt or brief in the same
 * batch cannot authorize its question, and a judgment cannot see a later answer.
 * No state survives this scan or crosses records. */
function scanCourseEvidence(
  entries: readonly TranscriptEntry[],
  lesson: LessonPacket | undefined,
  validation?: { readonly policy: CourseEvidencePolicy | undefined }
) {
  const problems: string[] = [];
  const probe = new ProbeBindings(lesson);
  const answered = new Map<string, BoundAnswer>();
  const judgments = new Map<string, EvidenceJudgment>();
  const batchesInOrder = batches(entries).values();
  let next = batchesInOrder.next().value;
  let active: Batch | undefined;
  let pendingAnswers = new Map<ToolEntry, BoundAnswer>();
  for (const entry of entries) {
    if (entry.kind !== "tool") {
      active = entry === next?.assistant ? next : undefined;
      if (active) {
        next = batchesInOrder.next().value;
      }
      pendingAnswers = answerBindings(active, lesson, probe);
      continue;
    }
    const bound = pendingAnswers.get(entry);
    if (bound) {
      // Durable answer order, not timestamps, call IDs or judgment order.
      answered.set(entry.id, bound);
    }
    probe.consume(entry);
    if (
      entry.message.toolName !== COURSE_EVIDENCE_TOOL ||
      entry.message.isError
    ) {
      continue;
    }
    const judgment = savedJudgment(
      entry,
      active?.calls[entry.source.ordinal]?.call.arguments,
      answered,
      judgments,
      validation
    );
    if (judgment) {
      judgments.set(judgment.answerRef, judgment);
    } else if (validation) {
      problems.push(
        "saved course evidence does not match its answer and question"
      );
    }
  }
  return { answered, judgments, latestBriefId: probe.latestBriefId, problems };
}

export function courseAnswerEvidence(
  entries: readonly TranscriptEntry[]
): CourseAnswerEvidence[] {
  const lesson = courseLesson(entries);
  if (!lesson) {
    return [];
  }
  const { answered, judgments, latestBriefId } = scanCourseEvidence(
    entries,
    lesson
  );
  return Array.from(answered, ([ref, { row, briefId }]) => {
    const judgment = judgments.get(ref);
    return {
      ...row,
      source:
        briefId !== undefined && briefId !== latestBriefId
          ? "superseded"
          : row.source,
      ...(judgment ? { judgment } : {}),
    };
  });
}

export function courseJudgmentProblems(
  policy: CourseEvidencePolicy | undefined,
  entries: readonly TranscriptEntry[],
  lesson: LessonPacket | undefined
): string[] {
  if (
    !(
      policy ||
      entries.some(
        (entry) =>
          entry.kind === "tool" &&
          entry.message.toolName === COURSE_EVIDENCE_TOOL &&
          !entry.message.isError
      )
    )
  ) {
    return [];
  }
  return scanCourseEvidence(entries, lesson, { policy }).problems;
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
  brief: Preparation | undefined,
  receipt: CheckReceipt | undefined
): { row: Pick<CourseAnswerEvidence, "outcome" | "source">; briefId?: string } {
  const index =
    brief && receipt && receipt.briefId === brief.id
      ? brief.criteria.findIndex(
          (criterion) => criterion.id === receipt.criterionId
        )
      : -1;
  return receipt && index >= 0
    ? {
        briefId: receipt.briefId,
        row: {
          outcome: index + 1,
          source: receipt.mode === "sourced" ? "sourced" : "unsourced",
        },
      }
    : { row: { outcome: null, source: "unbound" } };
}

/** Shared by the executing tool, the append gate and the saved-record validator. */
function judgmentFor(
  policy: CourseEvidencePolicy | undefined,
  lookup: (ref: string) => CourseAnswerEvidence | undefined,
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
  const evidence = lookup(input.answerRef);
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

export function courseEvidenceJudgment(
  policy: CourseEvidencePolicy | undefined,
  entries: readonly TranscriptEntry[],
  input: unknown
): { judgment: EvidenceJudgment } | { error: string } {
  return judgmentFor(
    policy,
    (ref) =>
      courseAnswerEvidence(entries).find((item) => item.answerRef === ref),
    input
  );
}
