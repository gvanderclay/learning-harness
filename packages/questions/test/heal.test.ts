import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { healEncodedArguments } from "../src/heal.ts";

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
