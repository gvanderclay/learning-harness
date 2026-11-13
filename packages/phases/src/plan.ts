import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  type PlanTree,
  planFromMermaid,
  type RecordView,
  type SavedPlan,
} from "@learning-harness/record";
import { type Static, Type } from "typebox";

/** LearnHarness `src/agent/tools/plan.ts` PLAN_NODE_IDS_REMINDER at 713377f, verbatim. */
export const PLAN_NODE_IDS_REMINDER =
  "These are the plan's node ids — the only valid nodeId values for every quiz and explain call from here on. Reference them exactly.";

/** LearnHarness `src/agent/tools/plan.ts` planInitInput at 713377f, verbatim. */
const planInitInput = Type.Object({
  mermaid: Type.String({
    description:
      "A mermaid graph block (any direction), e.g.:\ngraph TD\n  primitives[Number primitives] --> operators[Arithmetic operators] --> expressions[Evaluating expressions]\n" +
      "The only strict rule: ids are permanent lowercase slugs (a-z, 0-9, hyphens/underscores) — checks reference them via nodeId. " +
      "Titles are free single-line text; `-->` means 'from = prerequisite' (chains fine); no subgraphs, styles, or classes.",
    minLength: 1,
  }),
});

/**
 * Adapted from LearnHarness `src/agent/tools/plan.ts` at 713377f. Three edits:
 * "in the plan window" names upstream's floating window, which this app does not have;
 * "5–15 nodes … one reasoning step per node, compress" contradicts the copied
 * `teacher/10-planning.md` (no size ceiling; a node may take one step or five) and
 * teaching-methodology §7b (plan nodes are not reasoning steps). Upstream's parser
 * enforces neither bound, so neither does ours; the method text wins.
 * Calling immediately after the probe conflicts with source-first track planning
 * (session learning_d1dc8a16ea73fa90d5d3ad1c38f5f169; spec §11): finish planning/reading first.
 */
export const PLAN_INIT_DESCRIPTION =
  "Write or REWRITE this session's plan map — the dependency graph the learner follows live beside the lesson. " +
  "Call once after planning and any source reading it needs, to present the map; re-call whenever the map is wrong (the new block replaces the old tree). " +
  "A mermaid graph block (any direction): one node per line (`slug[Short Title]` — slugs are permanent lowercase ids: a-z, 0-9, hyphens/underscores), " +
  "`-->` edges meaning 'from must be understood before to' (chains fine). A map, not a syllabus: nodes are structural landmarks, not single reasoning steps — as many as the subject needs. " +
  "Every check you fire names the node it assesses via `nodeId`; where the lesson stands derives from those tags.";

export type PlanInitDetails =
  | { readonly ok: true; readonly tree: PlanTree }
  | { readonly ok: false; readonly error: string };

/** Upstream serverExecute convention: a refusal is a JSON {ok:false,error} result, not
 * isError; the model reads the problems and retries. */
export function planInitTool(): AgentTool<
  typeof planInitInput,
  PlanInitDetails
> {
  return {
    description: PLAN_INIT_DESCRIPTION,
    execute: (_toolCallId, input: Static<typeof planInitInput>) => {
      const result = planFromMermaid(input.mermaid);
      const text = result.ok
        ? JSON.stringify({
            nodeIds: result.tree.nodes.map((node) => node.id),
            ok: true,
            reminder: PLAN_NODE_IDS_REMINDER,
          })
        : JSON.stringify(result);
      return Promise.resolve({
        content: [{ text, type: "text" }],
        details: result,
      });
    },
    executionMode: "sequential",
    label: "plan_init",
    name: "plan_init",
    parameters: planInitInput,
  };
}

/** The map a call is validated against: the latest successful map saved before its assistant
 * message, never a later rewrite (goal-first plan, increment 2). */
export function planBefore(
  view: RecordView,
  assistantId: string
): SavedPlan | null {
  const at = view.entries.findIndex((entry) => entry.id === assistantId);
  const earlier = new Set(
    view.entries
      .slice(0, at === -1 ? view.entries.length : at)
      .map((entry) => entry.id)
  );
  return (
    view.plans.findLast((plan) => earlier.has(plan.source.assistantId)) ?? null
  );
}

export interface PlanPosition {
  readonly current: string | null;
  readonly visited: readonly string[];
}

/** LearnHarness `src/core/contracts/plan.ts` derivePlanStatusesLh at 713377f: position from
 * tagged quiz/explain CALLS in order, consecutive duplicates collapsed, unknown ids ignored. */
export function planPosition(view: RecordView, tree: PlanTree): PlanPosition {
  const ids = new Set(tree.nodes.map((node) => node.id));
  const runs: string[] = [];
  for (const entry of view.entries) {
    if (entry.kind !== "assistant") {
      continue;
    }
    for (const block of entry.message.content) {
      if (
        block.type !== "toolCall" ||
        (block.name !== "quiz" && block.name !== "explain")
      ) {
        continue;
      }
      const nodeId: unknown = block.arguments.nodeId;
      if (
        typeof nodeId === "string" &&
        ids.has(nodeId) &&
        runs.at(-1) !== nodeId
      ) {
        runs.push(nodeId);
      }
    }
  }
  return {
    current: runs.at(-1) ?? null,
    visited: [...new Set(runs.slice(0, -1))],
  };
}

function quoted(title: string): string {
  return `"${title.replaceAll('"', "#quot;")}"`;
}

/** Canonical render source from the validated tree, so the page renders only the parsed
 * subset, never model-authored Mermaid directives. Node ids become positional aliases
 * (n0, n1, …): a valid plan slug such as `end` or `graph` is a Mermaid keyword. */
export function canonicalMermaid(tree: PlanTree): string {
  const alias = new Map(
    tree.nodes.map((node, index) => [node.id, `n${index}`])
  );
  return [
    "graph TD",
    ...tree.nodes.map(
      (node) => `  ${alias.get(node.id)}[${quoted(node.title)}]`
    ),
    ...tree.edges.map(
      (edge) => `  ${alias.get(edge.from)} --> ${alias.get(edge.to)}`
    ),
  ].join("\n");
}
