import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ToolCall } from "@earendil-works/pi-ai";
import { IsArray, IsObject } from "typebox";
import { Value } from "typebox/value";
import {
  answer,
  authoringSchema,
  compactForModel,
  isQuestionTool,
  placeholder,
  type QuestionEntry,
  type QuestionToolName,
  questionFromCall,
  questionTools,
  reveal,
} from "../src/index.ts";
import {
  calculus,
  example,
  multi,
  planets,
  slopeOptions,
  whitehead,
} from "./fixtures.ts";

const emptyLabelPattern = /label is empty/u;
const duplicatePattern = /same value/u;
const multiSelectPattern = /multiSelect/u;
const mercuryPattern = /Mercury/u;
const invalidInputPattern = /Invalid tool input/u;

function schemaProperties(name: QuestionToolName) {
  const schema = authoringSchema(name);
  assert.ok(IsObject(schema));
  return schema.properties;
}

function optionProperties(name: QuestionToolName) {
  const schema = schemaProperties(name).options;
  assert.ok(IsArray(schema));
  assert.ok(IsObject(schema.items));
  return schema.items.properties;
}

function call(name: string, args: ToolCall["arguments"]): ToolCall {
  return { arguments: args, id: "provider-id", name, type: "toolCall" };
}

function entry(
  args: ToolCall["arguments"] = planets,
  name = "probe",
  assistantId = "assistant",
  ordinal = 0
): QuestionEntry {
  const result = questionFromCall(
    call(name, args),
    { assistantId, ordinal },
    100
  );
  assert.equal(result.kind, "valid", JSON.stringify(result));
  return result.entry;
}

function invalid(
  args: ToolCall["arguments"],
  name = "probe"
): readonly string[] {
  const result = questionFromCall(
    call(name, args),
    { assistantId: "assistant", ordinal: 0 },
    100
  );
  assert.equal(result.kind, "invalid");
  return result.problems;
}

