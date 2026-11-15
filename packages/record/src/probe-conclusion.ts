import { isDeepStrictEqual } from "node:util";
import {
  type CallRef,
  completionInputSchema,
  FINISH_OPTIONS,
  finishChoiceInputSchema,
  type QuestionEntry,
  questionIdentity,
} from "@learning-harness/questions";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { ProbeAssessment, TranscriptEntry } from "./index.ts";
import type { CompletionEvidence } from "./probe-conclusion-schema.ts";
import type { Preparation } from "./probe-preparation.ts";
import {
  admitSourceGrounded,
  currentPreparation,
  currentTarget,
  savedPreparations,
  savedReceipts,
} from "./probe-preparation.ts";
import { questionStates, toolCalls } from "./transcript.ts";

export const MUTATION_REFUSAL =
  "Do not conclude in a batch containing probe_prepare. Wait for that result, then use the current brief and target revision in the next assistant batch in this same turn.";
const ACTIONS =
  "Continue probing each missing bound: check a harder supported or consented question first, then pose it in a later assistant batch in this same turn; probe below a miss for a floor. If a boundary cannot be measured, offer probe_finish_choice with these exact limits (Continue diagnosis / Begin teaching with these limits / Pause here). No assessment was recorded.";

export function diagnosticAnswers(entries: readonly TranscriptEntry[]) {
  let ordinal = 0;
  return questionStates(entries).flatMap((state) => {
    const at = entries.findIndex(
      (entry) => entry.id === state.entry.source.assistantId
    );
    const owner = entries[at];
    const call =
      owner?.kind === "assistant"
        ? toolCalls(owner.message)[state.entry.source.ordinal]
        : undefined;
    if (!call || (call.name !== "probe" && call.name !== "recall")) {
      return [];
    }
    ordinal += 1;
    const before = entries.slice(0, at);
    const admitted =
      owner?.kind === "assistant" &&
      admitSourceGrounded({
        askedAt: owner.message.timestamp,
        assistantId: owner.id,
        before,
        mechanics: call.name === "probe" ? "choice" : "recall",
        message: owner.message,
        savedQuestions: owner.questions,
      }).questions.some((question) => question.id === state.entry.id);
    const receipt = admitted
      ? savedReceipts(before).find(
          (candidate) => candidate.id === call.arguments.supportReceipt
        )
      : undefined;
    const answer =
      state.kind === "answered" && state.answer.kind === "probe"
        ? state.answer
        : undefined;
    return [
      {
        answer,
        handle: `q${ordinal}`,
        question: state.entry.id,
        receipt,
        state:
          state.kind === "answered" && state.answer.kind === "skipped"
            ? "skipped"
            : state.kind,
      },
    ];
  });
}
export function completionCatalog(
  entries: readonly TranscriptEntry[]
): string[] {
  const brief = currentPreparation(entries);
  const answers = diagnosticAnswers(entries);
  return [
    ...answers.map(
      (item) =>
        `Answer (data): ${JSON.stringify({ brief: item.receipt ? briefLabel(entries, item.receipt.briefId) : null, confidence: item.answer?.confidence, correct: item.answer?.correct, criterionId: item.receipt?.criterionId, dontKnow: item.answer?.dontKnow, handle: item.handle, state: item.state })}`
    ),
    ...(brief?.criteria.map((criterion) => {
      const eligible = answers.filter(
        (answer) =>
          answer.receipt?.briefId === brief.id &&
          answer.receipt.criterionId === criterion.id &&
          answer.receipt.targetRevision === brief.targetRevision
      );
      return `Bounds (data): ${JSON.stringify({ ceiling: eligible.filter((q) => q.answer && (!q.answer.correct || q.answer.dontKnow)).map((q) => q.handle), criterionId: criterion.id, floor: eligible.filter((q) => q.answer?.correct && !q.answer.dontKnow).map((q) => q.handle) })}`;
    }) ?? []),
    ...finishChoices(entries).map(
      (choice) =>
        `Finish choice (data): ${JSON.stringify({ handle: choice.handle, question: choice.question.id, selected: choice.selected, state: choice.state })}`
    ),
  ];
}
function briefLabel(entries: readonly TranscriptEntry[], id: string): string {
  const index = savedPreparations(entries).findIndex(
    (brief) => brief.id === id
  );
  return index < 0 ? id : `b${index + 1}`;
}
/** Repeated semantic refusals are saved with ok:false, not isError:true. Keep their diagnosis
 * occurrence-scoped without altering the older preparation/receipt refusal detector. */
