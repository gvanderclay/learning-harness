import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { originKey, referenceLabel } from "./chapter-page.ts";
import {
  type Course,
  CourseSchema,
  lessonLines,
  reviewReferenceText,
  savedChapters,
} from "./course.ts";
import type { Build } from "./schema.ts";
import { atomicWrite, readJson } from "./storage.ts";

/** Stable hash ordering makes a printed seed portable, without ambient randomness. */
export function pickLessons(course: Course, seed: string): string[] {
  const shuffled = course.lessons.toSorted((a, b) =>
    createHash("sha256")
      .update(JSON.stringify([seed, a.id]))
      .digest("hex")
      .localeCompare(
        createHash("sha256")
          .update(JSON.stringify([seed, b.id]))
          .digest("hex")
      )
  );
  const picked = new Set<string>();
  for (const milestone of course.level.milestones) {
    for (const lesson of shuffled
      .filter((l) => l.checked.lesson.milestone.id === milestone.id)
      .slice(0, 3)) {
      picked.add(lesson.id);
    }
  }
  if (picked.size > 10) {
    throw new Error(
      `The per-milestone minimum requires ${picked.size} lessons, more than ten. No ten-lesson review can satisfy both rules.`
    );
  }
  for (const lesson of shuffled) {
    if (picked.size >= 10) {
      break;
    }
    picked.add(lesson.id);
  }
  return [...picked];
}
export async function writeReview(
  root: string,
  build: Build,
  seed = randomBytes(8).toString("hex")
) {
  const directory = join(root, "courses", build.course);
  const course = await readJson(join(directory, "course.json"), CourseSchema);
  if (course.course !== build.course) {
    throw new Error("Course identity differs from its folder.");
  }
  const chapters = await savedChapters(root, build);
  const selected = pickLessons(course, seed);
  const failed = new Set([
    ...course.lessons.filter((l) => l.checked.failedCheck).map((l) => l.id),
    ...course.failures.flatMap((f) => (f.lesson ? [f.lesson] : [])),
  ]);
  const lines = [
    `# Review: ${course.goal}`,
    "",
    `Seed: ${seed}`,
    "",
    `Repeat with: just build-course review ${build.course} --seed ${seed}`,
    "",
    `${selected.length} randomly selected lessons (at least three per milestone, or all if fewer; all lessons if the course has fewer than ten).`,
    "",
    originKey,
    "",
    "Outcomes are the builder's wording unless marked from the source. Joining links are the builder's own.",
    "",
  ];
  async function section(id: string) {
    const lesson = course.lessons.find((l) => l.id === id);
    if (!lesson) {
      throw new Error(`Unknown review lesson ${id}.`);
    }
    lines.push(...lessonLines(course, lesson, chapters, build));
    for (const ref of await reviewReferenceText(
      root,
      build,
      lesson.checked.lesson.references
    )) {
      lines.push(
        `### Reference text: ${referenceLabel(ref.ref)}`,
        "",
        "<details><summary>Exact referenced text</summary>",
        "",
        "~~~~text",
        ref.text,
        "~~~~",
        "",
        "</details>",
        ""
      );
    }
    for (const question of [
      "Do the outcomes belong together?",
      "Does the material teach them?",
      "Is the milestone right?",
      "Would the lab show the outcomes?",
    ]) {
      lines.push(`- ${question}`, "  Answer: ", "");
    }
    for (const failure of course.failures.filter((f) => f.lesson === id)) {
      lines.push(`Failed code check — ${failure.check}: ${failure.reason}`, "");
    }
  }
  lines.push("# Random selection", "");
  for (const id of selected) {
    await section(id);
  }
  lines.push("# Every failed-check lesson", "");
  if (!failed.size) {
    lines.push("None.", "");
  }
  for (const id of failed) {
    await section(id);
  }
  if (course.failures.some((f) => !f.lesson)) {
    lines.push(
      "## Course-wide failed checks",
      "",
      ...course.failures
        .filter((f) => !f.lesson)
        .map((f) => `- ${f.check}: ${f.reason}`),
      ""
    );
  }
  const path = join(directory, "review.md");
  await atomicWrite(path, lines.join("\n"));
  return { path, seed, selected };
}
