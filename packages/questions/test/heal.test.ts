import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { healEncodedArguments, repairQuestionNewlines } from "../src/heal.ts";

describe("schema-directed argument healing", () => {
  const schema = Type.Object({
    count: Type.Integer(),
    enabled: Type.Boolean(),
    mode: Type.Union([Type.Literal("recall"), Type.Literal("check")]),
    optionalMode: Type.Union([Type.Literal("recall"), Type.Null()]),
    ratio: Type.Number(),
    text: Type.String(),
    values: Type.Array(Type.String()),
  });

  it("heals encoded enum, null, boolean, number, integer, and array fields", () => {
    const raw = {
      count: "2",
      enabled: "true",
      mode: '"recall"',
      optionalMode: "null",
      ratio: "0.5",
      text: '"quoted prose."',
      values: '["a", "b"]',
    };
    const healed = healEncodedArguments(raw, schema);
    assert.deepEqual(healed, {
      count: 2,
      enabled: true,
      mode: "recall",
      optionalMode: null,
      ratio: 0.5,
      text: '"quoted prose."',
      values: ["a", "b"],
    });
    assert.ok(Value.Check(schema, healed));
    assert.equal(raw.mode, '"recall"');
    assert.equal(healEncodedArguments(healed, schema), healed);
  });

  it("leaves valid literals and unhealable values for schema validation", () => {
    const raw = {
      count: "two",
      enabled: "yes",
      mode: "recall",
      optionalMode: "bogus",
      ratio: "NaN",
      text: "Free text.",
      values: "{}",
    };
    assert.equal(healEncodedArguments(raw, schema), raw);
    assert.equal(Value.Check(schema, raw), false);
    for (const value of [null, [], 2, "raw"]) {
      assert.equal(healEncodedArguments(value, schema), value);
    }
    assert.equal(healEncodedArguments(raw, {}), raw);
  });
});

describe("question prose newline repair", () => {
  it("repairs DeepSeek prose but preserves math, code, other escapes and real newlines", () => {
    const cases = [
      [
        "After running `git rebase main`.\\n\\nWhich statement is true?",
        "After running `git rebase main`.\n\nWhich statement is true?",
      ],
      ["Setup.\\nWhich statement?", "Setup.\nWhich statement?"],
      ["Setup.\\n\\nthe next paragraph.", "Setup.\n\nthe next paragraph."],
      [
        "$a \\neq b$; $$\\nabla f \\neq 0$$; \\(\\nu \\ne 0\\); \\[\\not x\\]\\n\\nWhich?",
        "$a \\neq b$; $$\\nabla f \\neq 0$$; \\(\\nu \\ne 0\\); \\[\\not x\\]\n\nWhich?",
      ],
      ["\\neq \\nabla \\nu \\ne \\not", "\\neq \\nabla \\nu \\ne \\not"],
      [
        "$a\\nB$ $$a\\nB$$ \\(a\\nB\\) \\[a\\nB\\]",
        "$a\\nB$ $$a\\nB$$ \\(a\\nB\\) \\[a\\nB\\]",
      ],
      [
        '`printf "a\\nb; a\\nB"` and `` `a\\nB` ``\\n\\nWhich?',
        '`printf "a\\nb; a\\nB"` and `` `a\\nB` ``\n\nWhich?',
      ],
      [
        '```sh\nprintf "a\\nb; a\\nB"\n```\n\\nWhich?',
        '```sh\nprintf "a\\nb; a\\nB"\n```\n\nWhich?',
      ],
      [
        '~~~sh\nprintf "a\\nb; a\\nB"\n~~~\n\\nWhich?',
        '~~~sh\nprintf "a\\nb; a\\nB"\n~~~\n\nWhich?',
      ],
      ["Already\nreal\\ttext\\rdata", "Already\nreal\\ttext\\rdata"],
    ];
    for (const [raw, expected] of cases) {
      assert.ok(raw !== undefined && expected !== undefined);
      const repaired = repairQuestionNewlines(raw);
      assert.equal(repaired, expected, JSON.stringify(raw));
      assert.equal(repairQuestionNewlines(repaired), repaired);
    }
  });
});