describe("question authoring", () => {
  it("copies the probe field order and omits teach metadata", () => {
    assert.deepEqual(Object.keys(schemaProperties("probe")), [
      "question",
      "options",
      "multiSelect",
      "explanation",
      "correctAnswer",
      "details",
    ]);
    assert.deepEqual(Object.keys(schemaProperties("recall")), [
      "question",
      "correctAnswer",
      "details",
    ]);
    assert.deepEqual(Object.keys(schemaProperties("ask_user_question")), [
      "question",
      "details",
      "options",
      "multiSelect",
    ]);
  });

  it("recognizes only this slice's question tools", () => {
    for (const name of ["probe", "recall", "ask_user_question"]) {
      assert.equal(isQuestionTool(name), true);
    }
    for (const name of [
      "quiz",
      "explain",
      "probe_done",
      "toString",
      "__proto__",
      "",
    ]) {
      assert.equal(isQuestionTool(name), false);
    }
    assert.ok(invalid({}, "unknown").length > 0);
  });

  it("normalizes option keys and keeps ask descriptions only", () => {
    const args = {
      options: [
        { description: "  Start here  ", label: "  Limits  ", value: " " },
        { description: "  ", label: " Chain rule ", value: " chain " },
      ],
      question: "Which topic first?",
    };
    const ask = entry(args, "ask_user_question");
    assert.equal(ask.face.kind, "ask");
    assert.deepEqual(ask.face.options, [
      { description: "Start here", label: "Limits", value: "Limits" },
      { label: "Chain rule", value: "chain" },
    ]);
    const probe = entry({
      ...args,
      correctAnswer: "Limits",
      explanation: "A reason",
    });
    assert.equal(probe.face.kind, "probe");
    assert.ok(probe.face.options.every((option) => !("description" in option)));
    assert.equal("description" in optionProperties("probe"), false);
    assert.equal("description" in optionProperties("ask_user_question"), true);
  });

  it("accepts the upstream planet and multi-select fixtures", () => {
    assert.equal(entry().key.kind, "probe");
    for (const correctAnswer of [
      multi.correctAnswer,
      JSON.stringify(multi.correctAnswer),
    ]) {
      const question = entry({ ...multi, correctAnswer });
      assert.equal(question.key.kind, "probe");
      assert.deepEqual(question.key.correctValues, ["a", "b"]);
    }
  });

  it("rejects invalid shapes before a learner can see a card", () => {
    for (const args of [
      {},
      { ...planets, options: "not json" },
      { ...planets, options: [{ label: "Only" }] },
      { ...planets, question: 42 },
      { ...planets, correctAnswer: [42] },
      { ...planets, multiSelect: "maybe" },
      { ...planets, explanation: null },
    ]) {
      assert.ok(invalid(args).length > 0);
    }
  });

  it("rejects empty labels and duplicate resolved values for ask and probe", () => {
    for (const name of ["probe", "ask_user_question"]) {
      assert.match(
        invalid(
          { ...planets, options: [{ label: " " }, { label: "Mercury" }] },
          name
        ).join(" "),
        emptyLabelPattern
      );
      assert.match(
        invalid(
          {
            ...planets,
            options: [
              { label: " A ", value: " same " },
              { label: "B", value: "same" },
            ],
          },
          name
        ).join(" "),
        duplicatePattern
      );
      assert.match(
        invalid(
          {
            ...planets,
            options: [{ label: "A" }, { label: "B", value: " A " }],
          },
          name
        ).join(" "),
        duplicatePattern
      );
    }
  });

  it("rejects missing, unmatched, and single-select multiple commitments", () => {
    for (const correctAnswer of ["", "[]", [], "cultural-diagnosis"]) {
      assert.ok(invalid({ ...planets, correctAnswer }).length > 0);
    }
    assert.match(
      invalid({ ...planets, correctAnswer: ["Venus", "Mercury"] }).join(" "),
      multiSelectPattern
    );
    assert.match(
      invalid({ ...planets, correctAnswer: "mercury" }).join(" "),
      mercuryPattern
    );
    const duplicateCommitment = entry({
      ...planets,
      correctAnswer: ["Mercury", "Mercury"],
    });
    assert.equal(duplicateCommitment.key.kind, "probe");
    assert.deepEqual(duplicateCommitment.key.correctValues, ["Mercury"]);
  });

  it("requires recall's commitment but does not trim its prose", () => {
    assert.ok(invalid({ question: "q" }, "recall").length > 0);
    assert.ok(
      invalid({ correctAnswer: "   ", question: "q" }, "recall").length > 0
    );
    const q = entry(
      {
        correctAnswer: "  The instantaneous rate of change.  ",
        question: "Explain a derivative.",
      },
      "recall"
    );
    assert.equal(q.key.kind, "recall");
    assert.equal(
      q.key.committedAnswer,
      "  The instantaneous rate of change.  "
    );
  });

  it("allows ungraded free text with no options", () => {
    const q = entry({ question: "What drives you?" }, "ask_user_question");
    assert.equal(q.face.kind, "ask");
    assert.deepEqual(q.face.options, []);
  });
});

