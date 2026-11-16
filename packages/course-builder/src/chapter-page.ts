import { referenceSpan } from "./chapter-material.ts";
import type { Chapter } from "./chapter-schema.ts";
import { callPrice, NO_LIST_PRICE } from "./model-call.ts";
import type { Reference } from "./references.ts";
import type { Build } from "./schema.ts";

const number = (n: number) => n.toLocaleString("en-US");
const plain = (s: string) => s.replace(/\r/gu, "").replace(/<!--/gu, "&lt;!--");
const attributed = (value: { origin: "source" | "builder"; text: string }) =>
  plain(value.text) +
  (value.origin === "builder" ? " (the builder's own)" : " (from the source)");
function reference(ref: Reference): string {
  const span = referenceSpan(ref);
  if (!span) {
    return `${plain(ref.path)} — heading: ${"heading" in ref ? plain(ref.heading) : ""}`;
  }
  const base = "pages" in ref ? "page" : "line";
  const label = span.start === span.end ? base : `${base}s`;
  return `${plain(ref.path)} — ${label} ${number(span.start)}${span.start === span.end ? "" : `–${number(span.end)}`}`;
}
function lessonPage(
  checked: Chapter["lessons"][number],
  i: number,
  chapter: Chapter,
  build: Build
): string[] {
  const { lesson } = checked;
  const milestone = build.approvedPlan?.level.milestones.find(
    (m) => m.id === lesson.milestone.id
  );
  const { lab } = lesson;
  return [
    `## Lesson ${number(i + 1)}: ${attributed(lesson.title)}`,
    "",
    `Goal: ${attributed(lesson.goal)}`,
    "",
    `Lowest milestone: ${plain(milestone?.name ?? "Unknown milestone")}${lesson.milestone.origin === "builder" ? " (the builder's own assignment)" : " (from the source)"}.`,
    "",
    `### Outcomes (${number(lesson.outcomes.length)})`,
    "",
    ...lesson.outcomes.map((o, n) => `${number(n + 1)}. ${attributed(o)}`),
    "",
    "### Material",
    "",
    ...lesson.references.map((ref) => `- ${reference(ref)}`),
    "",
    ...(lesson.goodPerformance
      ? [
          "### What good looks like (the builder's own application)",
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
          `### Lab (${lab.origin === "builder" ? "the builder's own" : "from the source"})`,
          "",
          `Build or do: ${plain(lab.build)}`,
          "",
          `Measure or observe: ${plain(lab.measure)}`,
          "",
          `Shows: ${lab.outcomes.map((n) => `outcome ${number(n)} — ${plain(lesson.outcomes[n - 1]?.text ?? "")}`).join("; ")}`,
          "",
          `Where it comes from: ${plain(lab.from)}`,
          "",
          `Continues: ${lab.continues === null ? "no earlier lab" : `lesson ${number(lab.continues)} — ${plain(chapter.lessons[lab.continues - 1]?.lesson.title.text ?? "")} (the builder's own suggestion; not a requirement)`}.`,
          "",
        ]
      : [
          "### No lab",
          "",
          `${plain(lab.reason)} (the builder's own reason)`,
          "",
        ]),
    ...(checked.failedCheck
      ? [
          "### Failed check",
          "",
          plain(checked.failedCheck),
          "",
          "Kept after two revision tries. This lesson needs review before use.",
          "",
        ]
      : [
          `Check: accepted${checked.attempts.length > 1 ? ` after ${number(checked.attempts.length - 1)} revision tries` : ""}. This is a model's judgement, not proof of learning.`,
          "",
        ]),
  ];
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
