import type { AssistantMessage, ToolCall } from "@earendil-works/pi-ai";
import {
  type CallRef,
  candidateFingerprint,
  candidateOf,
  gapQuestionText,
  generalPracticeConsent,
  type Mechanics,
  type QuestionEntry,
  questionFromCall,
  sourceGapQuestion,
  supportReceiptOf,
} from "@learning-harness/questions";
import { type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import type { TranscriptEntry } from "./index.ts";

/** Source-grounded probing contracts (execution plan §4). Private to the record/tools. */
export const PROBE_POLICY = "source-grounded";

export const PROBE_BOUNDS = {
  criteria: 8,
  criterionChars: 1000,
  criterionIdChars: 64,
  gaps: 8,
  goalChars: 2000,
  noteChars: 500,
  refs: 24,
  spanChars: 2000,
  spansPerCriterion: 3,
} as const;

export interface TextEvidence {
  readonly canonicalPath: string;
  readonly end: number;
  readonly handle: string;
  readonly id: string;
  readonly kind: "text";
  readonly quote: string;
  readonly snapshotHash: string;
  readonly start: number;
  readonly target: string;
  readonly tool: "read";
}
export interface LearnerEvidence {
  readonly handle: string;
  readonly id: string;
  readonly kind: "learner";
  readonly quote: string;
  readonly target: string;
}
export interface PdfEvidence {
  readonly canonicalPath: string;
  readonly contentHash: string;
  readonly handle: string;
  readonly id: string;
  readonly kind: "pdf";
  readonly page: number | null;
  readonly quote: string;
  readonly target: string;
}
/** A delivered web snapshot, independent of filesystem grants and later network state. */
export interface WebEvidence {
  readonly end: number;
  readonly fetchedAt: string;
  readonly handle: string;
  readonly id: string;
  readonly kind: "web";
  readonly quote: string;
  readonly snapshotHash: string;
  readonly start: number;
  readonly target: string;
  readonly url: string;
}
export type Evidence =
  | TextEvidence
  | LearnerEvidence
  | PdfEvidence
  | WebEvidence;

export interface Criterion {
  readonly ability: string;
  readonly consentScope?: string;
  readonly evidence: readonly Evidence[];
  readonly expectation: string;
  readonly id: string;
  readonly mode: "consented-unsourced" | "sourced";
}

export interface Preparation {
  readonly acceptedAt: number;
  readonly anchors: readonly string[];
  readonly coverage: {
    readonly gaps: readonly string[];
    readonly notes: readonly string[];
    readonly supported: readonly string[];
  };
  readonly criteria: readonly Criterion[];
  readonly goal: string;
  readonly id: string;
  readonly protocol: 1;
  readonly targetRevision: number;
}

export interface Target {
  readonly anchors: readonly string[];
  readonly goal: string;
  readonly revision: number;
}

export interface GapReport {
  readonly at: number;
  readonly criterionIds: readonly string[];
  readonly id: string;
  readonly note: string;
  /** Server-derived presentation copy for this report; absent keeps the legacy face exactly. */
  readonly presentationRevision?: 2;
  readonly priorAnchors: readonly string[];
  readonly scope: string;
  readonly targetRevision: number;
}

export interface CheckReceipt {
  readonly briefId: string;
  readonly consentScope?: string;
  readonly criterionId: string;
  readonly fingerprint: string;
  readonly id: string;
  readonly issuedAt: number;
  readonly mode: "consented-unsourced" | "sourced";
  readonly protocol: 1;
  readonly targetRevision: number;
  readonly verdict: {
    readonly reason: string;
    readonly support: readonly number[];
    readonly verdict: "accept";
  };
}

const textEvidenceSchema = Type.Object({
  canonicalPath: Type.String(),
  end: Type.Integer({ minimum: 0 }),
  handle: Type.String(),
  id: Type.String(),
  kind: Type.Literal("text"),
  quote: Type.String(),
  snapshotHash: Type.String(),
  start: Type.Integer({ minimum: 0 }),
  target: Type.String(),
  tool: Type.Literal("read"),
});
const learnerEvidenceSchema = Type.Object({
  handle: Type.String(),
  id: Type.String(),
  kind: Type.Literal("learner"),
  quote: Type.String(),
  target: Type.String(),
});
const pdfEvidenceSchema = Type.Object({
  canonicalPath: Type.String(),
  contentHash: Type.String(),
  handle: Type.String(),
  id: Type.String(),
  kind: Type.Literal("pdf"),
  page: Type.Union([Type.Integer(), Type.Null()]),
  quote: Type.String(),
  target: Type.String(),
});
const webEvidenceSchema = Type.Object({
  end: Type.Integer({ minimum: 0 }),
  fetchedAt: Type.String(),
  handle: Type.String(),
  id: Type.String(),
  kind: Type.Literal("web"),
  quote: Type.String(),
  snapshotHash: Type.String(),
  start: Type.Integer({ minimum: 0 }),
  target: Type.String(),
  url: Type.String(),
});
const evidenceSchema = Type.Union([
  textEvidenceSchema,
  learnerEvidenceSchema,
  pdfEvidenceSchema,
  webEvidenceSchema,
]);
const criterionSchema = Type.Object({
  ability: Type.String({ maxLength: PROBE_BOUNDS.criterionChars }),
  consentScope: Type.Optional(
    Type.String({ maxLength: PROBE_BOUNDS.goalChars })
  ),
  evidence: Type.Array(evidenceSchema, {
    maxItems: PROBE_BOUNDS.spansPerCriterion,
  }),
  expectation: Type.String({ maxLength: PROBE_BOUNDS.criterionChars }),
  id: Type.String({
    maxLength: PROBE_BOUNDS.criterionIdChars,
    minLength: 1,
  }),
  mode: Type.Union([
    Type.Literal("sourced"),
    Type.Literal("consented-unsourced"),
  ]),
});
const preparationSchema = Type.Object({
  acceptedAt: Type.Number(),
  anchors: Type.Array(Type.String(), { minItems: 1 }),
  coverage: Type.Object({
    gaps: Type.Array(Type.String(), { maxItems: PROBE_BOUNDS.gaps }),
    notes: Type.Array(Type.String(), { maxItems: PROBE_BOUNDS.gaps }),
    supported: Type.Array(Type.String()),
  }),
  criteria: Type.Array(criterionSchema, {
    maxItems: PROBE_BOUNDS.criteria,
    minItems: 1,
  }),
  goal: Type.String({ maxLength: PROBE_BOUNDS.goalChars }),
  id: Type.String(),
  protocol: Type.Literal(1),
  targetRevision: Type.Integer({ minimum: 1 }),
});
const gapSchema = Type.Object({
  at: Type.Number(),
  criterionIds: Type.Array(Type.String(), {
    maxItems: PROBE_BOUNDS.criteria,
  }),
  id: Type.String(),
  note: Type.String({ maxLength: PROBE_BOUNDS.noteChars }),
  presentationRevision: Type.Optional(Type.Literal(2)),
  priorAnchors: Type.Array(Type.String()),
  scope: Type.String({ maxLength: PROBE_BOUNDS.goalChars, minLength: 1 }),
  targetRevision: Type.Integer({ minimum: 1 }),
});
const targetSchema = Type.Object({
  anchors: Type.Array(Type.String(), { minItems: 1 }),
  goal: Type.String({ maxLength: PROBE_BOUNDS.goalChars, minLength: 1 }),
  revision: Type.Integer({ minimum: 1 }),
});
const receiptSchema = Type.Object({
  briefId: Type.String(),
  consentScope: Type.Optional(Type.String()),
  criterionId: Type.String(),
  fingerprint: Type.String(),
  id: Type.String(),
  issuedAt: Type.Number(),
  mode: Type.Union([
    Type.Literal("sourced"),
    Type.Literal("consented-unsourced"),
  ]),
  protocol: Type.Literal(1),
  targetRevision: Type.Integer({ minimum: 1 }),
  verdict: Type.Object({
    reason: Type.String(),
    support: Type.Array(Type.Integer()),
    verdict: Type.Literal("accept"),
  }),
});

export const preparationDetailsSchema = Type.Object({
  kind: Type.Literal("probe-preparation"),
  ok: Type.Literal(true),
  preparation: preparationSchema,
});
export const gapDetailsSchema = Type.Object({
  gap: gapSchema,
  kind: Type.Literal("probe-gap"),
  ok: Type.Literal(true),
});
export const targetDetailsSchema = Type.Object({
  kind: Type.Literal("probe-target"),
  ok: Type.Literal(true),
  target: targetSchema,
});
export const receiptDetailsSchema = Type.Object({
  kind: Type.Literal("probe-question-check"),
  ok: Type.Literal(true),
  receipt: receiptSchema,
});
export const probeRefusalDetailsSchema = Type.Object({
  error: Type.String(),
  kind: Type.Literal("probe-prepare-refusal"),
  ok: Type.Literal(false),
});

function contractProblem(
  label: string,
  schema: TSchema,
  details: unknown
): string | undefined {
  if (Value.Check(schema, details)) {
    return undefined;
  }
  const [problem] = Value.Errors(schema, details);
  const location = problem
    ? `${problem.instancePath} ${problem.message}`.trim()
    : "";
  return `The ${label} result does not satisfy the durable ${label} contract${location ? ` (${location})` : ""}. Nothing was saved; shorten or split the over-bound input instead of retrying it.`;
}

/** The fold consumes these exact schemas; canonical success details must validate first. */
export function preparationDetailsProblem(
  details: unknown
): string | undefined {
  return contractProblem("preparation", preparationDetailsSchema, details);
}

export function gapDetailsProblem(details: unknown): string | undefined {
  return contractProblem("gap report", gapDetailsSchema, details);
}

export function targetDetailsProblem(details: unknown): string | undefined {
  return contractProblem("target", targetDetailsSchema, details);
}

interface ContentBlock {
  readonly text?: string;
  readonly type: string;
}

function textOf(content: string | readonly ContentBlock[]): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .flatMap((block) =>
      block.type === "text" && block.text !== undefined ? [block.text] : []
    )
    .join("\n");
}

