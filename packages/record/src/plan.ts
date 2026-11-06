import type { CallRef } from "@learning-harness/questions";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { TranscriptEntry } from "./index.ts";
import { parseMermaidPlan } from "./mermaid-plan.ts";
import { createTree, PlanTreeError } from "./plan-tree.ts";

// biome-ignore lint/performance/noBarrelFile: the record root exposes these copied pure plan operations.
export { parseMermaidPlan } from "./mermaid-plan.ts";
export { createTree, PlanTreeError } from "./plan-tree.ts";

/** LearnHarness core/contracts/plan.ts at 713377f; structure only, never mastery. */
// biome-ignore lint/style/useConsistentTypeDefinitions: closed JSON object type is assignable to Pi tool-result JsonValue.
export type PlanNode = {
  id: string;
  summary?: string;
  title: string;
};
// biome-ignore lint/style/useConsistentTypeDefinitions: closed JSON object type is assignable to Pi tool-result JsonValue.
export type PlanEdge = {
  from: string;
  to: string;
};
// biome-ignore lint/style/useConsistentTypeDefinitions: closed JSON object type is assignable to Pi tool-result JsonValue.
export type PlanTree = {
  edges: PlanEdge[];
  nodes: PlanNode[];
  version: number;
};
export interface SavedPlan {
  readonly mermaid: string;
  readonly source: CallRef;
  readonly tree: PlanTree;
}
export type PlanToolResult =
  | { readonly ok: true; readonly tree: PlanTree }
  | { readonly ok: false; readonly error: string };

export const planSuccessSchema = Type.Object({
  ok: Type.Literal(true),
  tree: Type.Object({
    edges: Type.Array(Type.Object({ from: Type.String(), to: Type.String() })),
    nodes: Type.Array(
      Type.Object({
        id: Type.String(),
        summary: Type.Optional(Type.String()),
        title: Type.String(),
      })
    ),
    version: Type.Integer({ minimum: 1 }),
  }),
});

export function planFromMermaid(mermaid: string): PlanToolResult {
  const parsed = parseMermaidPlan(mermaid);
  if (!(parsed.ok && parsed.plan)) {
    return { error: parsed.problems.join("\n"), ok: false };
  }
  try {
    return { ok: true, tree: createTree(parsed.plan.nodes, parsed.plan.edges) };
  } catch (error) {
    if (error instanceof PlanTreeError) {
      return { error: error.message, ok: false };
    }
    throw error;
  }
}

/** Fold in saved order: historical questions are validated against this prefix, never the latest rewrite. */
export function savedPlans(entries: readonly TranscriptEntry[]): SavedPlan[] {
  const plans: SavedPlan[] = [];
  for (const entry of entries) {
    if (
      entry.kind !== "tool" ||
      entry.message.toolName !== "plan_init" ||
      entry.message.isError ||
      !Value.Check(planSuccessSchema, entry.message.details)
    ) {
      continue;
    }
    const assistant = entries.find(
      (candidate) => candidate.id === entry.source.assistantId
    );
    if (assistant?.kind !== "assistant") {
      continue;
    }
    const calls = assistant.message.content.filter(
      (block) => block.type === "toolCall"
    );
    const call = calls[entry.source.ordinal];
    const mermaid = call?.arguments.mermaid;
    if (typeof mermaid !== "string") {
      continue;
    }
    plans.push({
      mermaid,
      source: entry.source,
      tree: entry.message.details.tree,
    });
  }
  return plans;
}
