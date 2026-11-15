import assert from "node:assert/strict";
import { test } from "node:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import {
  type PracticeMaterial,
  practiceConclusionSchema,
  practiceExchanges,
  practiceProblemSchema,
  type SessionId,
  type TranscriptEntry,
  type TurnId,
} from "../src/index.ts";
import { assistant, call, result } from "./support.ts";

const material: PracticeMaterial = {
  assessment: "Floor: cache miss.",
  edges: [],
  nodes: [{ id: "share", title: "Shared promise" }],
  source: `learning_${"a".repeat(32)}` as SessionId,
  taught: "Share in-flight work.",
  title: "Shared work",
};
const problem = {
  mode: "recall",
  modelSolution: "Private solution",
  statement: "A fresh case?",
  target: ["Shared promise"],
};
const concluded = {
  missClass: "cue",
  outcome: "solvedWithHints",
  retest: true,
  rung: "R1",
  verdict: "Shared the work.",
};
function pair(
  id: string,
  name: string,
  args: Parameters<typeof call>[1],
  kind: string,
  isError = false
): TranscriptEntry[] {
  const toolCall = call(name, args, "reused-raw-id");
  return [
    {
      id,
      kind: "assistant",
      message: assistant([toolCall]),
      questions: [],
      turn: "turn:test" as TurnId,
    },
    {
      id: `${id}:result`,
      kind: "tool",
      message: result(toolCall, { details: { kind }, isError }),
      source: { assistantId: id, ordinal: 0 },
      turn: "turn:test" as TurnId,
    },
  ];
}
const quotingRule = /no quotes|bare word/u;
const demandMode = /recall, discrimination, or composition\.$/u;
const noMiss = /or null = no miss\.$/u;
const outcome = /surrendered\.$/u;
const rung = /R0 through R5, or null = no hint was given\.$/u;

test("practice schema descriptions drop the false quoting rule", () => {
  const fields = {
    ...practiceProblemSchema.properties,
    ...practiceConclusionSchema.properties,
  } as Record<string, { description?: string }>;
  const descriptionOf = (name: string) =>
    Value.Parse(Type.Object({ description: Type.String() }), fields[name])
      .description;
  for (const name of ["mode", "missClass", "outcome", "rung"]) {
    const description = descriptionOf(name);
    assert.ok(description.includes("REQUIRED"), name);
    assert.doesNotMatch(description, quotingRule, name);
  }
  assert.match(descriptionOf("mode"), demandMode);
  assert.match(descriptionOf("missClass"), noMiss);
  assert.match(descriptionOf("outcome"), outcome);
  assert.match(descriptionOf("rung"), rung);
});

test("practice fold admits only successful result-aware occurrences, normalizes targets and joins the original reveal", () => {
  const entries = [
    ...pair("failed", "problem", problem, "practice-posed", true),
    ...pair("first", "problem", problem, "practice-posed"),
    ...pair(
      "duplicate",
      "problem",
      { ...problem, modelSolution: "must not replace" },
      "practice-posed"
    ),
    ...pair("failed-end", "conclude", concluded, "practice-concluded", true),
  ];
  let exchanges = practiceExchanges(entries, material);
  assert.equal(exchanges.length, 1);
  assert.deepEqual(exchanges[0]?.problem.target, ["share"]);
  assert.equal(exchanges[0]?.conclusion, undefined);
  entries.push(...pair("end", "conclude", concluded, "practice-concluded"));
  entries.push(
    ...pair(
      "next",
      "problem",
      { ...problem, statement: "A different surface" },
      "practice-posed"
    )
  );
  exchanges = practiceExchanges(entries, material);
  assert.equal(exchanges.length, 2);
  assert.equal(exchanges[0]?.problem.modelSolution, "Private solution");
  assert.equal(exchanges[0]?.conclusion?.retest, true);
  assert.equal(exchanges[0]?.conclusionId, JSON.stringify(["end", 0]));
  assert.equal(exchanges[1]?.conclusion, undefined);
});
test("a normal stop with a tool call has the same accepted pose as the installed Pi loop", () => {
  const entries = pair("normal-stop", "problem", problem, "practice-posed").map(
    (entry) =>
      entry.kind === "assistant"
        ? {
            ...entry,
            message: { ...entry.message, stopReason: "stop" as const },
          }
        : entry
  );
  assert.equal(practiceExchanges(entries, material).length, 1);
});

test("invalid targets, partial calls, unknown result shapes and aborted payloads never become problems", () => {
  assert.deepEqual(
    practiceExchanges(
      pair(
        "unknown",
        "problem",
        { ...problem, target: ["unknown"] },
        "practice-posed"
      ),
      material
    ),
    []
  );
  const entries = pair("partial", "problem", problem, "practice-posed");
  assert.deepEqual(practiceExchanges(entries.slice(0, 1), material), []);
  assert.deepEqual(
    practiceExchanges(
      pair("wrong-result", "problem", problem, "interrupted"),
      material
    ),
    []
  );
  for (const stopReason of ["aborted", "error", "length"] as const) {
    const changed = entries.map((entry) =>
      entry.kind === "assistant"
        ? { ...entry, message: { ...entry.message, stopReason } }
        : entry
    );
    assert.deepEqual(practiceExchanges(changed, material), []);
  }
});