describe("argument repair", () => {
  it("repairs encoded options and booleans through execution and saved-call parsing", async () => {
    const args = {
      correctAnswer: "slope",
      explanation: "The local rate of change.",
      multiSelect: "false",
      options: JSON.stringify(slopeOptions),
      question: "What does a derivative measure?",
    };
    const before = JSON.stringify(args);
    await Promise.all(
      questionTools("choice").map(async (tool) => {
        assert.ok(tool.prepareArguments);
        const prepared = tool.prepareArguments(args);
        assert.equal(Value.Check(tool.parameters, prepared), true);
        const result = await tool.execute("call", prepared);
        assert.notEqual(result.isError, true);
        assert.equal(result.terminate, true);
        const q = entry(args, tool.name);
        assert.ok(q.face.kind !== "recall");
        assert.deepEqual(
          [...q.face.options].sort((a, b) => a.value.localeCompare(b.value)),
          slopeOptions
        );
        assert.equal(q.face.multiSelect, false);
      })
    );
    assert.equal(JSON.stringify(args), before);
    const q = entry({
      ...multi,
      multiSelect: "true",
      options: JSON.stringify(multi.options),
    });
    assert.equal(q.face.kind, "probe");
    assert.equal(q.face.multiSelect, true);
  });

  it("leaves well-formed and unhealable arguments unchanged for validation", () => {
    const tool = questionTools("choice").find(
      (candidate) => candidate.name === "probe"
    );
    assert.ok(tool?.prepareArguments);
    assert.equal(tool.prepareArguments(planets), planets);
    const broken = { ...planets, options: "not json" };
    assert.equal(tool.prepareArguments(broken), broken);
    for (const options of ["{}", "null", '"not an array"']) {
      assert.ok(invalid({ ...planets, options }).length > 0);
    }
  });

  it("heals the Whitehead colon and quote debris without stripping free text", () => {
    const question = entry(whitehead);
    assert.equal(question.key.kind, "probe");
    assert.deepEqual(question.key.correctValues, ["parmenides"]);
    assert.equal(question.face.text, whitehead.question);
    assert.equal(question.key.explanation, whitehead.explanation);
    for (const correctAnswer of [
      ":parmenides",
      ': "parmenides" ',
      "`parmenides`",
      "'parmenides'.",
    ]) {
      const q = entry({ ...whitehead, correctAnswer });
      assert.equal(q.key.kind, "probe");
      assert.deepEqual(q.key.correctValues, ["parmenides"]);
    }
  });

  it("preserves the calculus fixture's exact sentence-final period", () => {
    const before = JSON.stringify(calculus);
    const q = entry(calculus);
    const correct = answer(
      q,
      { kind: "submit", values: [calculus.correctAnswer] },
      200
    );
    assert.equal(correct.kind, "probe");
    assert.equal(correct.correct, true);
    assert.equal(JSON.stringify(calculus), before);
  });

  it("matches exact punctuation and JSON-looking keys before stripping debris", () => {
    const keys = [
      "value",
      "value.",
      "value:",
      '"value"',
      "'value'",
      "`value`",
      ":value",
      '["a", "b"]',
      "[]",
      "a:b",
    ];
    for (const correctAnswer of keys) {
      const q = entry({
        correctAnswer,
        explanation: "The first literal is intended.",
        options: keys.map((value) => ({ label: value, value })),
        question: "Which literal?",
      });
      assert.equal(q.key.kind, "probe");
      assert.deepEqual(q.key.correctValues, [correctAnswer]);
      const result = answer(
        q,
        { kind: "submit", values: [correctAnswer] },
        200
      );
      assert.equal(result.kind, "probe");
      assert.equal(result.correct, true);
    }
  });

  it("preserves exact multi-select keys while repairing nonmatching entries", () => {
    for (const correctAnswer of [
      ["First.", ': "second"'],
      JSON.stringify(["First.", ': "second"']),
    ]) {
      const q = entry({
        correctAnswer,
        explanation: "Both claims follow.",
        multiSelect: true,
        options: [{ label: "First." }, { label: "Second", value: "second" }],
        question: "Which claims?",
      });
      assert.equal(q.key.kind, "probe");
      assert.deepEqual(q.key.correctValues, ["First.", "second"]);
    }
  });
});

describe("stable occurrence identity and display order", () => {
  it("reconstructs the same card across reloads without mutating the raw call", () => {
    const before = JSON.stringify(multi);
    const first = entry(multi);
    assert.deepEqual(entry(multi), first);
    assert.equal(first.askedAt, 100);
    assert.deepEqual(first.source, { assistantId: "assistant", ordinal: 0 });
    assert.equal(JSON.stringify(multi), before);
    assert.equal(first.face.kind, "probe");
    assert.deepEqual(first.face.options.map((option) => option.value).sort(), [
      "a",
      "b",
      "c",
    ]);
  });

  it("uses message plus ordinal, not a reused provider call id", () => {
    const first = entry(planets, "probe", "message", 0);
    assert.notEqual(entry(planets, "probe", "message", 1).id, first.id);
    assert.notEqual(entry(planets, "probe", "other", 0).id, first.id);
    const orders = new Set(
      Array.from({ length: 10 }, (_, ordinal) =>
        JSON.stringify(entry(multi, "probe", "message", ordinal).face)
      )
    );
    assert.ok(orders.size > 1);
  });
});

