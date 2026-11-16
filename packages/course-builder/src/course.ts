import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Static, Type } from "typebox";
import {
  chapterMaterial,
  referenceSpan,
  referenceText,
} from "./chapter-material.ts";
import { lessonPage, originKey } from "./chapter-page.ts";

import { type Chapter, ChapterSchema } from "./chapter-schema.ts";
import { applyJoining, type CourseLesson, courseParts } from "./join.ts";
import { type Joined, JoinedSchema } from "./join-schema.ts";
import { callPrice, NO_LIST_PRICE } from "./model-call.ts";
import { type Reference, referenceProblems } from "./references.ts";
import { approvedPlan, required } from "./required.ts";
import { type Build, BuildSchema, PlanSchema } from "./schema.ts";
import { stopAnswers, stopSections } from "./stop.ts";
import { readJson, sha256 } from "./storage.ts";
import { headingsOf } from "./units.ts";

const WEB_METADATA = /^[a-f0-9]{64}\.json$/u;
const object = <T extends Record<string, import("typebox").TSchema>>(
  fields: T
) => Type.Object(fields, { additionalProperties: false });
const text = () => Type.String();
export const CourseSchema = object({
  at: text(),
  calls: BuildSchema.properties.calls,
  chapters: Type.Array(ChapterSchema),
  course: text(),
  estimate: Type.Optional(BuildSchema.properties.estimate),
  failures: Type.Array(
    object({
      check: text(),
      lesson: Type.Union([Type.Null(), text()]),
      reason: text(),
    })
  ),
  goal: text(),
  joined: JoinedSchema,
  leftOut: Type.Array(object({ reason: text(), unit: text() })),
  lessons: Type.Array(
    object({
      buildsOn: Type.Array(text()),
      chapter: Type.Integer(),
      checked: ChapterSchema.properties.lessons.items,
      continues: Type.Union([Type.Null(), text()]),
      id: text(),
      number: Type.Integer(),
      part: text(),
    })
  ),
  level: PlanSchema.properties.level,
  notBuilt: Type.Array(
    object({ chapter: Type.Integer(), reason: text(), title: text() })
  ),
  parts: Type.Array(object({ description: text(), id: text(), name: text() })),
  sources: BuildSchema.properties.sources,
  version: Type.Literal(1),
});
export type Course = Static<typeof CourseSchema>;
export async function savedChapters(
  root: string,
  build: Build
): Promise<Chapter[]> {
  const chapters: Chapter[] = [];
  for (const [i] of (build.approvedPlan?.chapters ?? []).entries()) {
    const path = join(
      root,
      "courses",
      build.course,
      "chapters",
      `${i + 1}.json`
    );
    try {
      const chapter = await readJson(path, ChapterSchema);
      if (chapter.chapter !== i + 1) {
        throw new Error("Chapter identity differs from its file.");
      }
      chapters.push(chapter);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  }
  return chapters;
}
export async function openedWeb(root: string, build: Build) {
  const pages = new Map<string, string>();
  for (const name of await readdir(join(root, "archive/web"))) {
    if (!WEB_METADATA.test(name)) {
      continue;
    }
    const meta: unknown = JSON.parse(
      await readFile(join(root, "archive/web", name), "utf8")
    );
    if (
      !meta ||
      typeof meta !== "object" ||
      !("hash" in meta) ||
      !("url" in meta) ||
      !("requestedUrl" in meta) ||
      typeof meta.hash !== "string" ||
      typeof meta.url !== "string" ||
      typeof meta.requestedUrl !== "string" ||
      name !== `${meta.hash}.json`
    ) {
      continue;
    }
    const body = await readFile(
      join(root, "archive/web", `${meta.hash}.md`),
      "utf8"
    );
    if (sha256(`${meta.url}\n${body}`) !== meta.hash) {
      continue;
    }
    for (const url of [meta.url, meta.requestedUrl]) {
      if (build.opened.includes(url)) {
        pages.set(url, body);
      }
    }
  }
  return pages;
}
function webProblems(ref: Reference, pages: Map<string, string>) {
  const body = pages.get(ref.path);
  if (!body?.trim()) {
    return [`Opened page is not saved or contains no text: ${ref.path}`];
  }
  return "heading" in ref &&
    headingsOf(body).some((h) => h.title === ref.heading)
    ? []
    : [
        `Heading does not resolve in opened page: ${ref.path} — ${"heading" in ref ? ref.heading : ""}`,
      ];
}
export async function finalChecks(
  root: string,
  build: Build,
  course: Course
): Promise<Course["failures"]> {
  const failures: Course["failures"] = [];
  const add = (check: string, reason: string, lesson: string | null = null) =>
    failures.push({ check, lesson, reason });
  let material: Awaited<ReturnType<typeof chapterMaterial>>;
  try {
    material = await chapterMaterial(
      root,
      build,
      build.units.map((u) => u.id)
    );
  } catch (error) {
    add("References resolve", String(error));
    // Retain accounting/approval checks even when archived text is broken.
    material = { files: [], reads: [], units: [] };
  }
  let pages = new Map<string, string>();
  try {
    pages = await openedWeb(root, build);
  } catch (error) {
    add("References resolve", `Saved web archive: ${String(error)}`);
  }
  const resolves = (ref: Reference, forLevel = false) => {
    if (!ref.source) {
      return webProblems(ref, pages);
    }
    const problems = referenceProblems(
      ref,
      { ...build, reads: forLevel ? build.reads : material.reads },
      new Set(build.opened)
    );
    if (!(problems.length || referenceText(ref, material).trim())) {
      problems.push(`Reference contains no text: ${ref.path}`);
    }
    return problems;
  };
  for (const lesson of course.lessons) {
    for (const ref of lesson.checked.lesson.references) {
      for (const problem of resolves(ref)) {
        add("References resolve", problem, lesson.id);
      }
    }
    for (const id of [
      ...lesson.buildsOn,
      ...(lesson.continues ? [lesson.continues] : []),
    ]) {
      if (!course.lessons.some((l) => l.id === id)) {
        add(
          "References resolve",
          `Lesson link does not resolve: ${id}`,
          lesson.id
        );
      }
    }
  }
  failures.push(
    ...unitFailures(build, course),
    ...levelFailures(build, course, resolves)
  );
  return failures;
}
function unitFailures(build: Build, course: Course): Course["failures"] {
  const failures: Course["failures"] = [];
  const add = (check: string, reason: string) =>
    failures.push({ check, lesson: null, reason });
  const included = new Set(
    approvedPlan(build)
      .scope.filter((p) => p.inScope)
      .flatMap((p) => p.units)
  );
  const omitted = new Set(course.leftOut.map((u) => u.unit));
  for (const id of included) {
    const unit = build.units.find((u) => u.id === id);
    const covered =
      unit &&
      course.lessons.some((l) =>
        l.checked.lesson.references.some((ref) => {
          const span = referenceSpan(ref);
          return (
            span &&
            ref.source === unit.source &&
            ref.path === unit.path &&
            span.start <= unit.end &&
            span.end >= unit.start
          );
        })
      );
    if (!(covered || omitted.has(id))) {
      add(
        "Units accounted for",
        `In-scope unit ${unit?.title ?? id} is neither in a lesson nor left out with a reason.`
      );
    }
  }
  for (const item of course.leftOut) {
    if (!(build.units.some((u) => u.id === item.unit) && item.reason.trim())) {
      add(
        "Units accounted for",
        `Invalid left-out unit or missing reason: ${item.unit}`
      );
    }
  }
  return failures;
}
function levelFailures(
  build: Build,
  course: Course,
  resolves: (ref: Reference, forLevel: boolean) => string[]
): Course["failures"] {
  const failures: Course["failures"] = [];
  const add = (check: string, reason: string) =>
    failures.push({ check, lesson: null, reason });
  let answers = new Map<string, string>();
  try {
    answers = stopAnswers(build.stopText ?? "", stopSections(build));
  } catch (error) {
    add("Level description supported or approved", String(error));
  }
  const { level } = course;
  const sentences = [
    ...level.sentences,
    ...level.milestones.flatMap((m) => m.sentences),
    ...level.differences,
  ];
  const approvedSentences = [
    ...approvedPlan(build).level.sentences,
    ...approvedPlan(build).level.milestones.flatMap((m) => m.sentences),
    ...approvedPlan(build).level.differences,
  ];
  for (const [i, sentence] of sentences.entries()) {
    if (sentence.references.length) {
      for (const ref of sentence.references) {
        for (const problem of resolves(ref, true)) {
          add(
            "Level description supported or approved",
            `“${sentence.text}”: ${problem}`
          );
        }
      }
    } else if (
      answers.get(`judgement-${i}`)?.toLowerCase() !== "ok" ||
      JSON.stringify(sentence) !== JSON.stringify(approvedSentences[i])
    ) {
      add(
        "Level description supported or approved",
        `“${sentence.text}” has no opened reference or separate approval as the builder's own.`
      );
    }
  }
  return failures;
}
export function makeCourse(
  build: Build,
  chapters: Chapter[],
  joined: Joined
): Course {
  const plan = approvedPlan(build);
  const notBuilt = plan.chapters.flatMap((chapter, i) =>
    chapters.some((c) => c.chapter === i + 1)
      ? []
      : [
          {
            chapter: i + 1,
            reason:
              build.skippedChapters?.find((c) => c.chapter === i + 1)?.reason ??
              (build.ended
                ? "Not built: the learner ended the build with what was finished."
                : "Not built."),
            title: chapter.title,
          },
        ]
  );
  const leftOut = [
    ...plan.scope
      .filter((p) => !p.inScope)
      .flatMap((p) => p.units.map((unit) => ({ reason: p.reason, unit }))),
    ...plan.leftOut,
    ...chapters.flatMap((c) => c.leftOut),
    ...notBuilt.flatMap((c) =>
      required(plan.chapters[c.chapter - 1]).units.map((unit) => ({
        reason: c.reason,
        unit,
      }))
    ),
  ].filter((item, i, all) => all.findIndex((u) => u.unit === item.unit) === i);
  return {
    at: new Date().toISOString(),
    calls: structuredClone(build.calls),
    chapters: structuredClone(chapters),
    sources: structuredClone(build.sources),
    ...(build.estimate ? { estimate: build.estimate } : {}),
    course: build.course,
    failures: [],
    goal: build.goal,
    joined,
    leftOut,
    lessons: applyJoining(build, chapters, joined.result),
    level: plan.level,
    notBuilt,
    parts: courseParts(build).map(({ id, name, description }) => ({
      description,
      id,
      name,
    })),
    version: 1,
  };
}
const plain = (s: string) => s.replace(/\r/gu, "").replace(/<!--/gu, "&lt;!--");
export function lessonLines(
  course: Course,
  item: CourseLesson,
  chapters: Chapter[],
  build: Build
) {
  const i = course.lessons.findIndex((l) => l.id === item.id);
  const link = (id: string) => {
    const n = course.lessons.findIndex((l) => l.id === id);
    return n < 0
      ? "unresolved lesson"
      : `lesson ${n + 1} — ${plain(required(course.lessons[n]).checked.lesson.title.text)}`;
  };
  const lines = lessonPage(
    item.checked,
    i,
    required(chapters.find((c) => c.chapter === item.chapter)),
    build,
    {
      buildsOn: item.buildsOn.length
        ? item.buildsOn.map(link).join("; ")
        : "no earlier lessons",
      continues: item.continues
        ? `${link(item.continues)} (the builder's own hint; optional)`
        : "no earlier lab",
    }
  );
  lines.splice(
    2,
    0,
    `Part: ${plain(required(course.parts.find((p) => p.id === item.part)).name)}`,
    ""
  );
  return lines;
}
function referenceLabel(r: Reference) {
  if ("heading" in r) {
    return `${plain(r.path)} — heading: ${plain(r.heading)}`;
  }
  const span = "pages" in r ? r.pages : r.lines;
  return `${plain(r.path)} — ${"pages" in r ? "pages" : "lines"} ${span.start}–${span.end}`;
}
export function renderCourse(
  course: Course,
  build: Build,
  chapters: Chapter[]
): string {
  const label = (id: string) => {
    const lesson = course.lessons.find((l) => l.id === id);
    return lesson
      ? `Lesson ${course.lessons.indexOf(lesson) + 1}: ${plain(lesson.checked.lesson.title.text)}`
      : plain(
          chapters
            .flatMap((c) =>
              c.lessons.map((l, i) => ({
                id: `c${c.chapter}-l${i + 1}`,
                title: l.lesson.title.text,
              }))
            )
            .find((l) => l.id === id)?.title ?? id
        );
  };
  const { calls } = build;
  const cost = calls.reduce((sum, c) => sum + (callPrice(c) ?? 0), 0);
  const seconds =
    chapters.reduce((sum, c) => sum + c.elapsedMs, 0) + course.joined.elapsedMs;
  const later = calls.filter(
    (c) =>
      c.run === course.joined.run ||
      chapters.some((ch) => c.run === ch.run || c.run.startsWith(`${ch.run}/`))
  );
  return [
    `# ${plain(course.goal)}`,
    "",
    "Planned lessons, not teaching or questions. Follow milestone order, then part order. Hints never lock a lesson.",
    "",
    originKey,
    "",
    "Outcomes are the builder's wording unless marked from the source.",
    "",
    "Joining decisions (repeats, attachments, builds-on links, lab links and moves) are all the builder's own. Added references do not replace the originally checked support; their semantic match is the joining model's judgement.",
    "",
    `${course.lessons.length} lessons; ${course.lessons.reduce((s, l) => s + l.checked.lesson.outcomes.length, 0)} outcomes.`,
    "",
    "## Level description",
    "",
    `Target: ${plain(course.level.target ?? "No named target level")}`,
    "",
    `Description source: ${plain(course.level.descriptionSource)}`,
    "",
    ...course.level.missing.map(
      (item) => `- Missing or limited: ${plain(item)}`
    ),
    "",
    ...[...course.level.sentences, ...course.level.differences].flatMap((s) => [
      plain(s.text) +
        (s.references.length
          ? ""
          : " (the builder's own judgement, separately approved)"),
      ...s.references.map((r) => `- ${referenceLabel(r)}`),
      "",
    ]),
    "## Parts (the builder's own approved grouping)",
    "",
    ...course.parts.map((p) => `- ${plain(p.name)} — ${plain(p.description)}`),
    "",
    ...course.level.milestones.flatMap((m, mi) => [
      `# Milestone ${mi + 1}: ${plain(m.name)}`,
      "",
      ...m.sentences.flatMap((s) => [
        plain(s.text),
        ...s.references.map((r) => `- ${plain(r.path)}`),
        "",
      ]),
      ...course.parts.flatMap((p) => {
        const lessons = course.lessons.filter(
          (l) => l.part === p.id && l.checked.lesson.milestone.id === m.id
        );
        return lessons.flatMap((l) => lessonLines(course, l, chapters, build));
      }),
    ]),
    "## Left-out material",
    "",
    ...(course.leftOut.length
      ? course.leftOut.flatMap((item) => {
          const unit = build.units.find((u) => u.id === item.unit);
          return [
            `- ${plain(unit?.title ?? item.unit)} — ${plain(unit?.path ?? "")}${unit ? ` (${unit.kind === "pdf" ? "pages" : "lines"} ${unit.start}–${unit.end})` : ""}: ${plain(item.reason)} (the builder's own reason)`,
          ];
        })
      : ["None."]),
    "",
    "## Removed repeats and attached material (the builder's own)",
    "",
    ...course.joined.result.repeats.map(
      (r) =>
        `- Removed “${label(r.removed)}”; attached all its material to ${label(r.kept)}. ${plain(r.reason)}`
    ),
    ...course.joined.result.attachments.map(
      (a) =>
        `- Attached material from “${label(a.from)}” to ${label(a.to)}. ${plain(a.reason)}`
    ),
    ...(course.joined.result.repeats.length ||
    course.joined.result.attachments.length
      ? []
      : ["None."]),
    "",
    "## Moved lessons (the builder's own)",
    "",
    ...(course.joined.result.moves.length
      ? course.joined.result.moves.map(
          (m) =>
            `- ${label(m.lesson)} after ${label(m.after)}: ${plain(m.reason)}`
        )
      : ["None."]),
    "",
    "## Gaps found after the stop (the builder's own)",
    "",
    ...(course.joined.result.gaps.length
      ? course.joined.result.gaps.map((g) => `- ${plain(g)}`)
      : ["None."]),
    ...approvedPlan(build).pagesToFetch.map(
      (p) =>
        `- Approved future material not fetched in this slice: ${plain(p.url)} — ${plain(p.reason)}`
    ),
    "",
    "## Failed checks and reasons",
    "",
    ...course.failures.map(
      (f) =>
        `- ${plain(f.check)}${f.lesson ? ` — ${label(f.lesson)}` : ""}: ${plain(f.reason)}`
    ),
    ...course.lessons
      .filter((l) => l.checked.failedCheck)
      .map((l) => `- ${label(l.id)}: ${plain(l.checked.failedCheck ?? "")}`),
    ...(course.failures.length ||
    course.lessons.some((l) => l.checked.failedCheck)
      ? []
      : ["All three code checks passed; no lesson failed its semantic check."]),
    "",
    "## Chapters not built",
    "",
    ...(course.notBuilt.length
      ? course.notBuilt.map(
          (c) =>
            `- Chapter ${c.chapter}: ${plain(c.title)} — ${plain(c.reason)}`
        )
      : ["None."]),
    "",
    "## Chapter models",
    "",
    ...chapters.map(
      (c) =>
        `- Chapter ${c.chapter}: ${plain(c.title)} — ${c.model.provider}/${c.model.id}:${c.model.thinking}; checker ${c.checker.provider}/${c.checker.id}:${c.checker.thinking}; ${Math.round(c.elapsedMs / 1000)} seconds.`
    ),
    "",
    "## Actual cost and time beside the estimate",
    "",
    `Estimated later stages: $${build.estimate?.dollars.toFixed(4) ?? "unknown"}${build.estimate?.rows.some((r) => r.model.priceAvailable === false) ? ` (partial; ${NO_LIST_PRICE})` : ""}; chapter time ${Math.round((build.estimate?.chapterMs ?? 0) / 1000)} seconds (joining unmeasured).`,
    `Actual finished chapters and joining: $${later.reduce((s, c) => s + (callPrice(c) ?? 0), 0).toFixed(4)}${later.some((c) => callPrice(c) === null) ? ` (partial; ${NO_LIST_PRICE})` : ""}; ${Math.round(seconds / 1000)} seconds. Partial builds cover only the built chapters.`,
    `All recorded calls including outline, failures and earlier rebuilds: ${calls.length}; $${cost.toFixed(4)}${calls.some((c) => callPrice(c) === null) ? ` (partial total; ${NO_LIST_PRICE})` : " (catalogue list price; plan-billed usage is not an extra charge)"}.`,
    `Tokens: ${calls.reduce((s, c) => s + c.usage.input, 0).toLocaleString("en-US")} input; ${calls.reduce((s, c) => s + c.usage.output, 0).toLocaleString("en-US")} output; ${calls.reduce((s, c) => s + c.usage.cacheRead + c.usage.cacheWrite, 0).toLocaleString("en-US")} cached; ${calls.reduce((s, c) => s + c.usage.totalTokens, 0).toLocaleString("en-US")} total.`,
    "",
    "Elapsed time above is finished chapter wall time plus joining, not time waiting for approval or interrupted work. Older outline records did not record elapsed time.",
    "",
  ].join("\n");
}
export async function reviewReferenceText(
  root: string,
  build: Build,
  refs: Reference[]
) {
  const ids = build.units
    .filter((u) =>
      refs.some((r) => {
        const span = referenceSpan(r);
        return (
          span &&
          r.source === u.source &&
          r.path === u.path &&
          span.start <= u.end &&
          span.end >= u.start
        );
      })
    )
    .map((u) => u.id);
  const material = await chapterMaterial(root, build, ids);
  const pages = refs.some((r) => !r.source)
    ? await openedWeb(root, build)
    : new Map<string, string>();
  return refs.map((ref) => ({
    ref,
    text: ref.source
      ? referenceText(ref, material)
      : (pages.get(ref.path) ?? "Unresolved opened page."),
  }));
}
