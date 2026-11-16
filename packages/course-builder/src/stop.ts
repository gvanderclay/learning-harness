import { basename } from "node:path";
import { CHAPTER_MATERIAL_TOKENS } from "./limits.ts";
import type { Reference } from "./references.ts";
import type { Build, Sentence, Unit } from "./schema.ts";

export interface StopSection {
  body: string;
  id: string;
  title: string;
}
const ANSWER_LINE = /^\nAnswer:(?<answer>[^\n]*)/u;
const number = (value: number) => value.toLocaleString("en-US");
const plain = (value: string) =>
  value
    .replace(/\r/gu, "")
    .replace(/<!--/gu, "&lt;!--")
    .replace(/^Answer:/gmu, "Quoted answer:");
function wrap(value: string): string {
  return plain(value)
    .split("\n")
    .map((line) =>
      line.includes("http://") || line.includes("https://")
        ? line
        : line.replace(/(?<line>.{1,86})(?:\s+|$)/gu, "$<line>\n").trimEnd()
    )
    .join("\n");
}
function pathName(build: Build, source: string, path: string): string {
  const folder = build.sources.find((s) => s.id === source)?.original;
  return plain(
    build.sources.length > 1 && folder ? `${basename(folder)}/${path}` : path
  );
}
function place(ref: Reference): string {
  if ("pages" in ref) {
    return `Pages ${number(ref.pages.start)}–${number(ref.pages.end)}`;
  }
  if ("lines" in ref) {
    return `Lines ${number(ref.lines.start)}–${number(ref.lines.end)}`;
  }
  return `Heading: ${plain(ref.heading)}`;
}
function sentenceText(build: Build, sentence: Sentence): string {
  return [
    wrap(sentence.text),
    ...(sentence.references.length
      ? sentence.references.map((ref) =>
          [
            `  ${ref.source ? pathName(build, ref.source, ref.path) : plain(ref.path)}`,
            `  ${place(ref)}${ref.location ? ` — ${plain(ref.location)}` : ""}`,
            `  ${ref.kind === "level-setting-body" ? "sets or assesses the level" : "book or course by a named author"}`,
          ].join("\n")
        )
      : ["  The builder's own judgement."]),
  ].join("\n");
}
function coveredFolder(
  build: Build,
  unit: Unit,
  ids: readonly string[]
): string | undefined {
  const pieces = unit.path.split("/");
  for (let i = 1; i < pieces.length; i += 1) {
    const prefix = `${pieces.slice(0, i).join("/")}/`;
    const under = build.units.filter(
      (u) => u.source === unit.source && u.path.startsWith(prefix)
    );
    if (under.length && under.every((u) => ids.includes(u.id))) {
      return prefix;
    }
  }
}
function fileLines(build: Build, groups: Iterable<Unit[]>): string[] {
  const lines: string[] = [];
  const omitted = new Map(
    build.plan?.leftOut.map((item) => [item.unit, item.reason])
  );
  for (const group of groups) {
    const [first] = group;
    if (!first) {
      continue;
    }
    lines.push(pathName(build, first.source, first.path));
    for (const unit of group) {
      const location =
        unit.kind === "pdf"
          ? `Pages ${number(unit.start)}–${number(unit.end)}: ${plain(unit.title)}`
          : `Lines ${number(unit.start)}–${number(unit.end)}`;
      lines.push(`  ${location}`);
      const reason = omitted.get(unit.id);
      if (reason) {
        lines.push(`    Left out: ${wrap(reason)}`);
      }
    }
  }
  return lines;
}
function unitList(
  build: Build,
  ids: readonly string[],
  collapse = false
): string {
  const units = ids.map((id) => {
    const unit = build.units.find((u) => u.id === id);
    if (!unit) {
      throw new Error("Stop file contains an unknown unit.");
    }
    return unit;
  });
  const lines: string[] = [];
  const folders = new Set<string>();
  const files = new Map<string, Unit[]>();
  for (const unit of units) {
    const folder = collapse ? coveredFolder(build, unit, ids) : undefined;
    if (folder) {
      const key = JSON.stringify([unit.source, folder]);
      if (!folders.has(key)) {
        const count = new Set(
          units
            .filter(
              (u) => u.source === unit.source && u.path.startsWith(folder)
            )
            .map((u) => u.path)
        ).size;
        lines.push(
          `${pathName(build, unit.source, folder)} — ${number(count)} ${count === 1 ? "file" : "files"}`
        );
        folders.add(key);
      }
    } else {
      const key = JSON.stringify([unit.source, unit.path]);
      const group = files.get(key) ?? [];
      group.push(unit);
      files.set(key, group);
    }
  }
  lines.push(...fileLines(build, files.values()));
  return lines.join("\n");
}
function size(build: Build, ids: readonly string[]): string {
  const units = build.units.filter((u) => ids.includes(u.id));
  return `${number(units.reduce((sum, u) => sum + u.size.words, 0))} words; ${number(units.reduce((sum, u) => sum + u.size.tokens, 0))} estimated tokens`;
}
export function stopSections(build: Build): StopSection[] {
  const { plan, estimate } = build;
  if (!(plan && estimate)) {
    throw new Error("A stop file needs a plan and cost estimate.");
  }
  const sections: StopSection[] = [];
  const sentence = (s: Sentence) => sentenceText(build, s);
  sections.push({
    body: [
      `Published description used: ${plain(plan.level.descriptionSource)}`,
      `Target: ${plain(plan.level.target || "No named target level")}`,
      ...plan.level.sentences.map(sentence),
      ...plan.level.milestones.flatMap((m, i) => [
        `Milestone ${i + 1}: ${plain(m.name)}`,
        ...m.sentences.map(sentence),
      ]),
      "Where other published descriptions differ:",
      ...(plan.level.differences.length
        ? plan.level.differences.map(sentence)
        : ["None listed."]),
      "What the builder looked for:",
      ...plan.level.searched.map(wrap),
      "What is missing:",
      ...(plan.level.missing.length
        ? plan.level.missing.map(wrap)
        : ["Nothing listed."]),
      "For a gap: point to material, accept the builder's own judgement, or ask for no level.",
    ].join("\n\n"),
    id: "level",
    title: "Level description and milestones",
  });
  for (const [i, s] of [
    ...plan.level.sentences,
    ...plan.level.milestones.flatMap((m) => m.sentences),
    ...plan.level.differences,
  ].entries()) {
    if (!s.references.length) {
      sections.push({
        body: sentence(s),
        id: `judgement-${i}`,
        title: "Own judgement — separate approval",
      });
    }
  }
  const milestone = plan.level.milestones.findIndex(
    (m) => m.id === plan.reaches.milestone
  );
  const reached = plan.level.milestones[milestone];
  if (!reached) {
    throw new Error("Material reach names no milestone.");
  }
  sections.push(
    {
      body: `${pathName(build, plan.backbone.source, plan.backbone.path)}\n\n${wrap(plan.backbone.reason)}`,
      id: "backbone",
      title: "Backbone",
    },
    {
      body: plan.scope
        .map((part) =>
          [
            `${part.inScope ? "IN" : "LEFT OUT"}: ${plain(part.part)}`,
            `Size: ${size(build, part.units)}.`,
            wrap(part.reason),
            unitList(build, part.units, !part.inScope),
          ].join("\n")
        )
        .join("\n\n"),
      id: "scope",
      title: "In and left out",
    },
    {
      body: plan.gaps.length
        ? plan.gaps
            .map(
              (gap) =>
                `${wrap(gap.topic)}\nLooked for: ${wrap(gap.searched.join("; "))}\nFound: ${wrap(gap.found)}`
            )
            .join("\n\n")
        : "None proposed.",
      id: "gaps",
      title: "Topics with nothing written and what was found",
    },
    {
      body: plan.pagesToFetch.length
        ? plan.pagesToFetch
            .map((p) => `${plain(p.url)}\n${wrap(p.reason)}`)
            .join("\n\n")
        : "None proposed.",
      id: "pages",
      title: "Pages to fetch after approval",
    },
    {
      body: `Milestone ${milestone + 1}: ${plain(reached.name)}\n\n${wrap(plan.reaches.explanation)}`,
      id: "reaches",
      title: "How far the material reaches",
    },
    {
      body: [
        `Estimated later-stage total: $${estimate.dollars.toFixed(4)}.`,
        "This is an estimate by arithmetic, not a model's cost prediction.",
        `Material assigned to chapters: ${number(estimate.tokens)} estimated tokens.`,
        ...estimate.rows.map((row) =>
          [
            `${row.role}: $${row.dollars.toFixed(4)}`,
            `${row.model.selection.provider}/${row.model.selection.id}:${row.model.selection.thinking}; ${row.model.planBilling ? "billed to your plan, shown at list price" : "billed per use, shown at catalogue price"}.`,
            `${number(row.inputTokens)} input tokens × $${number(row.model.input)}/million + ${number(row.outputTokens)} output tokens × $${number(row.model.output)}/million.`,
          ].join("\n")
        ),
        "What the arithmetic allows for:",
        ...estimate.allowances.map(wrap),
        `Outline calls so far: ${number(build.calls.length)}; catalogue/provider-reported total $${build.calls.reduce((sum, c) => sum + c.usage.cost.total, 0).toFixed(4)} (plan-billed models are not an additional charge).`,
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
    const occurrences = text.split(`<!-- answer:${section.id} -->`);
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
function skippedFiles(build: Build): string[] {
  const reasons = new Map<string, string[]>();
  for (const source of build.sources) {
    for (const skip of source.skipped) {
      const paths = reasons.get(skip.reason) ?? [];
      paths.push(pathName(build, source.id, skip.path));
      reasons.set(skip.reason, paths);
    }
  }
  return reasons.size
    ? [...reasons].flatMap(([reason, paths]) => [
        wrap(reason),
        ...paths.map((p) => `  ${p}`),
        "",
      ])
    : ["None."];
}
export function renderStop(
  build: Build,
  previous?: {
    sections: StopSection[];
    answers: Map<string, string>;
    retainCorrections?: boolean;
  }
): string {
  return [
    "# Course plan — stop before building lessons",
    `<!-- round:${build.round} -->`,
    "",
    wrap(build.goal),
    "",
    "This file contains proposals for your course. Read each section and edit only that",
    "section’s Answer: line: write ok to approve, or write a correction in your own words.",
    "Then run the same command again. Empty answers stop without a model call.",
    "Corrections produce another plan for you to read and answer. When all proposals",
    "are approved, the plan is saved. Lesson writing is not built in this step.",
    "",
    ...stopSections(build).flatMap((section) => {
      const old = previous?.sections.find((s) => s.id === section.id);
      const changed = Boolean(previous && old?.body !== section.body);
      const prior = previous?.answers.get(section.id) ?? "";
      const corrected = Boolean(
        !previous?.retainCorrections && prior && prior.toLowerCase() !== "ok"
      );
      const explanation = build.plan?.revisionChanges.find(
        (c) => c.section === section.id
      )?.summary;
      return [
        `## ${section.title}${changed ? " [changed]" : ""}`,
        "",
        section.body,
        "",
        ...(corrected
          ? [
              `Your correction: ${wrap(prior)}`,
              `What changed: ${wrap(explanation ?? "The proposal was recalculated.")}`,
              "",
            ]
          : []),
        `<!-- answer:${section.id} -->`,
        `Answer: ${changed || corrected ? "" : prior}`,
        "",
      ];
    }),
    "## Chapters (information only)",
    "",
    "A chapter is a piece of work for the lesson-writing stage, not a lesson.",
    "",
    ...(build.plan?.chapters ?? []).map(
      (chapter, i) =>
        `${i + 1}. ${plain(chapter.title)} — ${size(build, chapter.units)}; limit ${number(CHAPTER_MATERIAL_TOKENS)} estimated tokens.\n${unitList(build, chapter.units)}\n`
    ),
    "## Files not copied (information only)",
    "",
    ...skippedFiles(build),
    "",
    "## Search and reading record (information only)",
    "",
    "Search queries:",
    ...[...new Set(build.searches)].map(wrap),
    "",
    "Web addresses opened:",
    ...[...new Set(build.opened)].map(plain),
    "",
    "File ranges read (including text included in the first request):",
    ...[
      ...new Set(
        build.reads.map(
          (r) =>
            `${pathName(build, r.source, r.path)} — ${r.kind === "pdf" ? "pages" : "lines"} ${number(r.start)}–${number(r.end)}`
        )
      ),
    ],
    "",
    "This build uses the saved source copy, not later changes to the originals.",
    "",
  ].join("\n");
}
