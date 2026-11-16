import type { Build, Estimate, PricedModel } from "./schema.ts";

// Raw provider accounting from step-3b's three chapter trials; decision §65.
// Input includes cache read/write, and output includes reported reasoning.
// Fixed calibration avoids reopening approval after each finished chapter.
const GPT = "openai/gpt-6.1-sol:high";
const CLAUDE = "claude-code/opus:high";
const CHECKER = "mistral/deepseek-v4-1-flash-1017:max";
const TRIALS = [
  {
    checkerCalls: 23,
    checkerInput: 48_357,
    checkerOutput: 129_201,
    material: 12_487,
    model: GPT,
    ms: 478_875,
    writerCalls: 3,
    writerInput: 176_279,
    writerOutput: 12_292,
  },
  {
    checkerCalls: 42,
    checkerInput: 55_517,
    checkerOutput: 136_710,
    material: 13_539,
    model: GPT,
    ms: 559_370,
    writerCalls: 3,
    writerInput: 93_240,
    writerOutput: 19_182,
  },
  {
    checkerCalls: 15,
    checkerInput: 44_956,
    checkerOutput: 75_159,
    material: 12_487,
    model: CLAUDE,
    ms: 290_805,
    writerCalls: 3,
    writerInput: 229_064,
    writerOutput: 20_381,
  },
];
const selection = (model: PricedModel) =>
  `${model.selection.provider}/${model.selection.id}:${model.selection.thinking}`;
const sum = (
  trials: typeof TRIALS,
  key: Exclude<keyof (typeof TRIALS)[number], "model">
) => trials.reduce((total, trial) => total + trial[key], 0);

/** Arithmetic calibrated from a few trials, not a prediction or spending limit. */
export function estimateCost(
  build: Build,
  plan: NonNullable<Build["plan"]>
): Estimate {
  const included = new Set(plan.chapters.flatMap((chapter) => chapter.units));
  const tokens = build.units
    .filter((unit) => included.has(unit.id))
    .reduce((total, unit) => total + unit.size.tokens, 0);
  const matched = TRIALS.filter(
    (trial) => trial.model === selection(build.models.chapters)
  );
  const trials = matched.length ? matched : TRIALS;
  const material = sum(trials, "material");
  const scale = (
    key: Exclude<keyof (typeof TRIALS)[number], "model" | "material">
  ) => Math.ceil((tokens * sum(trials, key)) / material);
  const ratio = (
    key: Exclude<keyof (typeof TRIALS)[number], "model" | "material">
  ) => (sum(trials, key) / material).toFixed(6);
  const workloads = [
    {
      inputTokens: scale("writerInput"),
      model: build.models.chapters,
      outputTokens: scale("writerOutput"),
      role: "Chapter writing, including batched repairs",
    },
    {
      inputTokens: scale("checkerInput"),
      model: build.models.checker,
      outputTokens: scale("checkerOutput"),
      role: "Lesson checks, including rechecks and structural repairs",
    },
    {
      inputTokens: Math.ceil(tokens * 0.15) + 4000,
      model: build.models.planning,
      outputTokens: Math.ceil(tokens * 0.1) + 2000,
      role: "Joining pass (unmeasured allowance)",
    },
  ];
  const rows = workloads.map((row) => ({
    ...row,
    dollars:
      row.model.priceAvailable === false
        ? 0
        : (row.inputTokens * row.model.input +
            row.outputTokens * row.model.output) /
          1_000_000,
  }));
  return {
    allowances: [
      ...(build.checkerImageNotice ? [build.checkerImageNotice] : []),
      "Material tokens use ceil(characters / 4), not a tokenizer.",
      `Calibration: 3 trial chapters: two ${GPT}, one ${CLAUDE}; all checked by ${CHECKER}. These few chapters are not a prediction.`,
      `Using ${trials.length} ${matched.length ? "matching-writer" : "pooled (selected writer unmeasured)"} trials; ${material.toLocaleString("en-US")} material tokens. Models, lesson count, image density and source depth can change these ratios.`,
      `Writer input/output per material token: ${ratio("writerInput")} / ${ratio("writerOutput")}, including all batched repairs. Checker input/output: ${ratio("checkerInput")} / ${ratio("checkerOutput")}, including rechecks.`,
      `Writer/checker calls per material token: ${ratio("writerCalls")} / ${ratio("checkerCalls")}; elapsed milliseconds per material token: ${ratio("ms")}. Chapters sequential, four checks in flight; total calls rounded up per role.`,
      ...(selection(build.models.checker) === CHECKER
        ? []
        : [
            "The selected checker was not measured; its workload and time use the trial checker's ratios.",
          ]),
      "Input includes cache-read/write tokens, charged at the input rate with no cache discount; output includes provider-reported reasoning where counted. Image tokens are included at the trials' density, not a per-page guarantee.",
      "Joining allowance remains unmeasured: input 15% of material plus 4,000; output 10% plus 2,000; at least one call. Its time is not included.",
      ...(rows.some((row) => row.model.priceAvailable === false)
        ? [
            "The total leaves out rows with no available list price; it is a partial total.",
          ]
        : []),
      "Base catalogue rates only. Higher input tiers, further outline revisions, approved future web pages, provider retries and unbounded lesson counts can change the total.",
      "This estimates the later stages, not a spending limit. What planning has used so far is at the end of this file.",
    ],
    chapterCalls: scale("writerCalls") + scale("checkerCalls"),
    chapterMs: scale("ms"),
    dollars: rows.reduce((total, row) => total + row.dollars, 0),
    rows,
    tokens,
  };
}
