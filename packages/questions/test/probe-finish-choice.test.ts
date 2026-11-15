import assert from "node:assert/strict";
import { test } from "node:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { completionInputSchema } from "../src/index.ts";

/** TypeBox's static types hide schema options, so read a description as data. */
function described(schema: unknown): string {
  return Value.Parse(Type.Object({ description: Type.String() }), schema)
    .description;
}
const strand = completionInputSchema.properties.strands.items.properties;
const fields = {
  ceiling: described(strand.ceiling),
  floor: described(strand.floor),
  omittedCriteria: described(completionInputSchema.properties.omittedCriteria),
  partialChoice: described(completionInputSchema.properties.partialChoice),
  strands: described(completionInputSchema.properties.strands),
};

test("each completion field says what goes in it", () => {
  assert.equal(
    fields.strands,
    "One row per assessment strand, each mapped to its current criterion."
  );
  assert.equal(
    fields.floor,
    "qN handles of questions answered correctly, not don't-know; [] is allowed for an unmeasured side when kind is partial."
  );
  assert.equal(
    fields.ceiling,
    "qN handles of questions answered wrong or don't-know; [] is allowed for an unmeasured side when kind is partial."
  );
  assert.equal(
    fields.omittedCriteria,
    "Only current criteria that appear in no strand row, each with a reason."
  );
  assert.equal(
    fields.partialChoice,
    "Omit it; the server resolves the latest saved fixed finish choice."
  );
});
