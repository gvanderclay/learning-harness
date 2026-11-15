import type { ToolCall } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { explainInputBase, quizInputBase } from "./authoring.ts";
import type { CallRef, QuestionEntry } from "./index.ts";
import { questionFromCall, questionIdentity } from "./index.ts";

/**
 * Source-grounded probing support (spec §11, execution plan §4).
 * New-policy graded calls name a receipt; the policy-specific schemas add exactly that field so
 * historical prompt and tool-declaration bytes stay unchanged.
 */

const receiptDescription =
  "REQUIRED. The exact receipt id from a successful probe_question_check for this question. " +
  "A graded question without a matching, unused receipt is refused and no card is shown.";

export const probeWithReceiptSchema = Type.Object({
  ...quizInputBase.properties,
  supportReceipt: Type.String({ description: receiptDescription }),
});
export const recallWithReceiptSchema = Type.Object({
  ...explainInputBase.properties,
  supportReceipt: Type.String({ description: receiptDescription }),
});

export type ApprovedQuestionTool = "probe" | "recall";

export interface Candidate {
  readonly entry: QuestionEntry;
  readonly tool: ApprovedQuestionTool;
}

export function approvedToolFor(
  name: string
): ApprovedQuestionTool | undefined {
  return name === "probe" || name === "recall" ? name : undefined;
}

/** Normalize a proposed graded question with the questions package, before any model IO.
 * Callers pass the real call source when the candidate is about to be saved, so the saved
 * question id and its seeded option order belong to that occurrence; preflight keeps the
 * synthetic zero time until final admission supplies the owning assistant timestamp. */
export function candidateOf(
  name: string,
  args: unknown,
  source: CallRef = { assistantId: "probe-question-check", ordinal: 0 },
  askedAt = 0,
  preserveEscapedNewlines = false
):
  | { readonly candidate: Candidate }
  | { readonly problems: readonly string[] } {
  const tool = approvedToolFor(name);
  if (!tool) {
    return { problems: [`"${name}" is not a graded probe tool.`] };
  }
  const call: ToolCall = {
    arguments: (typeof args === "object" && args !== null
      ? args
      : {}) as ToolCall["arguments"],
    id: "candidate",
    name,
    type: "toolCall",
  };
  const built = questionFromCall(call, source, askedAt, {
    preserveEscapedNewlines,
  });
  return built.kind === "valid"
    ? { candidate: { entry: built.entry, tool } }
    : { problems: built.problems };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Shuffle-independent semantic fingerprint: presentation order, occurrence id and time are
 * excluded; every option label/value pair, the correct-value set, stem, details, explanation,
 * multiSelect, recall answer and mode are preserved.
 */
export function candidateFingerprint(candidate: Candidate): string {
  const { face, key } = candidate.entry;
  return canonical({
    committedAnswer: key.kind === "recall" ? key.committedAnswer : null,
    correctValues: key.kind === "probe" ? [...key.correctValues].sort() : null,
    details: face.details ?? null,
    explanation: key.kind === "probe" ? key.explanation : null,
    multiSelect: face.kind === "probe" ? face.multiSelect : null,
    options:
      face.kind === "probe"
        ? face.options
            .map(({ label, value }) => ({ label, value }))
            .sort((left, right) =>
              left.value === right.value
                ? left.label.localeCompare(right.label)
                : left.value.localeCompare(right.value)
            )
        : null,
    text: face.text,
    tool: candidate.tool,
  });
}

export function supportReceiptOf(args: unknown): string | undefined {
  if (typeof args !== "object" || args === null) {
    return undefined;
  }
  const value = Reflect.get(args, "supportReceipt");
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

/** The exact saved question id for a call occurrence; the record and questions agree. */
export function questionIdForCall(source: CallRef): string {
  return questionIdentity(source);
}
