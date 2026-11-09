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
  'Write to the learner in second person ("you"): a short markdown bullet list scaled to the assessment, roughly one or two bullets per strand. Cover what you have solid, where it got shaky, and what we\'ll work on first. Each bullet is one short plain sentence; grouping by strand with short bold labels is fine. No teaching instructions, confidence numbers, or floor/ceiling jargon.';
const instruction = `Always fill \`assessment.forLearner\`. ${learnerDescription}`;

test("both probe doctrines require the separate learner list without reformatting tutor notes", async () => {
  const directory = join(import.meta.dirname, "../prompts");
  for (const prompt of await Promise.all([
    loadProbePrompt(directory),
    loadLearningProbePrompt(directory),
  ])) {
    assert.ok(prompt.includes(instruction));
  }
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

test("probe_done adds only an optional learner string to the upstream assessment schema", async () => {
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
    learnerDescription
  );
  assert.ok(Value.Check(schema, input), "old authoring remains valid");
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
