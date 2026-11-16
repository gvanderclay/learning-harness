import { join } from "node:path";
import type { ModelRuntime } from "@learning-harness/models";
import {
  CourseSchema,
  finalChecks,
  makeCourse,
  renderCourse,
  savedChapters,
} from "./course.ts";
import {
  type AdvanceResult,
  assertApproved,
  buildChapter,
  buildPath,
} from "./index.ts";
import { joinFingerprint, runJoining } from "./join.ts";
import { approvedPlan } from "./required.ts";
import { type Build, BuildSchema } from "./schema.ts";
import { atomicWrite, writeJson } from "./storage.ts";

export async function buildAll(input: {
  root: string;
  build: Build;
  chapters: () => Promise<ModelRuntime>;
  checker: () => Promise<ModelRuntime>;
  planning: () => Promise<ModelRuntime>;
  models?: Build["models"];
  skipChapter?: number;
  end?: boolean;
  signal?: AbortSignal;
  onActivity?: (line: string) => void;
}): Promise<AdvanceResult> {
  const { root, build } = input;
  await assertApproved(root, build);
  const plan = approvedPlan(build);
  const save = () =>
    writeJson(buildPath(root, build.course), BuildSchema, build);
  const directory = join(root, "courses", build.course);
  let chapters = await savedChapters(root, build);
  if (input.skipChapter !== undefined) {
    const n = input.skipChapter;
    if (!Number.isSafeInteger(n) || n < 1 || !plan.chapters[n - 1]) {
      throw new Error(`Chapter ${n} is not in the approved plan.`);
    }
    if (chapters.some((c) => c.chapter === n)) {
      throw new Error(`Chapter ${n} is already built; it cannot be skipped.`);
    }
    build.skippedChapters = [
      ...(build.skippedChapters ?? []).filter((c) => c.chapter !== n),
      { chapter: n, reason: "Skipped by the learner with --skip-chapter." },
    ].sort((a, b) => a.chapter - b.chapter);
    // A changed chapter/end/skip fingerprint invalidates the saved joining result.
    await save();
  }
  if (input.end && !build.ended) {
    build.ended = true;
    // A changed chapter/end/skip fingerprint invalidates the saved joining result.
    await save();
  }
  const stopped = await remainingChapters(input);
  if (stopped) {
    return stopped;
  }
  chapters = await savedChapters(root, build);
  const fingerprint = joinFingerprint(build, chapters);
  if (!build.joined || build.joined.fingerprint !== fingerprint) {
    build.joined = await runJoining({
      ...input,
      chapters,
      runtime: await input.planning(),
      save,
    });
    await save();
  }
  const course = makeCourse(build, chapters, build.joined);
  course.failures = await finalChecks(root, build, course);
  await atomicWrite(
    join(directory, "course.md"),
    renderCourse(course, build, chapters)
  );
  await writeJson(join(directory, "course.json"), CourseSchema, course);
  const count = course.failures.length;
  return {
    build,
    code: count ? 1 : 0,
    message: `Course written: ${join(directory, "course.md")}\n${count ? `${count} final-check failure(s), with reasons on the course page.` : "All three final code checks passed."}`,
  };
}
async function remainingChapters(
  input: Parameters<typeof buildAll>[0]
): Promise<AdvanceResult | undefined> {
  const { build } = input;
  const plan = approvedPlan(build);
  if (!build.ended) {
    for (const [i] of plan.chapters.entries()) {
      const n = i + 1;
      if (build.skippedChapters?.some((c) => c.chapter === n)) {
        continue;
      }
      try {
        const result = await buildChapter({ ...input, chapter: n });
        if (result.code !== 0) {
          return result;
        }
        input.onActivity?.(result.message);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return {
          build,
          code: 1,
          message: `Chapter ${n} stopped: ${reason}\nThree choices: run again to try again; --skip-chapter ${n} to skip it; --end to finish with what is built.`,
        };
      }
    }
  }
}
