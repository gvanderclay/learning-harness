import { referenceSpan } from "./chapter-material.ts";
import type { Chapter } from "./chapter-schema.ts";
import { callPrice, NO_LIST_PRICE } from "./model-call.ts";
import type { Reference } from "./references.ts";
import type { Build } from "./schema.ts";

export const originKey =
  "Titles, goals, milestone assignments, labs, continuation hints and what-good-looks-like applications are the builder's own unless marked from the source. Checks are a model's judgement, not proof of learning.";
const number = (n: number) => n.toLocaleString("en-US");
const plain = (s: string) => s.replace(/\r/gu, "").replace(/<!--/gu, "&lt;!--");
const attributed = (value: { origin: "source" | "builder"; text: string }) =>
  plain(value.text) + (value.origin === "source" ? " (from the source)" : "");
/** The one way a reference is printed on the chapter, course and review pages. */
export function referenceLabel(ref: Reference): string {
  const span = referenceSpan(ref);
  if (!span) {
    return `${plain(ref.path)} — heading: ${"heading" in ref ? plain(ref.heading) : ""}`;
  }
  const base = "pages" in ref ? "page" : "line";
  const label = span.start === span.end ? base : `${base}s`;
  return `${plain(ref.path)} — ${label} ${number(span.start)}${span.start === span.end ? "" : `–${number(span.end)}`}`;
}
export function lessonPage(
  checked: Chapter["lessons"][number],
  i: number,
  chapter: Chapter,
  build: Build,
  links?: { buildsOn: string; continues: string }
): string[] {
  const { lesson } = checked;
  const milestone = build.approvedPlan?.level.milestones.find(
    (m) => m.id === lesson.milestone.id
  );
  const { lab } = lesson;
  const localContinuation =
    lab.type === "lab" && lab.continues !== null
      ? `lesson ${number(lab.continues)} — ${plain(chapter.lessons[lab.continues - 1]?.lesson.title.text ?? "")} (optional)`
      : "no earlier lab";
  return [
    `## Lesson ${number(i + 1)}: ${plain(lesson.title.text)}`,
    "",
    `Goal: ${attributed(lesson.goal)}`,
    "",
    `Lowest milestone: ${plain(milestone?.name ?? "Unknown milestone")}${lesson.milestone.origin === "source" ? " (from the source)" : ""}.`,
    "",
    ...(links
      ? [
          `Builds on: ${links.buildsOn} (the builder's own hints; optional).`,
          "",
        ]
      : []),
    `### Outcomes (${number(lesson.outcomes.length)})`,
    "",
    ...lesson.outcomes.map((o, n) => `${number(n + 1)}. ${attributed(o)}`),
    "",
    "### Material",
    "",
    ...lesson.references.map((ref) => `- ${referenceLabel(ref)}`),
    "",
    ...(lesson.goodPerformance
      ? [
          "### What good looks like",
          "",
          plain(lesson.goodPerformance.text),
          "",
          `Applies this approved milestone sentence: “${plain(milestone?.sentences[lesson.goodPerformance.sentence - 1]?.text ?? "")}”`,
          "",
        ]
      : [
          "What good looks like: this milestone has no performance description; the lesson aims at what its material teaches.",
          "",
        ]),
    ...(lab.type === "lab"
      ? [
          `### Lab${lab.origin === "source" ? " (from the source)" : ""}`,
          "",
          `Build or do: ${plain(lab.build)}`,
          "",
          `Measure or observe: ${plain(lab.measure)}`,
          "",
          `Shows: ${lab.outcomes.map(number).join(", ")}`,
          "",
          `Where it comes from: ${plain(lab.from)}`,
          "",
          `Continues: ${links?.continues ?? localContinuation}.`,
          "",
        ]
      : ["### No lab", "", plain(lab.reason), ""]),
    ...(checked.failedCheck
      ? [
          "### Failed check",
          "",
          plain(checked.failedCheck),
          "",
          "Kept after two revisions. This lesson needs review before use.",
          "",
        ]
      : [
          `Check: accepted${checked.attempts.length > 1 ? ` after ${number(checked.attempts.length - 1)} ${checked.attempts.length === 2 ? "revision" : "revisions"}` : ""}.`,
          "",
        ]),
  ];
}
function imageCoverage(chapter: Chapter): string[] {
  if (!chapter.images) {
    return ["Page images: this earlier build supplied text only.", ""];
  }
  const { images } = chapter;
  const lines = [
    "### Figures and tables",
    "",
    `Page images: ${number(images.dpi)} DPI; at most ${number(images.maxBytes)} PNG bytes per image and ${number(images.maxPerRequest)} images per request (or a lower catalogue limit). Pages beyond a limit keep text only and are listed below. Only pages flagged with images in the stored PDF text are rendered.`,
    "",
  ];
  for (const role of ["writer", "checker"] as const) {
    const omitted = images.pages.filter((p) => p[role] !== "supplied");
    const supplied = images.pages.length - omitted.length;
    lines.push(
      `${role === "writer" ? "Writer" : "Checker"} saw ${number(supplied)} of ${number(images.pages.length)} pages' images.`,
      ""
    );
    const groups = new Map<string, number[]>();
    for (const page of omitted) {
      const key = `${plain(page.path)} — ${page[role]}`;
      groups.set(key, [...(groups.get(key) ?? []), page.page]);
    }
    for (const [key, pages] of groups) {
      lines.push(
        `- Figures and tables not seen by the ${role}: ${key}; pages ${pages.map(number).join(", ")}.`
      );
    }
    if (omitted.length) {
      lines.push("");
    }
  }
  return lines;
}
export function renderChapter(chapter: Chapter, build: Build): string {
  const calls = build.calls.filter(
    (c) => c.run === chapter.run || c.run.startsWith(`${chapter.run}/`)
  );
  const dollars = calls.reduce((sum, c) => sum + (callPrice(c) ?? 0), 0);
  const unpriced = calls.some((c) => callPrice(c) === null);
  const tokens = (
    key: "input" | "output" | "cacheRead" | "cacheWrite" | "totalTokens"
  ) => number(calls.reduce((sum, c) => sum + c.usage[key], 0));
  return [
    `# Chapter ${number(chapter.chapter)}: ${plain(chapter.title)}`,
    "",
    plain(build.goal),
    "",
    "These are planned lessons, not teaching or questions. Other chapters have not been joined into them yet.",
    "",
    `${number(chapter.lessons.length)} lessons; ${number(chapter.lessons.reduce((sum, l) => sum + l.lesson.outcomes.length, 0))} outcomes.`,
    "",
    `Built by ${chapter.model.provider}/${chapter.model.id} (${chapter.model.thinking}). Checked by ${chapter.checker.provider}/${chapter.checker.id} (${chapter.checker.thinking}).`,
    "",
    `Built: ${chapter.builtAt}. Time: ${number(Math.round(chapter.elapsedMs / 1000))} seconds, including checks and repairs.`,
    "",
    `Model calls: ${number(calls.length)}. Tokens: ${tokens("input")} input; ${tokens("output")} output; ${tokens("cacheRead")} cache read; ${tokens("cacheWrite")} cache write; ${tokens("totalTokens")} total.`,
    "",
    `List-price cost: $${dollars.toFixed(4)}${unpriced ? ` (partial total; unpriced calls left out: ${NO_LIST_PRICE})` : " (catalogue prices; plan-billed usage is not an extra charge)"}.`,
    "",
    originKey,
    "",
    ...(chapter.lessons.some((l) =>
      l.lesson.outcomes.some((o) => o.origin === "source")
    )
      ? [
          "Outcomes are the builder's wording unless marked from the source.",
          "",
        ]
      : [
          "The source states no learning outcomes; all outcomes are the builder's wording.",
          "",
        ]),
    ...(chapter.lessons.some((l) => l.lesson.title.origin === "source")
      ? [
          `Titles from the source: lessons ${chapter.lessons.flatMap((l, i) => (l.lesson.title.origin === "source" ? [number(i + 1)] : [])).join(", ")}.`,
          "",
        ]
      : []),
    ...imageCoverage(chapter),
    ...chapter.lessons.flatMap((checked, i) =>
      lessonPage(checked, i, chapter, build)
    ),
    "## Left-out units",
    "",
    ...(chapter.leftOut.length
      ? chapter.leftOut.flatMap((item) => {
          const unit = build.units.find((u) => u.id === item.unit);
          if (!unit) {
            throw new Error("Chapter contains an unknown left-out unit.");
          }
          return [
            `### ${plain(unit.title)}`,
            "",
            `${plain(unit.path)} — ${unit.kind === "pdf" ? "pages" : "lines"} ${number(unit.start)}–${number(unit.end)}`,
            "",
            `${plain(item.reason)} (the builder's own reason)`,
            "",
          ];
        })
      : ["None.", ""]),
  ].join("\n");
}
