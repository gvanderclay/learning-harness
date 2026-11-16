import type { Build, Estimate } from "./schema.ts";

/** Explicit workload assumptions, not a prediction of model behaviour. */
export function estimateCost(
  build: Build,
  plan: NonNullable<Build["plan"]>
): Estimate {
  const included = new Set(plan.chapters.flatMap((chapter) => chapter.units));
  const tokens = build.units
    .filter((unit) => included.has(unit.id))
    .reduce((sum, unit) => sum + unit.size.tokens, 0);
  const chapters = plan.chapters.length;
  const workloads = [
    {
      inputTokens: tokens + chapters * 4000,
      model: build.models.chapters,
      outputTokens: Math.ceil(tokens * 0.15) + chapters * 2000,
      role: "Chapter writing",
    },
    {
      inputTokens: tokens * 3,
      model: build.models.checker,
      outputTokens: Math.ceil(tokens * 0.15),
      role: "Checks and two possible repairs",
    },
    {
      inputTokens: tokens * 2,
      model: build.models.chapters,
      outputTokens: Math.ceil(tokens * 0.3),
      role: "Chapter repair allowance (two tries)",
    },
    {
      inputTokens: Math.ceil(tokens * 0.15) + 4000,
      model: build.models.planning,
      outputTokens: Math.ceil(tokens * 0.1) + 2000,
      role: "Joining pass",
    },
  ];
  const rows = workloads.map((row) => ({
    ...row,
    dollars:
      (row.inputTokens * row.model.input +
        row.outputTokens * row.model.output) /
      1_000_000,
  }));
  return {
    allowances: [
      "Material tokens use ceil(characters / 4), not a tokenizer.",
      "Chapter input: material once plus 4,000 tokens per chapter; output: 15% of material plus 2,000 tokens per chapter.",
      "Checks: material three times; output: 15% of material. Chapter repairs: material twice; output: 30%.",
      "Joining: input 15% of material plus 4,000; output 10% plus 2,000.",
      ...(rows.some((row) => row.model.priceAvailable === false)
        ? [
            "The total leaves out rows with no available list price; it is a partial total.",
          ]
        : []),
      "No cache discount. Further outline revisions, web pages approved for later fetching, provider retries and unbounded lesson counts can change the total.",
      "This estimates the later stages, not a spending limit. What planning has used so far is at the end of this file.",
    ],
    dollars: rows.reduce((sum, row) => sum + row.dollars, 0),
    rows,
    tokens,
  };
}
