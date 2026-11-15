import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fauxToolCall } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { Value } from "typebox/value";
import {
  answer,
  authoringSchema,
  questionFromCall,
  questionTools,
  reveal,
} from "../src/index.ts";

const base = {
  correctAnswer: "a",
  explanation: "Because A.",
  options: [
    { label: "A", value: "a" },
    { label: "B", value: "b" },
  ],
  question: "Which follows?",
};
const source = { assistantId: "teacher", ordinal: 0 };
const unknownMap = /matches no node/u;
const quotingRule = /no quotes|bare word/u;
const properties = (name: Parameters<typeof authoringSchema>[0]) =>
  (
    authoringSchema(name) as {
      properties: Record<string, { description?: string }>;
    }
  ).properties;

test("teacher schemas lead with required cycle role/node; prober schemas do not change", () => {
  for (const name of ["quiz", "explain"] as const) {
    const schema = authoringSchema(name);
    assert.deepEqual(Object.keys(properties(name)).slice(0, 2), [
      "type",
      "nodeId",
    ]);
    for (const role of ["predict", "check"]) {
      const args =
        name === "quiz"
          ? { ...base, nodeId: "a", type: role }
          : {
              correctAnswer: "Committed reason",
              nodeId: "a",
              question: "Why?",
              type: role,
            };
      assert.equal(Value.Check(schema, args), true);
      for (const missing of ["nodeId", "type"]) {
        const invalid = { ...args };
        Reflect.deleteProperty(invalid, missing);
        assert.equal(Value.Check(schema, invalid), false);
      }
    }
  }
  assert.equal(Object.hasOwn(properties("probe"), "nodeId"), false);
  assert.equal(Object.hasOwn(properties("recall"), "type"), false);
});

test("teacher calls share authoritative grading/shuffle and recall commitment; tags never become mastery", () => {
  const quiz = questionFromCall(
    fauxToolCall("quiz", { ...base, nodeId: "a", type: "predict" }),
    source,
    1,
    { nodeIds: ["a"] }
  );
  assert.ok(quiz.kind === "valid");
  assert.equal(quiz.entry.face.kind, "probe");
  assert.equal(quiz.entry.face.nodeId, "a");
  const graded = answer(
    quiz.entry,
    { confidence: 90, kind: "submit", values: ["a"] },
    2
  );
  assert.ok(graded.kind === "probe" && graded.correct);
  assert.deepEqual(reveal(quiz.entry, graded), {
    correctValues: ["a"],
    explanation: "Because A.",
    kind: "probe",
  });
  const explain = questionFromCall(
    fauxToolCall("explain", {
      correctAnswer: "Committed before learner",
      nodeId: "a",
      question: "Why?",
      type: "check",
    }),
    source,
    1,
    { nodeIds: ["a"] }
  );
  assert.ok(explain.kind === "valid");
  const words = answer(
    explain.entry,
    { kind: "submit", text: "My own answer" },
    2
  );
  assert.deepEqual(reveal(explain.entry, words), {
    committedAnswer: "Committed before learner",
    kind: "recall",
  });
  assert.equal("correct" in words, false);
});

test("unknown/no-map tags return the same correctable error at save and execution boundaries", async () => {
  let nodes: readonly string[] = [];
  const tools = questionTools("choice", { nodeIds: () => nodes });
  const [tool] = tools;
  assert.ok(tool && tool.name === "quiz");
  const args = { ...base, nodeId: "a", type: "check" };
  const invalid = questionFromCall(fauxToolCall("quiz", args), source, 1, {
    nodeIds: nodes,
  });
  assert.ok(invalid.kind === "invalid");
  assert.match(invalid.problems.join(), unknownMap);
  const result = await tool.execute("q", args);
  assert.equal(result.isError, true);
  assert.ok(
    result.content.some(
      (block) =>
        block.type === "text" &&
        block.text.includes(invalid.problems[0] ?? "never")
    )
  );
  nodes = ["a"];
  assert.equal((await tool.execute("q2", args)).isError, undefined);
  assert.deepEqual(
    questionTools("recall", { nodeIds: () => nodes }).map((t) => t.name),
    ["explain", "ask_user_question"]
  );
  assert.deepEqual(
    questionTools("choice").map((t) => t.name),
    ["probe", "ask_user_question"]
  );
});

test("the predict/check description drops the false quoting rule", () => {
  for (const name of ["quiz", "explain"] as const) {
    const { description } = Value.Parse(
      Type.Object({ description: Type.String() }),
      properties(name).type
    );
    assert.ok(description.includes("REQUIRED"));
    assert.doesNotMatch(description, quotingRule);
    assert.ok(
      description.includes("the question's role in the teaching cycle: predict")
    );
  }
});

test("teacher schema provenance preserves pinned upstream required-pair wording", async () => {
  const fixture = await readFile(
    new URL("./fixtures/learnharness-teacher-schemas.txt", import.meta.url),
    "utf8"
  );
  for (const name of ["quiz", "explain"] as const) {
    for (const key of ["type", "nodeId"]) {
      const description = properties(name)[key]?.description;
      assert.equal(typeof description, "string");
      assert.ok(fixture.includes("REQUIRED"));
      assert.ok(description?.includes("REQUIRED"));
    }
  }
  const [tool] = questionTools("choice", { nodeIds: () => ["chain-rule"] });
  assert.ok(tool);
  const example = tool.description.split("```json\n")[1]?.split("\n```")[0];
  assert.ok(example);
  assert.equal(Value.Check(authoringSchema("quiz"), JSON.parse(example)), true);
});