describe("lenient answers and reveal", () => {
  it("ignores unknown values, accepts missing confidence, and preserves both thinking channels", () => {
    const q = entry();
    const result = answer(
      q,
      {
        kind: "submit",
        thinking: "  guessed  ",
        thinkingWhileReading: " reading note ",
        values: ["unknown", "Mercury"],
      },
      200
    );
    assert.deepEqual(result, {
      answeredAt: 200,
      correct: true,
      dontKnow: false,
      kind: "probe",
      thinking: "guessed",
      thinkingWhileReading: "reading note",
      values: ["Mercury"],
    });
    assert.deepEqual(reveal(q, result), {
      correctValues: ["Mercury"],
      explanation: planets.explanation,
      kind: "probe",
    });
    assert.deepEqual(JSON.parse(compactForModel(result)), {
      correct: true,
      kind: "probe",
      thinking: "guessed",
      thinkingWhileReading: "reading note",
      values: ["Mercury"],
    });
  });

  it("keeps recognized values with don't-know, marks wrong, and drops confidence", () => {
    const result = answer(
      entry(),
      {
        confidence: 90,
        dontKnow: true,
        kind: "submit",
        values: ["Mercury", "unknown"],
      },
      200
    );
    assert.deepEqual(result, {
      answeredAt: 200,
      correct: false,
      dontKnow: true,
      kind: "probe",
      values: ["Mercury"],
    });
    assert.deepEqual(JSON.parse(compactForModel(result)), {
      dontKnow: true,
      kind: "probe",
      values: ["Mercury"],
    });
  });

  it("clamps and rounds confidence including zero", () => {
    for (const [confidence, expected] of [
      [90, 90],
      [150, 100],
      [-5, 0],
      [69.6, 70],
      [0, 0],
    ] satisfies [number, number][]) {
      const result = answer(entry(), { confidence, kind: "submit" }, 200);
      assert.equal(result.kind, "probe");
      assert.equal(result.confidence, expected);
    }
  });

  it("grades exact sets without deduplicating learner selections", () => {
    const q = entry(multi);
    for (const [values, expected] of [
      [["a", "b"], true],
      [["b", "a"], true],
      [["a"], false],
      [["a", "b", "c"], false],
      [["a", "a"], false],
      [["a", "a", "b"], false],
      [[], false],
    ] satisfies [string[], boolean][]) {
      const result = answer(q, { kind: "submit", values }, 200);
      assert.equal(result.kind, "probe");
      assert.equal(result.correct, expected);
      const displayed =
        q.face.kind === "probe"
          ? q.face.options.map((option) => option.value)
          : [];
      assert.deepEqual(
        result.values,
        [...values].sort((a, b) => displayed.indexOf(a) - displayed.indexOf(b))
      );
    }
    const duplicate = answer(
      entry(),
      { kind: "submit", values: ["Mercury", "Mercury"] },
      200
    );
    assert.equal(duplicate.kind, "probe");
    assert.equal(duplicate.correct, false);
    assert.deepEqual(duplicate.values, ["Mercury", "Mercury"]);
  });

  it("recall returns only the learner's words and never a boolean verdict", () => {
    const q = entry(
      { correctAnswer: "A secret commitment.", question: "Explain." },
      "recall"
    );
    assert.equal(JSON.stringify(q.face).includes("secret"), false);
    const result = answer(
      q,
      { confidence: 80, kind: "submit", text: " My answer. ", thinking: " " },
      200
    );
    assert.deepEqual(result, {
      answeredAt: 200,
      kind: "recall",
      text: "My answer.",
    });
    assert.deepEqual(reveal(q, result), {
      committedAnswer: "A secret commitment.",
      kind: "recall",
    });
    assert.deepEqual(JSON.parse(compactForModel(result)), {
      kind: "recall",
      text: "My answer.",
    });
    assert.equal("correct" in result, false);
  });

  it("ask keeps choices with Other and text but never grades", () => {
    const q = entry(
      {
        multiSelect: true,
        options: [{ label: "Limits" }, { label: "Chain rule" }],
        question: "Which?",
      },
      "ask_user_question"
    );
    const result = answer(
      q,
      {
        confidence: 90,
        kind: "submit",
        other: "  More  ",
        text: "  Custom  ",
        values: ["unknown", "Chain rule", "Limits"],
      },
      200
    );
    assert.deepEqual(result, {
      answeredAt: 200,
      kind: "ask",
      other: "More",
      text: "Custom",
      values: ["Limits", "Chain rule"],
    });
    assert.deepEqual(reveal(q, result), { kind: "none" });
    assert.deepEqual(JSON.parse(compactForModel(result)), {
      kind: "ask",
      other: "More",
      text: "Custom",
      values: ["Limits", "Chain rule"],
    });
  });

  it("skip never reveals the key and is not an incorrect answer", () => {
    for (const q of [
      entry(),
      entry({ correctAnswer: "Secret.", question: "Explain." }, "recall"),
    ]) {
      const result = answer(q, { kind: "skip" }, 200);
      assert.deepEqual(result, { answeredAt: 200, kind: "skipped" });
      assert.deepEqual(reveal(q, result), { kind: "none" });
      assert.deepEqual(JSON.parse(compactForModel(result)), {
        kind: "skipped",
      });
    }
  });

  it("empty submissions and thinking fields remain lenient", () => {
    const result = answer(
      entry(),
      { kind: "submit", thinking: " ", thinkingWhileReading: " " },
      200
    );
    assert.deepEqual(result, {
      answeredAt: 200,
      correct: false,
      dontKnow: false,
      kind: "probe",
      values: [],
    });
    assert.deepEqual(
      answer(
        entry(
          { correctAnswer: "A full answer.", question: "Explain." },
          "recall"
        ),
        { kind: "submit" },
        200
      ),
      { answeredAt: 200, kind: "recall", text: "" }
    );
  });
});

