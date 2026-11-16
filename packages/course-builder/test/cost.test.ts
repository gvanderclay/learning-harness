import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateCost } from "../src/cost.ts";
import { fixture, planFor } from "./support.ts";

test("measured Claude ratios include cache writes, retain unknown price, scale calls/time and explain the sample", async (t) => {
  const f = await fixture(t);
  const plan = planFor(f.build);
  for (const unit of f.build.units) {
    unit.size.tokens = 0;
  }
  f.build.units[0]!.size.tokens = 12_487;
  // fixture models are shared within this test module; keep this case isolated.
  f.build.models = structuredClone(f.build.models);
  f.build.models.chapters = {
    input: 0,
    output: 0,
    planBilling: true,
    priceAvailable: false,
    selection: { id: "opus", provider: "claude-code", thinking: "high" },
  };
  f.build.models.checker.selection = {
    id: "deepseek-v4-1-flash-1017",
    provider: "mistral",
    thinking: "max",
  };
  const estimate = estimateCost(f.build, plan);
  const [writer, checker, joining] = estimate.rows;
  assert.equal(writer!.inputTokens, 229_064);
  assert.equal(writer!.outputTokens, 20_381);
  assert.equal(writer!.dollars, 0);
  assert.equal(checker!.inputTokens, 44_956);
  assert.equal(checker!.outputTokens, 75_159);
  assert.equal(checker!.dollars, (44_956 * 2 + 75_159 * 8) / 1_000_000);
  assert.equal(joining!.inputTokens, Math.ceil(12_487 * 0.15) + 4000);
  assert.equal(joining!.outputTokens, Math.ceil(12_487 * 0.1) + 2000);
  assert.equal(estimate.chapterCalls, 18);
  assert.equal(estimate.chapterMs, 290_805);
  assert.equal(estimate.dollars, checker!.dollars + joining!.dollars);
  assert.match(estimate.allowances.join("\n"), /3 trial chapters/u);
  assert.match(estimate.allowances.join("\n"), /1 matching-writer trials/u);
  assert.match(estimate.allowances.join("\n"), /partial total/u);
  assert.match(estimate.allowances.join("\n"), /not a prediction/u);
});

test("an unmeasured model explicitly falls back to pooled ratios and legacy estimate shape still loads", async (t) => {
  const f = await fixture(t);
  const estimate = estimateCost(f.build, planFor(f.build));
  assert.match(
    estimate.allowances.join("\n"),
    /pooled \(selected writer unmeasured\)/u
  );
  assert.match(
    estimate.allowances.join("\n"),
    /selected checker was not measured/u
  );
  assert.ok(estimate.chapterCalls! > 0);
  assert.ok(estimate.chapterMs! > 0);
  const { EstimateSchema } = await import("../src/schema.ts");
  const { Value } = await import("typebox/value");
  const { chapterCalls: _calls, chapterMs: _ms, ...legacy } = estimate;
  assert.equal(Value.Check(EstimateSchema, legacy), true);
});
