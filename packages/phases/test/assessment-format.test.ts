import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import {
  loadLearningProbePrompt,
  loadProbePrompt,
  probeDoneSchema,
  probeDoneTool,
} from "../src/index.ts";

const learnerDescription =
  "Write to the learner in second person (\"you\"): a short markdown bullet list scaled to the assessment, roughly one or two bullets per strand. Cover what you have solid, where it got shaky, and what we'll work on first, which must match where your summary says teaching should enter (without a summary, the strand teaching starts from), not the end goal. Each bullet is one short plain sentence; grouping by strand with short bold labels is fine. No teaching instructions, confidence numbers, floor/ceiling jargon, or words about the probe itself (sampled, probe, questions asked); use the learner's own terms, not names you coined.";
const instruction = `Always fill \`assessment.forLearner\`. ${learnerDescription}`;
const legacyDescription = learnerDescription.replace(
  "what we'll work on first",
  "what to work on first"
);
const legacyInstruction = `Always fill \`assessment.forLearner\`. ${legacyDescription}`;

test("both probe doctrines require the separate learner list without reformatting tutor notes", async () => {
  const directory = join(import.meta.dirname, "../prompts");
  const [legacy, learning] = await Promise.all([
    loadProbePrompt(directory),
    loadLearningProbePrompt(directory),
  ]);
  assert.ok(legacy.includes(legacyInstruction));
  assert.ok(!legacy.includes("what we'll work on first"));
  assert.ok(learning.includes(instruction));
  // LearnHarness 713377f src/agent/prompts/prober/10-probe-doctrine.md:33–35,
  // read in full: exactly one paragraph is added to its conclusion, all other bytes retained.
  const source = await readFile(
    new URL("fixtures/learnharness-goal-prober.txt", import.meta.url),
    "utf8"
  );
  const active = await readFile(
    new URL("../prompts/learning-prober/10-probe-doctrine.md", import.meta.url),
    "utf8"
  );
  const conclusion = (text: string) =>
    text.slice(text.indexOf("## 5."), text.indexOf("## Grounding")).trim();
  assert.equal(conclusion(active), `${conclusion(source)}\n\n${instruction}`);
});

test("probe_done requires the learner string after the unchanged tutor fields", async () => {
  const schema = probeDoneSchema();
  const input = {
    assessment: {
      strands: [{ assessment: "Floor: s. Ceiling: t.", strand: "s" }],
    },
  };
  const fields = schema.properties.assessment.properties;
  assert.equal(fields.forLearner.type, "string");
  assert.equal(
    Value.Parse(Type.Object({ description: Type.String() }), fields.forLearner)
      .description,
    legacyDescription
  );
  assert.deepEqual(Object.keys(fields), ["strands", "summary", "forLearner"]);
  assert.equal(
    Value.Check(schema, input),
    false,
    "new authoring must supply the learner list"
  );
  assert.ok(
    Value.Check(schema, {
      assessment: { ...input.assessment, forLearner: "- You know s." },
    })
  );
  assert.equal(
    Value.Check(schema, {
      assessment: { ...input.assessment, forLearner: 42 },
    }),
    false
  );
  const tool = probeDoneTool(() => ({
    conclusion: null,
    pendingQuestions: 0,
    source: { assistantId: "a", ordinal: 0 },
  }));
  const authored = {
    assessment: { ...input.assessment, forLearner: "- You know s." },
  };
  const result = await tool.execute("done", authored);
  assert.ok(result.details.ok);
  assert.deepEqual(result.details.event.assessment, authored.assessment);
});

for (const continuation of ["assessment-only", "teacher"] as const) {
  test(`probe_done without forLearner returns a correctable tool error: ${continuation}`, async () => {
    let gateReads = 0;
    const tool = probeDoneTool(() => {
      gateReads += 1;
      return {
        conclusion: null,
        pendingQuestions: 0,
        source: { assistantId: "a", ordinal: 0 },
      };
    }, continuation);
    const missing = {
      assessment: {
        strands: [{ assessment: "Floor: s. Ceiling: t.", strand: "s" }],
      },
    };
    const refused = await tool.execute("missing", missing);
    assert.equal(refused.isError, true);
    assert.equal(refused.details.ok, false);
    assert.equal(gateReads, 0, "invalid authoring cannot conclude");
    const [error] = refused.content;
    assert.ok(error?.type === "text");
    assert.ok(
      error.text.includes("forLearner"),
      "the model can identify the missing field"
    );
    const repaired = await tool.execute("repaired", {
      assessment: { ...missing.assessment, forLearner: "- You know s." },
    });
    assert.ok(repaired.details.ok);
    assert.equal(gateReads, 1);
    if (continuation === "assessment-only") {
      assert.ok(
        tool.description.includes(
          "The learner's starting point is saved and shown read-only"
        )
      );
      assert.ok(
        !tool.description.includes(
          "It is saved and shown read-only to the learner"
        )
      );
    }
  });
}