describe("question tool wrappers", () => {
  it("arms one graded mechanic plus ask with sequential execution", () => {
    assert.deepEqual(
      questionTools("choice").map((tool) => tool.name),
      ["probe", "ask_user_question"]
    );
    assert.deepEqual(
      questionTools("recall").map((tool) => tool.name),
      ["recall", "ask_user_question"]
    );
    for (const tool of [
      ...questionTools("choice"),
      ...questionTools("recall"),
    ]) {
      assert.equal(tool.executionMode, "sequential");
    }
  });

  it("returns a terminating placeholder for valid calls and retryable errors for invalid calls", async () => {
    await Promise.all(
      [...questionTools("choice"), ...questionTools("recall")].map(
        async (tool) => {
          const good =
            tool.name === "recall"
              ? { correctAnswer: "A full answer.", question: "Explain." }
              : planets;
          const validResult = await tool.execute("call", good);
          assert.deepEqual(validResult, placeholder());
          const bad = await tool.execute("call", {});
          assert.equal(bad.isError, true);
          assert.notEqual(bad.terminate, true);
          assert.match(JSON.stringify(bad.content), invalidInputPattern);
        }
      )
    );
  });

  it("copies the complete schema-valid LaTeX example and mechanical descriptions", () => {
    const tool = questionTools("choice").find(
      (candidate) => candidate.name === "probe"
    );
    assert.ok(tool);
    const serialized = tool.description
      .split("\n```json\n")[1]
      ?.split("\n```")[0];
    assert.ok(serialized);
    assert.deepEqual(JSON.parse(serialized), example);
    assert.deepEqual(Object.keys(JSON.parse(serialized)), [
      "question",
      "options",
      "explanation",
      "correctAnswer",
    ]);
    assert.ok(
      tool.description.includes(
        "a LaTeX backslash is \\\\ and a newline is \\n"
      )
    );
    assert.equal(Value.Check(tool.parameters, example), true);
    assert.equal(entry(example).face.text, example.question);
    for (const banned of [
      "asymmetry",
      "distractor",
      "believable",
      "misconception",
      "nodeId",
    ]) {
      assert.equal(tool.description.includes(banned), false);
    }
    assert.ok(
      questionTools("recall").some((candidate) =>
        candidate.description.includes("COMMITTED")
      )
    );
  });
});
