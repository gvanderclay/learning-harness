import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import type { PlanTree } from "../src/index.ts";
import { createTree, parseMermaidPlan, planFromMermaid } from "../src/index.ts";

const cyclePattern = /cycle/u;
const graphInputs = [
  "graph TD\na[Alpha] --> b[Beta] --> c[Gamma]",
  'flowchart LR\n%% comment\nmps_translation["MPS = ribosomes building protein"] --> per_meal["Per-meal dose: ~20-40 g"]',
  "graph BT\na ==> b\nb -.-> c\na ==> b",
  'graph RL\nbare\nbracket[Bracket]\nparen("Paren")\na[First]\na[Second]',
  "graph TD\na\na[First label]\na[Second label]",
  "%% only a comment",
  "digraph G\na",
  "graph TD\nFoo Bar[x] --> y\na --> a\nsubgraph hi",
  "graph TD\nMPS[x]",
  "graph TD\nmps.translation[x]",
  "graph TD\na --> b\nb --> a",
  "graph TD",
];
async function original<T>(name: string): Promise<T> {
  const source = await readFile(
    new URL(`./fixtures/learnharness-${name}.txt`, import.meta.url),
    "utf8"
  );
  const javascript = stripTypeScriptTypes(source);
  return (await import(
    `data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`
  )) as T;
}

test("copied parser and DAG operations match the full pinned upstream sources", async () => {
  const parser = await original<{ parseMermaidPlan: typeof parseMermaidPlan }>(
    "mermaid-plan"
  );
  const tree = await original<{ createTree: typeof createTree }>("plan-tree");
  for (const input of graphInputs) {
    const parsed = parseMermaidPlan(input);
    assert.deepEqual(parsed, parser.parseMermaidPlan(input), input);
    if (parsed.ok && parsed.plan) {
      const canonical = (make: typeof createTree) => {
        try {
          return make(parsed.plan?.nodes ?? [], parsed.plan?.edges ?? []);
        } catch (error) {
          assert.ok(error instanceof Error);
          return error.message;
        }
      };
      assert.deepEqual(
        canonical(createTree),
        canonical(tree.createTree),
        input
      );
    }
  }
});

test("DAG errors reject unknown endpoints, duplicate ids/edges, self loops, and cycles without mutation", () => {
  const a = { id: "a", title: "A" },
    b = { id: "b", title: "B" };
  const nodes = [a, b];
  const edges = [{ from: "a", to: "b" }];
  const tree = createTree(nodes, edges);
  assert.deepEqual(tree, { edges, nodes, version: 1 });
  assert.notEqual(tree.nodes, nodes);
  for (const operation of [
    () => createTree([a, a], []),
    () => createTree(nodes, [{ from: "a", to: "ghost" }]),
    () => createTree(nodes, [{ from: "ghost", to: "a" }]),
    () => createTree(nodes, [...edges, ...edges]),
    () => createTree(nodes, [{ from: "a", to: "a" }]),
    () => createTree(nodes, [...edges, { from: "b", to: "a" }]),
    () => createTree([{ id: "", title: "A" }], []),
    () => createTree([{ id: "a", title: "" }], []),
  ]) {
    assert.throws(operation);
  }
  assert.deepEqual(nodes, [a, b]);
  assert.deepEqual(edges, [{ from: "a", to: "b" }]);
  assert.equal("doneNodeIds" in tree, false);
  assert.equal("currentNodeId" in tree, false);
});

test("plan result returns all correctable parser errors, rejects cycles, and imposes no stale node-count limit", () => {
  const bad = planFromMermaid(
    "graph TD\nFoo Bar[x] --> y\na --> a\nsubgraph hi"
  );
  assert.ok(!bad.ok);
  for (const line of ["line 2", "line 3", "line 4"]) {
    assert.ok(bad.error.includes(line));
  }
  const cyclic = planFromMermaid("graph TD\na --> b\nb --> a");
  assert.ok(!cyclic.ok);
  assert.match(cyclic.error, cyclePattern);
  for (const count of [1, 16, 40]) {
    const source =
      "graph TD\n" +
      Array.from(
        { length: count },
        (_, index) => `node-${index}[Node ${index}]`
      ).join("\n");
    const result = planFromMermaid(source);
    assert.ok(result.ok);
    assert.equal(result.tree.nodes.length, count);
    const structure: PlanTree = result.tree;
    assert.equal(structure.version, 1);
  }
});
