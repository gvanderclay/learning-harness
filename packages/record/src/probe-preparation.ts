import { isDeepStrictEqual } from "node:util";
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
import { courseLesson, type LessonPacket } from "./lesson.ts";
import { finishChoiceAdmission } from "./probe-conclusion.ts";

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
/** Web-only pointer: text is supplied by the server from the saved fetch, never authored. */
export interface WebPageEvidence {
  readonly entryId: string;
  readonly fetchedAt: string;
  readonly handle: string;
  readonly id: string;
  readonly kind: "web-page";
  readonly sections: readonly {
    readonly heading: string;
    readonly occurrence: number;
    readonly start: number;
    readonly end: number;
  }[];
  readonly snapshotHash: string;
  readonly target: string;
  readonly url: string;
  readonly view: "page" | "sections";
}

/** Private attestation of the framed packet, not a change to candidate identity. */
export interface EvidenceViewManifest {
  readonly packetBytes: number;
  readonly packetHash: string;
  readonly policy: "saved-web-pages-v1";
  readonly sources: readonly {
    readonly index: number;
    readonly kind: string;
    readonly evidenceIds: readonly string[];
    readonly entries: readonly {
      readonly entryId: string;
      readonly handle: string;
    }[];
    readonly snapshotHash?: string;
    readonly spans: readonly { readonly start: number; readonly end: number }[];
  }[];
  readonly version: 1;
}
export interface LessonEvidence {
  readonly handle: string;
  readonly id: string;
  readonly kind: "lesson";
  readonly quote: string;
  readonly snapshotHash: string;
  readonly target: string;
}
export interface ArchiveEvidence extends Omit<LessonEvidence, "kind"> {
  readonly entryId: string;
  readonly kind: "archive";
}
export type Evidence =
  | ArchiveEvidence
  | LessonEvidence
  | TextEvidence
  | LearnerEvidence
  | PdfEvidence
  | WebEvidence
  | WebPageEvidence;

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
  readonly evidenceView?: EvidenceViewManifest;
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
const webPageEvidenceSchema = Type.Object({
  entryId: Type.String(),
  fetchedAt: Type.String(),
  handle: Type.String(),
  id: Type.String(),
  kind: Type.Literal("web-page"),
  sections: Type.Array(
    Type.Object({
      end: Type.Integer({ minimum: 0 }),
      heading: Type.String(),
      occurrence: Type.Integer({ minimum: 1 }),
      start: Type.Integer({ minimum: 0 }),
    })
  ),
  snapshotHash: Type.String(),
  target: Type.String(),
  url: Type.String(),
  view: Type.Union([Type.Literal("page"), Type.Literal("sections")]),
});
const evidenceViewSchema = Type.Object({
  packetBytes: Type.Integer({ minimum: 0 }),
  packetHash: Type.String({ pattern: "^[a-f0-9]{64}$" }),
  policy: Type.Literal("saved-web-pages-v1"),
  sources: Type.Array(
    Type.Object({
      entries: Type.Array(
        Type.Object({ entryId: Type.String(), handle: Type.String() })
      ),
      evidenceIds: Type.Array(Type.String()),
      index: Type.Integer({ minimum: 1 }),
      kind: Type.String(),
      snapshotHash: Type.Optional(Type.String()),
      spans: Type.Array(
        Type.Object({
          end: Type.Integer({ minimum: 0 }),
          start: Type.Integer({ minimum: 0 }),
        })
      ),
    })
  ),
  version: Type.Literal(1),
});
const evidenceSchema = Type.Union([
  Type.Object({
    entryId: Type.String(),
    handle: Type.String(),
    id: Type.String(),
    kind: Type.Literal("archive"),
    quote: Type.String(),
    snapshotHash: Type.String(),
    target: Type.String(),
  }),
  Type.Object({
    handle: Type.String(),
    id: Type.String(),
    kind: Type.Literal("lesson"),
    quote: Type.String(),
    snapshotHash: Type.String(),
    target: Type.String(),
  }),
  textEvidenceSchema,
  learnerEvidenceSchema,
  pdfEvidenceSchema,
  webEvidenceSchema,
  webPageEvidenceSchema,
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
  evidenceView: Type.Optional(evidenceViewSchema),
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
  evidenceView: Type.Optional(evidenceViewSchema),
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

export function lessonTarget(lesson: LessonPacket): Target {
  return { anchors: ["lesson-material"], goal: lesson.goal, revision: 1 };
}

/** Revision 1 is the learner's opening goal; a saved reopen advances it. */
export function currentTarget(entries: readonly TranscriptEntry[]): Target {
  const lesson = courseLesson(entries);
  if (lesson) {
    return lessonTarget(lesson);
  }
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

export function preparationIn(entry: TranscriptEntry): Preparation | undefined {
  return entry.kind === "tool" &&
    !entry.message.isError &&
    Value.Check(preparationDetailsSchema, entry.message.details)
    ? (entry.message.details.preparation as Preparation)
    : undefined;
}

export function savedPreparations(
  entries: readonly TranscriptEntry[]
): Preparation[] {
  return entries.flatMap((entry) => {
    const preparation = preparationIn(entry);
    return preparation ? [preparation] : [];
  });
}

function preparationForTarget(
  entries: readonly TranscriptEntry[],
  target: Target
): Preparation | null {
  return (
    savedPreparations(entries)
      .filter((preparation) => preparation.targetRevision === target.revision)
      .at(-1) ?? null
  );
}

/** The accepted brief for the current target revision, if any. */
export function currentPreparation(
  entries: readonly TranscriptEntry[]
): Preparation | null {
  return preparationForTarget(entries, currentTarget(entries));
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

export function receiptIn(entry: TranscriptEntry): CheckReceipt | undefined {
  return entry.kind === "tool" &&
    !entry.message.isError &&
    Value.Check(receiptDetailsSchema, entry.message.details)
    ? (entry.message.details.receipt as CheckReceipt)
    : undefined;
}

export function savedReceipts(
  entries: readonly TranscriptEntry[]
): CheckReceipt[] {
  return entries.flatMap((entry) => {
    const receipt = receiptIn(entry);
    return receipt ? [receipt] : [];
  });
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
export function usedReceipts(entries: readonly TranscriptEntry[]): Set<string> {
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

/** Compare the saved JSON arguments of the latest completed call of this tool, not similar prose. */
function repeatedRefusal(
  entries: readonly TranscriptEntry[],
  name: string,
  args: unknown,
  field?: readonly (string | number)[]
): boolean {
  const previous = entries.findLast(
    (entry) => entry.kind === "tool" && entry.message.toolName === name
  );
  if (previous?.kind !== "tool" || !previous.message.isError) {
    return false;
  }
  const assistant = entries.find(
    (entry) => entry.id === previous.source.assistantId
  );
  if (assistant?.kind !== "assistant") {
    return false;
  }
  const call = assistant.message.content.filter(
    (block) => block.type === "toolCall"
  )[previous.source.ordinal];
  if (call?.name !== name) {
    return false;
  }
  if (!field) {
    return JSON.stringify(call.arguments) === JSON.stringify(args);
  }
  const valueAt = (input: unknown) =>
    field.reduce<unknown>(
      (value, key) =>
        value !== null && typeof value === "object"
          ? (value as Record<string | number, unknown>)[key]
          : undefined,
      input
    );
  const current = valueAt(args);
  const revision = (input: unknown) => {
    if (typeof input !== "object" || input === null) {
      return;
    }
    const value = input as {
      targetRevision?: unknown;
      expectedRevision?: unknown;
    };
    return value.targetRevision ?? value.expectedRevision;
  };
  return (
    current !== undefined &&
    revision(call.arguments) === revision(args) &&
    JSON.stringify(valueAt(call.arguments)) === JSON.stringify(current)
  );
}

function correctionField(error: string): readonly string[] | undefined {
  const fields = [
    ["Set supportReceipt ", "supportReceipt"],
    ["Set gapId ", "gapId"],
    ["Set targetRevision:", "targetRevision"],
    ["Set briefId:", "briefId"],
    ["Set predecessor:", "predecessor"],
  ] as const;
  const selected = fields.find(([prefix]) => error.startsWith(prefix));
  return selected ? [selected[1]] : undefined;
}

export function refusalMessage(
  entries: readonly TranscriptEntry[],
  name: string,
  args: unknown,
  error: string,
  field: readonly (string | number)[] | undefined = correctionField(error)
): string {
  if (repeatedRefusal(entries, name, args)) {
    return `Identical to the preceding refused ${name} call. ${error}`;
  }
  if (!(field && repeatedRefusal(entries, name, args, field))) {
    return error;
  }
  const label = field.reduce<string>((path, key) => {
    if (typeof key === "number") {
      return `${path}[${key}]`;
    }
    return path ? `${path}.${key}` : key;
  }, "");
  return `The preceding refused ${name} call used the same non-matching ${label}. ${error}`;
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
  askedAt: number,
  preserveEscapedNewlines = false
): AdmissionResult {
  const built = questionFromCall(call, source, askedAt, {
    preserveEscapedNewlines,
  });
  return built.kind === "valid"
    ? { question: built.entry }
    : {
        refusal: `Invalid tool input for tool "ask_user_question":\n${built.problems.map((problem) => `- ${problem}`).join("\n")}`,
      };
}

export function sourceGapCorrection(
  gaps: readonly GapReport[],
  revision: number
): string {
  const gap = gaps.findLast((item) => item.targetRevision === revision);
  return gap
    ? `Set gapId to this saved gap:\n${gap.id}\nGap handles are labels only; this parameter remains exact.`
    : `Report a gap with probe_prepare action: "report_gap" first; no saved gap exists for target revision ${revision}.`;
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
          args.targetRevision === input.target.revision
            ? sourceGapCorrection(input.gaps, input.target.revision)
            : `Set targetRevision: ${input.target.revision} for probe_source_gap.`,
      };
}

/** Error guidance only: admission below still compares the exact saved receipt id. */
function receiptCorrection(input: {
  readonly call: ToolCall;
  readonly preparation: Preparation | null;
  readonly target: Target;
  readonly receipts: readonly CheckReceipt[];
  readonly used: ReadonlySet<string>;
  readonly before: readonly TranscriptEntry[];
}): string {
  const built = candidateOf(input.call.name, input.call.arguments);
  if (
    !("candidate" in built && input.preparation) ||
    input.preparation.targetRevision !== input.target.revision
  ) {
    return "Call probe_question_check for this exact question first; no unused current receipt matches.";
  }
  const fingerprint = candidateFingerprint(built.candidate);
  const matching = input.receipts.findLast(
    (receipt) =>
      !input.used.has(receipt.id) &&
      receipt.briefId === input.preparation?.id &&
      receipt.targetRevision === input.target.revision &&
      receipt.fingerprint === fingerprint &&
      input.preparation.criteria.some(
        (criterion) =>
          criterion.id === receipt.criterionId &&
          criterion.mode === receipt.mode &&
          (criterion.mode === "sourced" ||
            (criterion.consentScope !== undefined &&
              criterion.consentScope === receipt.consentScope &&
              consentFor(
                input.before,
                input.target.revision,
                criterion.consentScope
              )))
      )
  );
  return matching
    ? `Set supportReceipt to the exact unused receipt for this question:\n${matching.id}\nReceipt handles are labels only; this parameter remains exact.`
    : "Call probe_question_check for this exact question first; no unused current receipt matches.";
}

/** Publish-mismatch field names, in the fixed order the refusal lists them. */
const PUBLISH_FIELDS = [
  "text",
  "details",
  "options",
  "key",
  "multiSelect",
  "tool",
] as const;

type CheckedQuestion = Extract<
  ReturnType<typeof candidateOf>,
  { readonly candidate: unknown }
>["candidate"];

/** The checked question rebuilt from its saved check call; the receipt keeps only a fingerprint. */
function checkedQuestion(
  entries: readonly TranscriptEntry[],
  receipt: CheckReceipt
): CheckedQuestion | undefined {
  const result = entries.find(
    (entry): entry is Extract<TranscriptEntry, { kind: "tool" }> =>
      entry.kind === "tool" &&
      !entry.message.isError &&
      Value.Check(receiptDetailsSchema, entry.message.details) &&
      entry.message.details.receipt.id === receipt.id
  );
  if (!result) {
    return undefined;
  }
  const assistant = entries.find(
    (entry) => entry.id === result.source.assistantId
  );
  if (assistant?.kind !== "assistant") {
    return undefined;
  }
  const call = assistant.message.content.filter(
    (block) => block.type === "toolCall"
  )[result.source.ordinal];
  const tool = (call?.arguments as { readonly tool?: unknown } | undefined)
    ?.tool;
  if (call?.name !== "probe_question_check" || typeof tool !== "string") {
    return undefined;
  }
  const built = candidateOf(tool, call.arguments);
  return "candidate" in built ? built.candidate : undefined;
}

/** The answer key as the fingerprint projects it: set order and tool shape are not differences. */
function keyOf(question: CheckedQuestion): unknown {
  const { key } = question.entry;
  if (key.kind === "probe") {
    return {
      correctValues: [...key.correctValues].sort(),
      explanation: key.explanation,
    };
  }
  return key.kind === "recall"
    ? { committedAnswer: key.committedAnswer }
    : null;
}

/** Presentation order is shuffled per occurrence, so options compare as an unordered set. */
function optionsOf(question: CheckedQuestion): unknown {
  if (question.entry.face.kind !== "probe") {
    return null;
  }
  return question.entry.face.options
    .map(({ label, value }) => ({ label, value }))
    .sort((left, right) =>
      left.value === right.value
        ? left.label.localeCompare(right.label)
        : left.value.localeCompare(right.value)
    );
}

function multiSelectOf(question: CheckedQuestion): unknown {
  return question.entry.face.kind === "probe"
    ? question.entry.face.multiSelect
    : null;
}

/**
 * Name only the fields that differ. A different graded tool changes the whole answer shape,
 * so it is named alone rather than with the options/key/multiSelect it implies.
 */
function differingFields(
  checked: CheckedQuestion,
  posed: CheckedQuestion
): readonly string[] {
  const sameKind = checked.entry.face.kind === posed.entry.face.kind;
  const differs: Record<(typeof PUBLISH_FIELDS)[number], boolean> = {
    details: checked.entry.face.details !== posed.entry.face.details,
    key: sameKind && !isDeepStrictEqual(keyOf(checked), keyOf(posed)),
    multiSelect: sameKind && multiSelectOf(checked) !== multiSelectOf(posed),
    options:
      sameKind && !isDeepStrictEqual(optionsOf(checked), optionsOf(posed)),
    text: checked.entry.face.text !== posed.entry.face.text,
    tool: checked.tool !== posed.tool,
  };
  return PUBLISH_FIELDS.filter((field) => differs[field]);
}

function publishMismatch(input: {
  readonly before: readonly TranscriptEntry[];
  readonly posed: CheckedQuestion;
  readonly receipt: CheckReceipt;
}): string {
  const checked = checkedQuestion(input.before, input.receipt);
  const fields = checked ? differingFields(checked, input.posed) : [];
  // A receipt whose saved check call cannot be rebuilt keeps the plain sentence.
  return fields.length === 0
    ? "The question differs from the one the receipt approved."
    : `The question differs from the one the receipt approved in: ${fields.join(", ")}. Pose the approved question exactly, or check the new one.`;
}

function gradedAdmission(input: {
  readonly askedAt: number;
  readonly before: readonly TranscriptEntry[];
  readonly call: ToolCall;
  readonly mutates: boolean;
  readonly preparation: Preparation | null;
  readonly preserveEscapedNewlines?: boolean;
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
      refusal: receiptCorrection(input),
    };
  }
  const receipt = input.receipts.find((item) => item.id === receiptId);
  if (!receipt) {
    return {
      refusal: receiptCorrection(input),
    };
  }
  if (input.used.has(receipt.id)) {
    return {
      refusal: `${receiptCorrection(input)} The supplied receipt was already used for another card. Each accepted check authorizes exactly one question.`,
    };
  }
  const { preparation } = input;
  if (
    !(preparation && receipt.briefId === preparation.id) ||
    receipt.targetRevision !== input.target.revision ||
    preparation.targetRevision !== input.target.revision
  ) {
    return {
      refusal: `${receiptCorrection(input)} The supplied receipt names a stale preparation or target revision.`,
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
    input.askedAt,
    input.preserveEscapedNewlines
  );
  if (!("candidate" in built)) {
    return {
      refusal: `Invalid tool input for tool "${input.call.name}":\n${built.problems.map((problem: string) => `- ${problem}`).join("\n")}`,
    };
  }
  if (candidateFingerprint(built.candidate) !== receipt.fingerprint) {
    return {
      refusal: `${receiptCorrection(input)} ${publishMismatch({
        before: input.before,
        posed: built.candidate,
        receipt,
      })}`,
    };
  }
  input.used.add(receipt.id);
  return { question: built.candidate.entry };
}

function savedNewlineCompatibility(
  build: (preserveEscapedNewlines: boolean) => AdmissionResult,
  saved: QuestionEntry | undefined
): AdmissionResult {
  const repaired = build(false);
  if (
    !saved ||
    ("question" in repaired && isDeepStrictEqual(repaired.question, saved))
  ) {
    return repaired;
  }
  // Decision §49: old cards/receipts keep their exact bytes. Only revalidating an
  // already-saved card can try the pre-repair parser; new calls never take this branch.
  const legacy = build(true);
  return "question" in legacy && isDeepStrictEqual(legacy.question, saved)
    ? legacy
    : repaired;
}

/**
 * The single pure admission predicate shared by append, repair and invariants. It reads only the
 * pre-assistant prefix, so a result saved in the same batch can never bootstrap permission.
 */
export function admitSourceGrounded(input: {
  readonly allowFinish?: boolean;
  readonly askedAt: number;
  readonly assistantId: string;
  readonly before: readonly TranscriptEntry[];
  readonly mechanics: Mechanics;
  readonly message: AssistantMessage;
  readonly savedQuestions?: readonly QuestionEntry[];
  /** Already decoded immutable course target, when validating the saved record. */
  readonly fixedTarget?: Target;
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
  const target = input.fixedTarget ?? currentTarget(before);
  const preparation = preparationForTarget(before, target);
  const gaps = savedGaps(before);
  const receipts = savedReceipts(before);
  const used = usedReceipts(before);
  const mutates = calls.some((call) => call.name === "probe_prepare");
  calls.forEach((call, ordinal) => {
    const source: CallRef = { assistantId, ordinal };
    let result: AdmissionResult | undefined;
    if (call.name === "probe_finish_choice" && input.allowFinish) {
      result = finishChoiceAdmission({
        askedAt,
        before,
        call,
        mutates,
        source,
      });
    } else if (call.name === "ask_user_question") {
      result = savedNewlineCompatibility(
        (preserveEscapedNewlines) =>
          askAdmission(call, source, askedAt, preserveEscapedNewlines),
        input.savedQuestions?.find(
          (question) => question.source.ordinal === ordinal
        )
      );
    } else if (call.name === "probe_source_gap") {
      result = gapAdmission({ askedAt, call, gaps, source, target });
    } else if (call.name === "probe" || call.name === "recall") {
      result = savedNewlineCompatibility(
        (preserveEscapedNewlines) =>
          gradedAdmission({
            askedAt,
            before,
            call,
            mutates,
            preparation,
            preserveEscapedNewlines,
            receipts,
            source,
            target,
            used,
          }),
        input.savedQuestions?.find(
          (question) => question.source.ordinal === ordinal
        )
      );
    }
    if (result === undefined) {
      return;
    }
    if ("refusal" in result) {
      invalid(
        refusals,
        ordinal,
        refusalMessage(before, call.name, call.arguments, result.refusal)
      );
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
