import type { Build, Sentence } from "./schema.ts";

export interface StopSection {
  body: string;
  id: string;
  title: string;
}
const ANSWER_LINE = /^\nAnswer:(?<answer>[^\n]*)/u;
const plain = (value: string) =>
  value
    .replace(/\r/gu, "")
    .replace(/<!--/gu, "&lt;!--")
    .replace(/^Answer:/gmu, "Quoted answer:");
function wrap(value: string): string {
  return plain(value)
    .split("\n")
    .map((line) => {
      if (line.includes("http://") || line.includes("https://")) {
        return line;
      }
      return line.replace(/(?<line>.{1,86})(?:\s+|$)/gu, "$<line>\n").trimEnd();
    })
    .join("\n");
}
function sentenceText(sentence: Sentence): string {
  return [
    wrap(sentence.text),
    ...(sentence.references.length
      ? sentence.references.map(
          (ref) =>
            `  Reference kind: ${ref.kind}\n  ${plain(ref.source ? `${ref.source}/${ref.path}` : ref.path)}\n  ${wrap(ref.location)}`
        )
      : ["  The builder's own judgement."]),
  ].join("\n");
}
function unitName(build: Build, id: string): string {
  const unit = build.units.find((entry) => entry.id === id);
  if (!unit) {
    return plain(id);
  }
  return `${plain(unit.path)}${unit.kind === "pdf" ? ` (pages ${unit.start}-${unit.end}: ${plain(unit.title)})` : ""}`;
}
export function stopSections(build: Build): StopSection[] {
  const { plan, estimate } = build;
  if (!(plan && estimate)) {
    throw new Error("A stop file needs a plan and cost estimate.");
  }
  const sections: StopSection[] = [];
  const level = [
    `Published description used: ${plain(plan.level.descriptionSource)}`,
    `Target: ${plain(plan.level.target || "No named target level")}`,
    ...plan.level.sentences.map(sentenceText),
    ...plan.level.milestones.flatMap((milestone) => [
      `Milestone ${plain(milestone.id)}: ${plain(milestone.name)}`,
      ...milestone.sentences.map(sentenceText),
    ]),
    "Where other published descriptions differ:",
    ...plan.level.differences.map(sentenceText),
    "What was searched:",
    ...build.searches.map(wrap),
    ...plan.level.searched.map(wrap),
    "What is missing:",
    ...plan.level.missing.map(wrap),
    "For a gap: point to material, accept the builder's own judgement, or ask for no level.",
  ].join("\n\n");
  sections.push({
    body: level,
    id: "level",
    title: "Level description and milestones",
  });
  // Separate consent for each unsupported sentence, even when its surrounding
  // level proposal is approved. A changed sentence body always clears its answer.
  for (const [i, sentence] of [
    ...plan.level.sentences,
    ...plan.level.milestones.flatMap((milestone) => milestone.sentences),
    ...plan.level.differences,
  ].entries()) {
    if (!sentence.references.length) {
      sections.push({
        body: sentenceText(sentence),
        id: `judgement-${i}`,
        title: "Own judgement — separate approval",
      });
    }
  }
  sections.push(
    {
      body: `${plain(build.sources.find((source) => source.id === plan.backbone.source)?.original ?? plan.backbone.source)}\n${plain(plan.backbone.path)}\n\n${wrap(plan.backbone.reason)}`,
      id: "backbone",
      title: "Backbone",
    },
    {
      body: [
        ...plan.scope.map(
          (part) =>
            `${part.inScope ? "IN" : "LEFT OUT"}: ${plain(part.part)}\n${wrap(part.reason)}\n${part.units.map((id) => unitName(build, id)).join("\n")}`
        ),
        ...plan.leftOut.map(
          (item) =>
            `Left out unit ${unitName(build, item.unit)}:\n${wrap(item.reason)}`
        ),
      ].join("\n\n"),
      id: "scope",
      title: "In and left out",
    },
    {
      body: plan.gaps.length
        ? plan.gaps
            .map(
              (gap) =>
                `${wrap(gap.topic)}\nSearched: ${wrap(gap.searched.join("; "))}\nFound: ${wrap(gap.found)}`
            )
            .join("\n\n")
        : "None proposed.",
      id: "gaps",
      title: "Topics with nothing written and what was found",
    },
    {
      body: plan.pagesToFetch.length
        ? plan.pagesToFetch
            .map((page) => `${plain(page.url)}\n${wrap(page.reason)}`)
            .join("\n\n")
        : "None proposed.",
      id: "pages",
      title: "Pages to fetch after approval",
    },
    {
      body: `${plain(plan.reaches.milestone)}\n\n${wrap(plan.reaches.explanation)}`,
      id: "reaches",
      title: "How far the material reaches",
    },
    {
      body: [
        "This is an estimate by arithmetic, not a model's cost prediction.",
        `In-scope material for chapters: ${estimate.tokens.toLocaleString("en-US")} estimated tokens.`,
        ...estimate.allowances.map(wrap),
        ...estimate.rows.map((row) =>
          [
            `${row.role}: ${row.model.selection.provider}/${row.model.selection.id}:${row.model.selection.thinking}`,
            row.model.planBilling
              ? "billed to your plan, shown at list price"
              : "billed per use, shown at catalogue price",
            `Prices per million tokens: input $${row.model.input}, output $${row.model.output}.`,
            `${row.inputTokens} input + ${row.outputTokens} output tokens = $${row.dollars.toFixed(4)}.`,
          ].join("\n")
        ),
        `Estimated later-stage total: $${estimate.dollars.toFixed(4)}.`,
        `Outline calls so far: ${build.calls.length}; catalogue/provider-reported total $${build.calls.reduce((sum, call) => sum + call.usage.cost.total, 0).toFixed(4)} (plan-billed models are not an additional charge).`,
      ].join("\n\n"),
      id: "cost",
      title: "Cost estimate",
    }
  );
  return sections;
}
export function stopAnswers(
  text: string,
  sections: readonly StopSection[]
): Map<string, string> {
  const answers = new Map<string, string>();
  for (const section of sections) {
    const marker = `<!-- answer:${section.id} -->`;
    const occurrences = text.split(marker);
    if (occurrences.length !== 2) {
      throw new Error(
        `Stop file lost or duplicated answer marker for ${section.title}. Restore the marker, then answer that section.`
      );
    }
    const match = ANSWER_LINE.exec(occurrences[1] ?? "");
    if (!match) {
      throw new Error(`Missing Answer: line for ${section.title}.`);
    }
    answers.set(section.id, match.groups?.answer?.trim() ?? "");
  }
  return answers;
}
export function renderStop(
  build: Build,
  previous?: { sections: StopSection[]; answers: Map<string, string> }
): string {
  const sections = stopSections(build);
  return [
    "# Course plan — stop before building lessons",
    `<!-- round:${build.round} -->`,
    "",
    wrap(build.goal),
    "",
    "Answer every section with ok or a correction, then run the same command again.",
    "Empty answers stop without a model call. Chapters are not built in this step.",
    "",
    ...sections.flatMap((section) => {
      const old = previous?.sections.find((entry) => entry.id === section.id);
      const changed = Boolean(previous && old?.body !== section.body);
      const answer = changed ? "" : (previous?.answers.get(section.id) ?? "");
      return [
        `## ${section.title}${changed ? " [changed]" : ""}`,
        "",
        section.body,
        "",
        `<!-- answer:${section.id} -->`,
        `Answer: ${answer}`,
        "",
      ];
    }),
    "## Chapters (information only)",
    "",
    ...(build.plan?.chapters ?? []).map((chapter, index) => {
      const tokens = build.units
        .filter((unit) => chapter.units.includes(unit.id))
        .reduce((sum, unit) => sum + unit.size.tokens, 0);
      return `${index + 1}. ${plain(chapter.title)} — ${tokens} material tokens\n${chapter.units.map((id) => `   ${unitName(build, id)}`).join("\n")}`;
    }),
    "",
  ].join("\n");
}