export function conclusionRetryMessage(
  entries: readonly TranscriptEntry[],
  input: unknown,
  error: string
): string {
  const previous = entries.findLast(
    (entry) => entry.kind === "tool" && entry.message.toolName === "probe_done"
  );
  if (
    previous?.kind !== "tool" ||
    (previous.message.details as { ok?: boolean } | undefined)?.ok !== false
  ) {
    return error;
  }
  const owner = entries.find(
    (entry) => entry.id === previous.source.assistantId
  );
  const call =
    owner?.kind === "assistant"
      ? toolCalls(owner.message)[previous.source.ordinal]
      : undefined;
  if (!call) {
    return error;
  }
  return isDeepStrictEqual(call.arguments, input)
    ? `This repeats the same refused probe_done arguments; collect the missing evidence or offer the fixed choice instead.\n${error}`
    : error;
}
type Checked =
  | { ok: true; completion: CompletionEvidence }
  | { ok: false; error: string };
/** The request catalog already carries every row, so a refusal lists only the rows to repair. */
function refusal(
  error: string,
  entries: readonly TranscriptEntry[],
  actions = ACTIONS,
  relevant?: ReadonlySet<string>
): Checked {
  const catalog = completionCatalog(entries).filter(
    (line) => actions !== ACTIONS || !line.startsWith("Finish choice")
  );
  const rows =
    relevant && relevant.size > 0
      ? catalog.filter((line) =>
          [...relevant].some((id) => line.includes(JSON.stringify(id)))
        )
      : catalog;
  return {
    error: `${error}\n${actions}\n${(rows.length > 0 ? rows : catalog).join("\n")}`,
    ok: false,
  };
}
type Authoring = Static<typeof completionInputSchema>;
type Row = Authoring["strands"][number];
function supersededLimits(
  entries: readonly TranscriptEntry[],
  brief: Preparation
): CompletionEvidence["limits"] {
  return savedPreparations(entries)
    .filter(
      (previous) =>
        previous.id !== brief.id &&
        previous.targetRevision === brief.targetRevision
    )
    .flatMap((previous) =>
      previous.criteria.map((criterion) => ({
        bound: "superseded" as const,
        briefId: previous.id,
        criterionId: criterion.id,
        label: criterion.ability,
      }))
    );
}
class EvidenceCheck {
  readonly issues: string[] = [];
  readonly relevant = new Set<string>();
  readonly limits: CompletionEvidence["limits"] = [];
  readonly strands: CompletionEvidence["strands"] = [];
  readonly outcomes = new Map<string, CompletionEvidence["outcomes"][number]>();
  readonly represented = new Set<string>();
  readonly indices = new Set<number>();
  readonly answers: ReturnType<typeof diagnosticAnswers>;
  readonly entries: readonly TranscriptEntry[];
  readonly assessment: ProbeAssessment;
  readonly raw: Authoring;
  readonly brief: Preparation;
  constructor(
    entries: readonly TranscriptEntry[],
    assessment: ProbeAssessment,
    raw: Authoring,
    brief: Preparation
  ) {
    this.entries = entries;
    this.assessment = assessment;
    this.raw = raw;
    this.brief = brief;
    this.answers = diagnosticAnswers(entries);
  }
  checkRows() {
    for (const row of this.raw.strands) {
      this.checkRow(row);
    }
    if (this.indices.size !== this.assessment.strands.length) {
      this.issues.push(
        "Every assessment strand needs exactly one completion row."
      );
    }
  }
  checkRow(row: Row) {
    const before = this.issues.length;
    if (
      this.indices.has(row.strandIndex) ||
      row.strandIndex >= this.assessment.strands.length
    ) {
      this.issues.push(`Invalid or duplicate strandIndex ${row.strandIndex}.`);
    }
    this.indices.add(row.strandIndex);
    if (
      !this.brief.criteria.some((criterion) => criterion.id === row.criterionId)
    ) {
      this.issues.push(
        `Unknown current criterion ${JSON.stringify(row.criterionId)}.`
      );
    }
    this.represented.add(row.criterionId);
    const used = new Set<string>();
    const floor = row.floor.flatMap((ref) =>
      this.resolve(ref, row, "floor", used)
    );
    const ceiling = row.ceiling.flatMap((ref) =>
      this.resolve(ref, row, "ceiling", used)
    );
    if (floor.length === 0) {
      this.missing(row, "floor");
    }
    if (ceiling.length === 0) {
      this.missing(row, "ceiling");
    }
    if (this.issues.length > before) {
      this.relevant.add(row.criterionId);
    }
    this.strands.push({ ...row, ceiling, floor });
  }
  missing(row: Row, side: "floor" | "ceiling") {
    this.limits.push({
      bound: side,
      briefId: this.brief.id,
      criterionId: row.criterionId,
      strand: this.assessment.strands[row.strandIndex]?.strand ?? "",
      strandIndex: row.strandIndex,
    });
    if (this.raw.kind === "complete") {
      this.issues.push(
        `Strand ${row.strandIndex} (criterion ${JSON.stringify(row.criterionId)}) has ${side === "floor" ? "no saved correct answer. Probe below the miss to find a starting point" : "no answered wrong or don't-know question. Continue this strand with a harder supported or consented question"}.`
      );
    }
  }
  resolve(
    ref: string,
    row: Row,
    side: "floor" | "ceiling",
    used: Set<string>
  ): string[] {
    const found = this.answers.find(
      (candidate) => candidate.handle === ref || candidate.question === ref
    );
    const problem = this.referenceProblem(found, ref, row, side, used);
    if (problem) {
      this.issues.push(problem);
      return [];
    }
    if (!found?.answer) {
      return [];
    }
    used.add(found.question);
    this.outcomes.set(found.question, {
      correct: found.answer.correct,
      dontKnow: found.answer.dontKnow,
      question: found.question,
    });
    return [found.question];
  }
  referenceProblem(
    found: ReturnType<typeof diagnosticAnswers>[number] | undefined,
    ref: string,
    row: Row,
    side: "floor" | "ceiling",
    used: Set<string>
  ): string | undefined {
    if (!found) {
      return `Unknown diagnostic answer ${JSON.stringify(ref)}. Use the listed qN handles.`;
    }
    if (used.has(found.question)) {
      return `Duplicate answer ${found.handle} in strand ${row.strandIndex}.`;
    }
    const { receipt, answer } = found;
    if (
      receipt?.briefId !== this.brief.id ||
      receipt.targetRevision !== this.brief.targetRevision ||
      receipt.criterionId !== row.criterionId
    ) {
      const owner = receipt
        ? `${briefLabel(this.entries, receipt.briefId)}/${JSON.stringify(receipt.criterionId)}`
        : "no admitted current criterion";
      return `${found.handle} belongs to ${owner}, not current ${briefLabel(this.entries, this.brief.id)}/${JSON.stringify(row.criterionId)}. Reusing a criterion id in a replacement brief does not transfer evidence.`;
    }
    if (
      !answer ||
      (side === "floor"
        ? !answer.correct || answer.dontKnow
        : answer.correct && !answer.dontKnow)
    ) {
      return `${found.handle} is not an answered ${side === "floor" ? "correct" : "wrong or don't-know"} diagnostic; its state is ${found.state}.`;
    }
    return undefined;
  }
  checkOmissions() {
    const omitted = new Set<string>();
    for (const row of this.raw.omittedCriteria) {
      const before = this.issues.length;
      if (
        omitted.has(row.criterionId) ||
        !this.brief.criteria.some(
          (criterion) => criterion.id === row.criterionId
        )
      ) {
        this.issues.push(
          `Invalid or duplicate omitted criterion ${JSON.stringify(row.criterionId)}.`
        );
      } else if (this.represented.has(row.criterionId)) {
        this.issues.push(
          `Criterion ${JSON.stringify(row.criterionId)} is in both strands and omittedCriteria. A criterion represented by a strand row goes in strands only.`
        );
      }
      if (this.issues.length > before) {
        this.relevant.add(row.criterionId);
      }
      omitted.add(row.criterionId);
      this.limits.push({
        bound: "omitted",
        briefId: this.brief.id,
        criterionId: row.criterionId,
        label:
          this.brief.criteria.find(
            (criterion) => criterion.id === row.criterionId
          )?.ability ?? "Unmeasured area",
        reason: row.reason,
      });
    }
    for (const criterion of this.brief.criteria) {
      if (!(this.represented.has(criterion.id) || omitted.has(criterion.id))) {
        this.issues.push(
          `Current brief ${briefLabel(this.entries, this.brief.id)} criterion ${JSON.stringify(criterion.id)} is missing from completion. Probe it, or offer the fixed partial-finish choice naming it as not measured; a model-written dropped reason is not learner approval.`
        );
        this.relevant.add(criterion.id);
      }
    }
    if (this.raw.kind === "complete" && this.raw.omittedCriteria.length > 0) {
      this.issues.push("A complete conclusion cannot omit criteria.");
    }
  }
}
type FinishChoice = ReturnType<typeof finishChoices>[number];
/** Approval covers the fixed card's limits, not assessment wording or which valid
 * answers demonstrate an already measured side. Evidence is checked separately. */