function learnerGoal(entries: readonly TranscriptEntry[]): string {
  for (const entry of entries) {
    if (entry.kind === "user" && entry.origin === "learner") {
      return textOf(entry.message.content).trim();
    }
  }
  return "";
}

/** Revision 1 is the learner's opening goal; a saved reopen advances it. */
export function currentTarget(entries: readonly TranscriptEntry[]): Target {
  for (const entry of entries.toReversed()) {
    if (
      entry.kind === "tool" &&
      !entry.message.isError &&
      Value.Check(targetDetailsSchema, entry.message.details)
    ) {
      return entry.message.details.target as Target;
    }
  }
  const goal = learnerGoal(entries);
  const first = entries.find(
    (entry) => entry.kind === "user" && entry.origin === "learner"
  );
  return { anchors: first ? [first.id] : [], goal, revision: 1 };
}

export function savedPreparations(
  entries: readonly TranscriptEntry[]
): Preparation[] {
  return entries.flatMap((entry) =>
    entry.kind === "tool" &&
    !entry.message.isError &&
    Value.Check(preparationDetailsSchema, entry.message.details)
      ? [entry.message.details.preparation as Preparation]
      : []
  );
}

/** The accepted brief for the current target revision, if any. */
export function currentPreparation(
  entries: readonly TranscriptEntry[]
): Preparation | null {
  const target = currentTarget(entries);
  return (
    savedPreparations(entries)
      .filter((preparation) => preparation.targetRevision === target.revision)
      .at(-1) ?? null
  );
}

