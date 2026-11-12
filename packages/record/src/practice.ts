import { healEncodedArguments } from "@learning-harness/questions";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import type { SessionId, TranscriptEntry } from "./index.ts";

export interface PracticeMaterial {
  readonly assessment: string;
  readonly edges: readonly { readonly from: string; readonly to: string }[];
  readonly nodes: readonly { readonly id: string; readonly title: string }[];
  readonly source: SessionId;
  readonly taught: string;
  readonly title: string;
}

export const practiceMaterialSchema = Type.Object({
  assessment: Type.String(),
  edges: Type.Array(Type.Object({ from: Type.String(), to: Type.String() })),
  nodes: Type.Array(Type.Object({ id: Type.String(), title: Type.String() }), {
    minItems: 1,
  }),
  source: Type.Unsafe<SessionId>(
    Type.String({ pattern: "^learning_[0-9a-f]{32}$" })
  ),
  taught: Type.String(),
  title: Type.String(),
});

// LearnHarness a636647 src/core/practice-problems.ts, copied with plan-node targets.
export const practiceProblemSchema = Type.Object({
  mode: Type.Union(
    [
      Type.Literal("recall"),
      Type.Literal("discrimination"),
      Type.Literal("composition"),
    ],
    {
      description:
        "REQUIRED — the demand mode: recall, discrimination, or composition (bare words, no quotes).",
    }
  ),
  modelSolution: Type.String({
    description:
      "REQUIRED — the full solution, moves in order, committed BEFORE the learner sees the problem. This IS the reveal — conclude shows it verbatim; never re-author it.",
    minLength: 1,
  }),
  statement: Type.String({
    description:
      "REQUIRED — the problem as the learner sees it (markdown + LaTeX). Must be self-contained and solvable from the session's material. NEVER announces the target proposition.",
    minLength: 1,
  }),
  target: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Plan node ids from the session material. Names are normalized to ids; unknown targets are rejected.",
      minItems: 1,
    })
  ),
});
export const practiceConclusionSchema = Type.Object({
  missClass: Type.Union(
    [
      ...(
        [
          "cue",
          "discrimination",
          "execution",
          "careless",
          "structural",
        ] as const
      ).map((miss) => Type.Literal(miss)),
      Type.Null(),
    ],
    {
      description:
        "REQUIRED — the miss classification: cue, discrimination, execution, careless, or structural — or null = no miss (bare, no quotes).",
    }
  ),
  outcome: Type.Union(
    [
      Type.Literal("solved"),
      Type.Literal("solvedWithHints"),
      Type.Literal("movedOn"),
      Type.Literal("surrendered"),
    ],
    {
      description:
        "REQUIRED — the outcome: solved, solvedWithHints, movedOn, or surrendered — bare words, no quotes.",
    }
  ),
  retest: Type.Boolean({
    description:
      "REQUIRED — true marks the problem for a fresh-surface retest before the session ends.",
  }),
  rung: Type.Union(
    [
      ...(["R0", "R1", "R2", "R3", "R4", "R5"] as const).map((rung) =>
        Type.Literal(rung)
      ),
      Type.Null(),
    ],
    {
      description:
        "REQUIRED — the hint-ladder rung the problem needed: R0 through R5, or null = no hint was given (bare, no quotes).",
    }
  ),
  verdict: Type.String({
    description:
      "REQUIRED — the plain-language verdict: what was credited, where it broke. On a wrong answer: localize the break, do NOT give the correction.",
  }),
});
export type PracticeProblem = Static<typeof practiceProblemSchema>;
export type PracticeConclusion = Static<typeof practiceConclusionSchema>;
export interface PracticeExchange {
  readonly conclusion?: PracticeConclusion;
  readonly conclusionId?: string;
  readonly id: string;
  readonly problem: PracticeProblem;
}

export function normalizedProblem(
  input: unknown,
  material: PracticeMaterial
): unknown {
  const healed = healEncodedArguments(input, practiceProblemSchema);
  if (
    !(
      healed &&
      typeof healed === "object" &&
      "target" in healed &&
      Array.isArray(healed.target)
    )
  ) {
    return healed;
  }
  return {
    ...healed,
    target: healed.target.length
      ? healed.target.map(
          (target) =>
            material.nodes.find(
              (node) => node.id === target || node.title === target
            )?.id ?? target
        )
      : undefined,
  };
}

function acceptedCall(
  owners: ReadonlyMap<string, Extract<TranscriptEntry, { kind: "assistant" }>>,
  entry: TranscriptEntry
) {
  if (entry.kind !== "tool" || entry.message.isError) {
    return;
  }
  const owner = owners.get(entry.source.assistantId);
  if (
    owner?.kind !== "assistant" ||
    ["error", "aborted", "length"].includes(owner.message.stopReason)
  ) {
    return;
  }
  const call = owner.message.content.filter(
    (block) => block.type === "toolCall"
  )[entry.source.ordinal];
  const { details } = entry.message;
  if (!(call && Value.Check(Type.Object({ kind: Type.String() }), details))) {
    return;
  }
  return {
    call,
    id: JSON.stringify([owner.id, entry.source.ordinal]),
    kind: details.kind,
  };
}

function admittedProblem(
  input: unknown,
  material: PracticeMaterial
): PracticeProblem | undefined {
  const problem = normalizedProblem(input, material);
  if (!Value.Check(practiceProblemSchema, problem)) {
    return;
  }
  return problem.target?.some(
    (id) => !material.nodes.some((node) => node.id === id)
  )
    ? undefined
    : problem;
}

/** Result-aware and occurrence-scoped: failed/aborted/dangling calls never pose or reveal. */
export function practiceExchanges(
  entries: readonly TranscriptEntry[],
  material: PracticeMaterial
): readonly PracticeExchange[] {
  const exchanges: PracticeExchange[] = [];
  const owners = new Map(
    entries.flatMap((entry) =>
      entry.kind === "assistant" ? [[entry.id, entry] as const] : []
    )
  );
  for (const entry of entries) {
    const accepted = acceptedCall(owners, entry);
    if (!accepted) {
      continue;
    }
    const { call, id, kind } = accepted;
    const active = exchanges.at(-1);
    if (call.name === "problem" && kind === "practice-posed") {
      if (active && !active.conclusion) {
        continue;
      }
      const problem = admittedProblem(call.arguments, material);
      if (problem) {
        exchanges.push({ id, problem });
      }
    } else if (call.name === "conclude" && kind === "practice-concluded") {
      const conclusion = healEncodedArguments(
        call.arguments,
        practiceConclusionSchema
      );
      if (
        active &&
        !active.conclusion &&
        Value.Check(practiceConclusionSchema, conclusion)
      ) {
        exchanges[exchanges.length - 1] = {
          ...active,
          conclusion,
          conclusionId: id,
        };
      }
    }
  }
  return exchanges;
}