function approvalFields(
  assessment: ProbeAssessment,
  completion: CompletionEvidence
) {
  const fields = new Map<string, unknown>([
    ["briefId", completion.briefId],
    ["targetRevision", completion.targetRevision],
  ]);
  for (const row of completion.strands) {
    fields.set(`strand ${row.strandIndex}`, {
      criterionId: row.criterionId,
      strand: assessment.strands[row.strandIndex]?.strand,
    });
  }
  for (const limit of completion.limits) {
    fields.set(
      `limit ${JSON.stringify([limit.briefId, limit.criterionId, limit.strandIndex ?? null, limit.bound])}`,
      limit
    );
  }
  return fields;
}
function approvalProblem(
  entries: readonly TranscriptEntry[],
  choice: FinishChoice | undefined,
  assessment: ProbeAssessment,
  completion: CompletionEvidence
): string | undefined {
  if (!choice) {
    return "No fixed finish card has been answered. Offer probe_finish_choice with these exact limits and wait for the learner's answer; an ordinary ask or source-gap practice consent does not approve finishing.";
  }
  if (choice.state === "pending") {
    const noneAnswered = !finishChoices(entries).some(
      (item) => item.state === "answered"
    );
    return `${noneAnswered ? "No fixed finish card has been answered; the" : "The"} latest fixed finish card ${choice.handle} is pending. Wait for its answer; an older approval does not authorize this card.`;
  }
  if (choice.selected === "continue" || choice.selected === "pause") {
    return `The latest fixed finish card ${choice.handle} was answered ${choice.selected === "continue" ? "Continue diagnosis" : "Pause here"}. ${choice.selected === "continue" ? "Continue diagnosis; if a boundary cannot be measured, offer probe_finish_choice with the proposed limits and wait for Begin teaching." : "Keep the probe open and wait for the learner to resume; do not conclude or offer another card automatically."}`;
  }
  if (choice.selected !== "begin-teaching") {
    return `The latest fixed finish card ${choice.handle} was answered without an exact Begin teaching selection (skipped, Other, don't-know or multiple selections). Keep the probe open; when the learner resumes, use probe_finish_choice and wait for an exact selection.`;
  }
  const approved = approvalFields(
    choice.proposal.assessment,
    choice.proposal.completion
  );
  const requested = approvalFields(assessment, completion);
  const differences = [...new Set([...approved.keys(), ...requested.keys()])]
    .filter((key) => !isDeepStrictEqual(approved.get(key), requested.get(key)))
    .map(
      (key) =>
        `- ${key}: approved (data) ${JSON.stringify(approved.get(key) ?? null)}; requested (data) ${JSON.stringify(requested.get(key) ?? null)}`
    );
  if (differences.length) {
    return `Approved limits differ from this conclusion:\n${differences.join("\n")}\nUse the approved limits with the current brief and target revision, or offer probe_finish_choice with the changed limits and wait for Begin teaching. Assessment wording alone does not require a new card.`;
  }
  return undefined;
}
/** One deterministic saved-prefix check shared by execution, append and stamped invariants. */
export function conclusionEvidence(
  entries: readonly TranscriptEntry[],
  input: {
    readonly assessment: ProbeAssessment;
    readonly completion?: unknown;
  },
  options: { readonly proposal?: boolean; readonly mutates?: boolean } = {}
): Checked {
  if (options.mutates) {
    return refusal(MUTATION_REFUSAL, entries);
  }
  const brief = currentPreparation(entries);
  const target = currentTarget(entries);
  if (!brief) {
    return refusal(
      "No accepted preparation exists for the current target.",
      entries
    );
  }
  const raw = input.completion;
  if (!Value.Check(completionInputSchema, raw)) {
    return refusal(
      `probe_done needs completion evidence for this session. Use briefId: "current", targetRevision: ${target.revision}, and the saved qN answers listed below.`,
      entries
    );
  }
  const requestedBrief =
    raw.briefId === "current"
      ? brief.id
      : (savedPreparations(entries).find(
          (_, index) => raw.briefId === `b${index + 1}`
        )?.id ?? raw.briefId);
  if (requestedBrief !== brief.id || raw.targetRevision !== target.revision) {
    return refusal(
      `Completion must name current ${briefLabel(entries, brief.id)} and targetRevision: ${target.revision}. Reusing a criterion id in a replacement brief does not transfer evidence.`,
      entries
    );
  }
  const check = new EvidenceCheck(entries, input.assessment, raw, brief);
  const { issues, limits, strands, outcomes } = check;
  check.checkRows();
  check.checkOmissions();
  if (
    options.proposal &&
    (raw.kind !== "partial" || raw.partialChoice !== undefined)
  ) {
    issues.push(
      'probe_finish_choice needs kind: "partial" with partialChoice omitted.'
    );
  }
  if (issues.length) {
    return refusal(issues.join("\n"), entries, ACTIONS, check.relevant);
  }
  limits.push(...supersededLimits(entries, brief));
  const completion: CompletionEvidence = {
    briefId: brief.id,
    kind: raw.kind,
    limits,
    omittedCriteria: raw.omittedCriteria,
    outcomes: [...outcomes.values()],
    strands,
    targetRevision: target.revision,
    version: 1,
  };
  if (raw.kind === "partial" && !options.proposal) {
    const choice = finishChoices(entries).at(-1);
    const problem = approvalProblem(
      entries,
      choice,
      input.assessment,
      completion
    );
    if (!choice || problem) {
      return refusal(
        problem ?? "No fixed finish card has been answered.",
        entries,
        "No assessment was recorded."
      );
    }
    // Authoring references are hints only: the saved latest fixed occurrence owns
    // approval. A mistyped or omitted fN must not make the learner approve twice.
    completion.partialChoice = choice.question.id;
  } else if (raw.kind === "complete" && raw.partialChoice !== undefined) {
    return refusal(
      "A complete conclusion does not use partialChoice.",
      entries
    );
  }
  return { completion, ok: true };
}
export function limitationText(completion: CompletionEvidence): string {
  return completion.limits
    .map((limit) => {
      const name = limit.label ?? limit.strand ?? "Unmeasured area";
      const labels = {
        ceiling: "upper boundary unmeasured (not mastered)",
        floor: "starting point unmeasured (no demonstrated prerequisite)",
        omitted: "not assessed",
        superseded: "superseded brief criterion, not assessed",
      };
      return `- ${name}: ${labels[limit.bound]}${limit.reason ? ` — ${limit.reason}` : ""}.`;
    })
    .join("\n");
}
export function finishChoiceAdmission(input: {
  readonly before: readonly TranscriptEntry[];
  readonly call: { readonly arguments: unknown };
  readonly source: CallRef;
  readonly askedAt: number;
  readonly mutates?: boolean;
}): { question: QuestionEntry } | { refusal: string } {
  if (!Value.Check(finishChoiceInputSchema, input.call.arguments)) {
    return {
      refusal:
        "probe_finish_choice needs assessment and a partial completion proposal with the exact missing bounds.",
    };
  }
  const checked = conclusionEvidence(input.before, input.call.arguments, {
    proposal: true,
    ...(input.mutates ? { mutates: true } : {}),
  });
  if (!checked.ok) {
    return { refusal: checked.error };
  }
  return {
    question: {
      askedAt: input.askedAt,
      face: {
        details: limitationText(checked.completion),
        kind: "ask",
        multiSelect: false,
        options: FINISH_OPTIONS.map((option) => ({ ...option })),
        text: "Some assessment limits are still unmeasured. How would you like to proceed?",
      },
      id: questionIdentity(input.source),
      key: { kind: "ask" },
      source: input.source,
    },
  };
}
export function finishChoices(entries: readonly TranscriptEntry[]) {
  let ordinal = 0;
  return questionStates(entries).flatMap((state) => {
    const at = entries.findIndex(
      (entry) => entry.id === state.entry.source.assistantId
    );
    const owner = entries[at];
    const call =
      owner?.kind === "assistant"
        ? toolCalls(owner.message)[state.entry.source.ordinal]
        : undefined;
    if (
      call?.name !== "probe_finish_choice" ||
      !Value.Check(finishChoiceInputSchema, call.arguments)
    ) {
      return [];
    }
    ordinal += 1;
    const checked = conclusionEvidence(entries.slice(0, at), call.arguments, {
      proposal: true,
    });
    if (!checked.ok) {
      return [];
    }
    const admitted = finishChoiceAdmission({
      askedAt: state.entry.askedAt,
      before: entries.slice(0, at),
      call,
      mutates:
        owner?.kind === "assistant" &&
        toolCalls(owner.message).some((item) => item.name === "probe_prepare"),
      source: state.entry.source,
    });
    if (
      !(
        "question" in admitted &&
        isDeepStrictEqual(admitted.question, state.entry)
      )
    ) {
      return [];
    }
    const answer =
      state.kind === "answered" &&
      state.answer.kind === "ask" &&
      !state.answer.dontKnow &&
      !state.answer.other?.trim() &&
      state.answer.values.length === 1
        ? state.answer.values[0]
        : undefined;
    return [
      {
        handle: `f${ordinal}`,
        proposal: {
          assessment: call.arguments.assessment,
          completion: checked.completion,
        },
        question: state.entry,
        selected: answer,
        state: state.kind,
      },
    ];
  });
}