export function savedGaps(entries: readonly TranscriptEntry[]): GapReport[] {
  return entries.flatMap((entry) =>
    entry.kind === "tool" &&
    !entry.message.isError &&
    Value.Check(gapDetailsSchema, entry.message.details)
      ? [entry.message.details.gap as GapReport]
      : []
  );
}

export function savedReceipts(
  entries: readonly TranscriptEntry[]
): CheckReceipt[] {
  return entries.flatMap((entry) =>
    entry.kind === "tool" &&
    !entry.message.isError &&
    Value.Check(receiptDetailsSchema, entry.message.details)
      ? [entry.message.details.receipt as CheckReceipt]
      : []
  );
}

/** The answer saved for this exact question occurrence, never a global raw-call-id match. */
function answerFor(
  entries: readonly TranscriptEntry[],
  assistant: Extract<TranscriptEntry, { kind: "assistant" }>,
  question: QuestionEntry
): unknown | undefined {
  const result = entries.find(
    (entry): entry is Extract<TranscriptEntry, { kind: "tool" }> =>
      entry.kind === "tool" &&
      entry.source.assistantId === assistant.id &&
      entry.source.ordinal === question.source.ordinal
  );
  const details = result?.message.details as
    | { answer?: unknown; kind?: string; question?: string }
    | undefined;
  return !result?.message.isError &&
    details?.kind === "learner-answer" &&
    details.question === question.id
    ? details.answer
    : undefined;
}

/**
 * The saved report named by a question's owning source-gap call, when its scope and target are
 * the ones being consented to. The call identifies the report; the question text alone never
 * does, so a copied ordinary ask cannot borrow a saved gap's authority.
 */
