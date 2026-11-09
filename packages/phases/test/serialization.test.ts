import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { conclude, probeDoneSchema, probeDoneTool } from "../src/index.ts";
import { doneInput } from "./support.ts";

const fixture = Value.Parse(
  Type.Object({
    concluded: Type.String(),
    pending: Type.String(),
    schema: Type.String(),
  }),
  JSON.parse(
    await readFile(
      new URL("./fixtures/learnharness-probe-tool.txt", import.meta.url),
      "utf8"
    )
  )
);

test("probe_done schema retains every upstream byte except the required learner field", () => {
  const schema = structuredClone(probeDoneSchema());
  const { forLearner: _learner, ...fields } =
    schema.properties.assessment.properties;
  assert.equal(
    JSON.stringify({
      ...schema,
      properties: {
        assessment: {
          ...schema.properties.assessment,
          properties: fields,
          required: schema.properties.assessment.required.filter(
            (field) => field !== "forLearner"
          ),
        },
      },
    }),
    fixture.schema
  );
});

test("both probe_done refusals send the upstream serialized content", async () => {
  const source = { assistantId: "assistant", ordinal: 0 };
  const gate = { conclusion: null, pendingQuestions: 0, source };
  const success = conclude(doneInput, gate);
  assert.ok(success.ok);
  await Promise.all(
    (
      [
        [{ ...gate, pendingQuestions: 1 }, fixture.pending],
        [{ ...gate, conclusion: success.event }, fixture.concluded],
      ] as const
    ).map(async ([read, expected]) => {
      const result = await probeDoneTool(() => read).execute("done", doneInput);
      assert.deepEqual(result.content, [{ text: expected, type: "text" }]);
      assert.equal(result.isError, undefined);
      assert.equal(result.details.ok, false);
    })
  );
});