function gapCallFor(input: {
  readonly assistant: Extract<TranscriptEntry, { kind: "assistant" }>;
  readonly entries: readonly TranscriptEntry[];
  readonly question: QuestionEntry;
  readonly scope: string;
  readonly targetRevision: number;
}): GapReport | undefined {
  const call = input.assistant.message.content.filter(
    (block) => block.type === "toolCall"
  )[input.question.source.ordinal];
  if (call?.name !== "probe_source_gap") {
    return undefined;
  }
  const args = call.arguments as {
    readonly gapId?: unknown;
    readonly targetRevision?: unknown;
  };
  if (args.targetRevision !== input.targetRevision) {
    return undefined;
  }
  const gap = savedGaps(input.entries).find(
    (candidate) => candidate.id === args.gapId
  );
  return gap !== undefined &&
    gap.scope === input.scope &&
    gap.targetRevision === input.targetRevision
    ? gap
    : undefined;
}

function answerGrantsConsent(answer: unknown): boolean {
  const value = answer as {
    dontKnow?: boolean;
    kind?: string;
    other?: string;
    values?: readonly string[];
  };
  return (
    value.kind === "ask" &&
    generalPracticeConsent({
      dontKnow: value.dontKnow === true,
      kind: "ask",
      ...(value.other === undefined ? {} : { other: value.other }),
      values: value.values ?? [],
    })
  );
}

export function consentFor(
  entries: readonly TranscriptEntry[],
  targetRevision: number,
  scope: string
): boolean {
  for (const entry of entries) {
    if (entry.kind !== "assistant") {
      continue;
    }
    for (const question of entry.questions) {
      if (question.face.kind !== "ask") {
        continue;
      }
      const gap = gapCallFor({
        assistant: entry,
        entries,
        question,
        scope,
        targetRevision,
      });
      if (
        gap === undefined ||
        question.face.text !==
          gapQuestionText(gap.scope, gap.presentationRevision)
      ) {
        continue;
      }
      const answer = answerFor(entries, entry, question);
      if (answer !== undefined && answerGrantsConsent(answer)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Receipts already spent by an admitted graded publication. Only a saved `probe`/`recall`
 * card consumes one: an incidental receipt-looking extra on an ordinary ask, a source-gap
 * card or a teacher question is not a publication and never spends diagnostic authority.
 */
function usedReceipts(entries: readonly TranscriptEntry[]): Set<string> {
  const used = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== "assistant") {
      continue;
    }
    for (const question of entry.questions) {
      if (question.face.kind !== "probe" && question.face.kind !== "recall") {
        continue;
      }
      const call = entry.message.content.filter(
        (block) => block.type === "toolCall"
      )[question.source.ordinal];
      if (call?.name !== "probe" && call?.name !== "recall") {
        continue;
      }
      const receipt = supportReceiptOf(call.arguments);
      if (receipt) {
        used.add(receipt);
      }
    }
  }
  return used;
}

export interface Admission {
  readonly questions: readonly QuestionEntry[];
  readonly refusals: ReadonlyMap<number, string>;
}

function invalid(
  refusals: Map<number, string>,
  ordinal: number,
  message: string
): null {
  refusals.set(ordinal, message);
  return null;
}

type AdmissionResult =
  | { readonly question: QuestionEntry }
  | { readonly refusal: string };

function askAdmission(
  call: ToolCall,
  source: CallRef,
  askedAt: number
): AdmissionResult {
  const built = questionFromCall(call, source, askedAt);
  return built.kind === "valid"
    ? { question: built.entry }
    : {
        refusal: `Invalid tool input for tool "ask_user_question":\n${built.problems.map((problem) => `- ${problem}`).join("\n")}`,
      };
}

function gapAdmission(input: {
  readonly askedAt: number;
  readonly call: ToolCall;
  readonly gaps: readonly GapReport[];
  readonly source: CallRef;
  readonly target: Target;
}): AdmissionResult {
  const args = input.call.arguments as {
    gapId?: unknown;
    targetRevision?: unknown;
  };
  const gap = input.gaps.find(
    (report) =>
      report.id === args.gapId &&
      typeof args.targetRevision === "number" &&
      args.targetRevision === input.target.revision &&
      report.targetRevision === input.target.revision
  );
  return gap
    ? {
        question: sourceGapQuestion(
          gap.scope,
          input.source,
          input.askedAt,
          gap.presentationRevision
        ),
      }
    : {
        refusal:
          "probe_source_gap must name the current target revision and an earlier saved gap report; the server builds the card.",
      };
}

function gradedAdmission(input: {
  readonly askedAt: number;
  readonly before: readonly TranscriptEntry[];
  readonly call: ToolCall;
  readonly mutates: boolean;
  readonly preparation: Preparation | null;
  readonly receipts: readonly CheckReceipt[];
  readonly source: CallRef;
  readonly target: Target;
  readonly used: Set<string>;
}): AdmissionResult {
  if (input.mutates) {
    return {
      refusal:
        "A graded question cannot be posed in a batch that changes preparation. Continue in the next assistant tool-call batch in this same turn after the accepted result is saved; check the question first, then pose it in a later batch with its receipt.",
    };
  }
  const receiptId = supportReceiptOf(input.call.arguments);
  if (!receiptId) {
    return {
      refusal:
        "A graded question needs supportReceipt from a successful probe_question_check for this exact question. No card is shown without it.",
    };
  }
  const receipt = input.receipts.find((item) => item.id === receiptId);
  if (!receipt) {
    return {
      refusal: `Receipt ${receiptId} is not an earlier accepted probe_question_check result. Check the question first; a check from the same batch cannot be used.`,
    };
  }
  if (input.used.has(receipt.id)) {
    return {
      refusal: `Receipt ${receipt.id} was already used for another card. Each accepted check authorizes exactly one question.`,
    };
  }
  const { preparation } = input;
  if (
    !(preparation && receipt.briefId === preparation.id) ||
    receipt.targetRevision !== input.target.revision ||
    preparation.targetRevision !== input.target.revision
  ) {
    return {
      refusal:
        "The receipt names a stale preparation or target revision. Re-prepare for the current goal before posing a graded question.",
    };
  }
  const criterion = preparation.criteria.find(
    (item) => item.id === receipt.criterionId
  );
  if (!criterion || criterion.mode !== receipt.mode) {
    return {
      refusal:
        "The receipt names no matching criterion in the accepted brief. Re-check the question against the current brief.",
    };
  }
  if (
    criterion.mode === "consented-unsourced" &&
    !(
      criterion.consentScope !== undefined &&
      receipt.consentScope === criterion.consentScope &&
      consentFor(input.before, input.target.revision, criterion.consentScope)
    )
  ) {
    return {
      refusal:
        "This unsourced criterion has no saved learner consent for its exact scope. Ask the source-gap choice again or use sourced material.",
    };
  }
  const built = candidateOf(
    input.call.name,
    input.call.arguments,
    input.source,
    input.askedAt
  );
  if (!("candidate" in built)) {
    return {
      refusal: `Invalid tool input for tool "${input.call.name}":\n${built.problems.map((problem: string) => `- ${problem}`).join("\n")}`,
    };
  }
  if (candidateFingerprint(built.candidate) !== receipt.fingerprint) {
    return {
      refusal:
        "The question differs from the one the receipt approved. Re-check the exact stem, details, options, answer key, explanation, multiSelect or mode.",
    };
  }
  input.used.add(receipt.id);
  return { question: built.candidate.entry };
}

/**
 * The single pure admission predicate shared by append, repair and invariants. It reads only the
 * pre-assistant prefix, so a result saved in the same batch can never bootstrap permission.
 */
export function admitSourceGrounded(input: {
  readonly askedAt: number;
  readonly assistantId: string;
  readonly before: readonly TranscriptEntry[];
  readonly mechanics: Mechanics;
  readonly message: AssistantMessage;
}): Admission {
  const { askedAt, assistantId, before, message } = input;
  // The append path saves a payload whose calls never ran (error/aborted) or were discarded
  // at the output limit (length) with no cards. Repair and invariants share this exact gate.
  if (
    message.stopReason === "error" ||
    message.stopReason === "aborted" ||
    message.stopReason === "length"
  ) {
    return { questions: [], refusals: new Map() };
  }
  const calls = message.content.filter((block) => block.type === "toolCall");
  const refusals = new Map<number, string>();
  const questions: QuestionEntry[] = [];
  const target = currentTarget(before);
  const preparation = currentPreparation(before);
  const gaps = savedGaps(before);
  const receipts = savedReceipts(before);
  const used = usedReceipts(before);
  const mutates = calls.some((call) => call.name === "probe_prepare");
  calls.forEach((call, ordinal) => {
    const source: CallRef = { assistantId, ordinal };
    let result: AdmissionResult | undefined;
    if (call.name === "ask_user_question") {
      result = askAdmission(call, source, askedAt);
    } else if (call.name === "probe_source_gap") {
      result = gapAdmission({ askedAt, call, gaps, source, target });
    } else if (call.name === "probe" || call.name === "recall") {
      result = gradedAdmission({
        askedAt,
        before,
        call,
        mutates,
        preparation,
        receipts,
        source,
        target,
        used,
      });
    }
    if (result === undefined) {
      return;
    }
    if ("refusal" in result) {
      invalid(refusals, ordinal, result.refusal);
    } else {
      questions.push(result.question);
    }
  });
  return { questions, refusals };
}

/** Whether a conclusion may be accepted for the current durable state. */
export function preparedTarget(entries: readonly TranscriptEntry[]): boolean {
  return currentPreparation(entries) !== null;
}
