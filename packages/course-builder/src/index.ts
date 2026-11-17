import { randomBytes } from "node:crypto";
import { open, readdir, readFile, realpath, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ModelRuntime } from "@learning-harness/models";
import type { WebClient } from "@learning-harness/web";
import { archiveSources, validateSourceNames } from "./archive.ts";
import { runChapter } from "./chapter.ts";
import { renderChapter } from "./chapter-page.ts";
import { ChapterSchema } from "./chapter-schema.ts";
import { checkerImageNotice } from "./checker-notice.ts";
import { estimateCost } from "./cost.ts";
import { runOutline } from "./outline.ts";
import { type Build, BuildSchema, SourceSchema } from "./schema.ts";
import { renderStop, stopAnswers, stopSections } from "./stop.ts";
import {
  atomicWrite,
  exists,
  learningRoot,
  optionalText,
  privateDirectory,
  readJson,
  sha256,
  writeJson,
} from "./storage.ts";
import { unitsFor } from "./units.ts";

// biome-ignore lint/performance/noBarrelFile: public package boundary for command and test callers.
export {
  type ArchiveRange,
  archiveReadSchema,
  loadArchivePdf,
  readArchiveRange,
  TOOL_TEXT_CHARS,
} from "./archive-reading.ts";
export { referenceLabel } from "./chapter-page.ts";
export type { Course } from "./course.ts";
export { CourseSchema, leftOutUnitLabel } from "./course.ts";
export { buildAll } from "./full-build.ts";
export { LessonMaterialError, lessonMaterial } from "./lesson-material.ts";
export { callPrice } from "./model-call.ts";
export { courseModels, DEFAULT_MODELS } from "./models.ts";
export { openedWeb } from "./references.ts";
export { writeReview } from "./review.ts";
export { type Build, BuildSchema, type Unit } from "./schema.ts";
export { learningDirectory } from "./storage.ts";
export { archiveWebPage, type FoundDuringLesson } from "./web-archive.ts";

const TRAILING_DASH = /-$/u;
const COURSE_ID = /^[a-z0-9][a-z0-9-]*-[a-f0-9]{8}$/u;
/** The builder's own course folder rule; the backend lists and opens only these. */
export function isCourseId(course: string): boolean {
  return COURSE_ID.test(course);
}
export function buildPath(root: string, course: string): string {
  if (!isCourseId(course)) {
    throw new Error("Invalid course folder name.");
  }
  return join(root, "courses", course, "build.json");
}
export async function loadBuild(root: string, course: string): Promise<Build> {
  const build = await readJson(buildPath(root, course), BuildSchema);
  if (build.course !== course) {
    throw new Error("Course identity does not match its folder.");
  }
  // Revalidate source manifests, not just the embedded copy. JSON versions are
  // checked even on resume; corrupt archives do not become a new empty build.
  for (const source of build.sources) {
    await readJson(
      join(root, "archive/sources", `${source.id}.json`),
      SourceSchema
    );
  }
  return build;
}
export async function originalPaths(
  paths: readonly string[]
): Promise<string[]> {
  return [
    ...new Set(
      await Promise.all(
        paths.map(async (path) => {
          try {
            return await realpath(resolve(path));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
              return resolve(path);
            }
            throw error;
          }
        })
      )
    ),
  ].sort();
}
export async function findBuild(
  root: string,
  goal: string,
  paths: readonly string[]
): Promise<Build | undefined> {
  await validateSourceNames(paths);
  const originals = await originalPaths(paths);
  const match = sha256(JSON.stringify([goal.trim(), originals]));
  await learningRoot(root);
  await privateDirectory(join(root, "courses"));
  for (const course of (await readdir(join(root, "courses"))).sort()) {
    if (!COURSE_ID.test(course)) {
      continue;
    }
    let build: Build;
    try {
      build = await loadBuild(root, course);
    } catch (error) {
      console.warn(
        `Skipping unreadable course folder ${course}: ${String(error)}`
      );
      continue;
    }
    if (build.match === match) {
      return build;
    }
  }
}
export async function prepareBuild(input: {
  root: string;
  goal: string;
  originals: readonly string[];
  models: Build["models"];
  home?: string;
}): Promise<Build> {
  const { root } = input;
  if (!(input.goal.trim() && input.originals.length)) {
    throw new Error("Supply a goal and one or more local source paths.");
  }
  // Refuse a root by its supplied name before canonicalizing resume identity.
  // archiveSources also validates roots before it copies.
  const existing = await findBuild(root, input.goal, input.originals);
  if (existing) {
    return existing;
  }
  const originals = await originalPaths(input.originals);
  const match = sha256(JSON.stringify([input.goal.trim(), originals]));
  const { sources, pdfs } = await archiveSources(root, input.originals, {
    ...(input.home ? { home: input.home } : {}),
  });
  const slug =
    input.goal
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-|-$/gu, "")
      .slice(0, 64)
      .replace(TRAILING_DASH, "") || "course";
  const course = `${slug}-${randomBytes(4).toString("hex")}`;
  const build: Build = {
    calls: [],
    course,
    createdAt: new Date().toISOString(),
    goal: input.goal,
    match,
    models: input.models,
    opened: [],
    originals,
    reads: [],
    round: 0,
    searches: [],
    sources,
    stage: "copied",
    units: sources.flatMap((source) => unitsFor(source, pdfs)),
    version: 1,
  };
  await writeJson(buildPath(root, course), BuildSchema, build);
  return build;
}
export interface AdvanceResult {
  build: Build;
  code: number;
  message: string;
}
async function answeredStop(
  root: string,
  build: Build,
  stopPath: string
): Promise<string | AdvanceResult> {
  if (!build.stopText) {
    throw new Error("Missing saved stop text.");
  }
  const current = await optionalText(stopPath);
  if (current === undefined) {
    await atomicWrite(stopPath, build.stopText);
    return {
      build,
      code: 1,
      message: `Restored missing stop file: ${stopPath}. Answer every section before continuing.`,
    };
  }
  if (!current.includes(`<!-- round:${build.round} -->`)) {
    const historical =
      build.round > 1
        ? await optionalText(
            join(root, "courses", build.course, `stop-${build.round - 1}.md`)
          )
        : undefined;
    if (historical !== current) {
      throw new Error(
        "Stop file revision marker differs from build.json. Keep your edits and restore the saved marker before continuing."
      );
    }
    await atomicWrite(stopPath, build.stopText);
    return {
      build,
      code: 1,
      message: `Published the saved stop revision. Read and answer ${stopPath}`,
    };
  }
  const withoutAnswers = (text: string) =>
    text.replace(/^Answer:[^\n]*/gmu, "Answer:");
  if (withoutAnswers(current) !== withoutAnswers(build.stopText)) {
    throw new Error(
      "Only edit Answer: lines in stop.md; the proposal text no longer matches the saved plan."
    );
  }
  return current;
}

async function publishStop(
  root: string,
  build: Build,
  previous?: Parameters<typeof renderStop>[1]
): Promise<void> {
  const directory = join(root, "courses", build.course);
  if (build.round > 0) {
    await atomicWrite(
      join(directory, `stop-${build.round}.md`),
      await readFile(join(directory, "stop.md"), "utf8")
    );
  }
  build.round += 1;
  build.stage = "stopped";
  build.stopText = renderStop(build, previous);
  await writeJson(buildPath(root, build.course), BuildSchema, build);
  await atomicWrite(join(directory, "stop.md"), build.stopText);
}
async function refreshEstimate(
  root: string,
  build: Build
): Promise<AdvanceResult | undefined> {
  if (!(build.plan && build.stopText && build.estimate)) {
    return;
  }
  const estimate = estimateCost(build, build.plan);
  if (JSON.stringify(estimate) === JSON.stringify(build.estimate)) {
    return;
  }
  const loaded = await answeredStop(
    root,
    build,
    join(root, "courses", build.course, "stop.md")
  );
  if (typeof loaded !== "string") {
    return loaded;
  }
  const sections = stopSections(build);
  const answers = stopAnswers(loaded, sections);
  build.estimate = estimate;
  await publishStop(root, build, {
    answers,
    retainCorrections: true,
    sections,
  });
  return {
    build,
    code: 1,
    message:
      "Cost arithmetic changed. Approve the revised cost estimate in stop.md, then run without --chapter to save approval. No model calls.",
  };
}
function sameModels(
  left: Build["models"] | undefined,
  right: Build["models"]
): boolean {
  return !left || JSON.stringify(left) === JSON.stringify(right);
}
async function pendingStop(
  root: string,
  build: Build,
  models: Build["models"] | undefined,
  previous: NonNullable<Parameters<typeof renderStop>[1]>,
  unanswered: ReturnType<typeof stopSections>
): Promise<AdvanceResult> {
  let message =
    "Unanswered sections: " +
    unanswered.map((section) => section.title).join("; ");
  if (models && !sameModels(models, build.models) && build.plan) {
    build.models = models;
    build.estimate = estimateCost(build, build.plan);
    await publishStop(root, build, { ...previous, retainCorrections: true });
    message = `Model choices changed and the cost was recalculated. ${message}`;
  }
  return {
    build,
    code: 1,
    message: `${message}\n${join(root, "courses", build.course, "stop.md")}`,
  };
}
async function updateCheckerNotice(
  root: string,
  build: Build,
  models = build.models
) {
  const notice = await checkerImageNotice(root, build, models);
  if (notice) {
    build.checkerImageNotice = notice;
  } else {
    Reflect.deleteProperty(build, "checkerImageNotice");
  }
}
export async function advanceBuild(
  input: Parameters<typeof advanceCurrentBuild>[0]
): Promise<AdvanceResult> {
  await updateCheckerNotice(input.root, input.build, input.models);
  return (
    (await refreshEstimate(input.root, input.build)) ??
    advanceCurrentBuild(input)
  );
}
async function advanceCurrentBuild(input: {
  root: string;
  build: Build;
  planning: () => Promise<ModelRuntime>;
  models?: Build["models"];
  web: () => WebClient | null;
  signal?: AbortSignal;
  onActivity?: (line: string) => void;
}): Promise<AdvanceResult> {
  const { build, root } = input;
  const path = buildPath(root, build.course);
  const stopPath = join(root, "courses", build.course, "stop.md");
  const save = () => writeJson(path, BuildSchema, build);
  const approved = () => ({
    build,
    code: 0,
    message: "Plan approved. Use --chapter <n> to build one chapter.",
  });
  if (build.stage === "approved" && sameModels(input.models, build.models)) {
    return approved();
  }
  let previous: Parameters<typeof renderStop>[1];
  let corrections:
    | { section: string; title: string; correction: string }[]
    | undefined;
  if (build.plan && build.stopText) {
    const loaded = await answeredStop(root, build, stopPath);
    if (typeof loaded !== "string") {
      return loaded;
    }
    const current = loaded;
    const sections = stopSections(build);
    const answers = stopAnswers(current, sections);
    const unanswered = sections.filter((section) => !answers.get(section.id));
    if (unanswered.length) {
      return pendingStop(
        root,
        build,
        input.models,
        { answers, sections },
        unanswered
      );
    }
    const corrected = sections.filter(
      (section) => answers.get(section.id)?.toLowerCase() !== "ok"
    );
    previous = { answers, sections };
    const changedModels = !sameModels(input.models, build.models);
    if (changedModels && input.models) {
      build.models = input.models;
    }
    if (changedModels && !corrected.length) {
      build.estimate = estimateCost(build, build.plan);
      await publishStop(root, build, previous);
      return {
        build,
        code: 1,
        message:
          "Model choices changed. Approve the revised cost estimate in " +
          stopPath,
      };
    }
    if (!corrected.length) {
      build.stage = "approved";
      build.approvedPlan = structuredClone(build.plan);
      build.stopText = current;
      await save();
      return approved();
    }
    corrections = corrected.map((section) => ({
      correction: answers.get(section.id) ?? "",
      section: section.id,
      title: section.title,
    }));
  }
  if (!build.plan && input.models) {
    build.models = input.models;
  }
  const web = input.web();
  if (!web) {
    throw new Error(
      "Web research is unavailable: the existing Ketch client could not start."
    );
  }
  const plan = await runOutline({
    ...input,
    runtime: await input.planning(),
    save,
    web,
    ...(corrections ? { corrections } : {}),
  });
  build.plan = plan;
  await updateCheckerNotice(root, build);
  build.estimate = estimateCost(build, plan);
  await publishStop(root, build, previous);
  return { build, code: 0, message: `Plan ready. Read and answer ${stopPath}` };
}
/** The caller holds withBuildLock. A finished chapter JSON is the commit point;
 * a missing page or build index is repaired without repeating model work. */
export async function buildChapter(input: {
  root: string;
  build: Build;
  chapter: number;
  chapters: () => Promise<ModelRuntime>;
  checker: () => Promise<ModelRuntime>;
  again?: boolean;
  models?: Build["models"];
  signal?: AbortSignal;
  onActivity?: (line: string) => void;
}): Promise<AdvanceResult> {
  const { build, root, chapter } = input;
  await updateCheckerNotice(root, build, input.models);
  const repriced = await refreshEstimate(root, build);
  if (repriced) {
    return repriced;
  }
  await assertApproved(root, build);
  if (
    !Number.isSafeInteger(chapter) ||
    chapter < 1 ||
    !build.approvedPlan?.chapters[chapter - 1]
  ) {
    throw new Error(
      `Chapter ${chapter} is not in the approved plan (1–${build.approvedPlan?.chapters.length ?? 0}).`
    );
  }
  return publishChapter(input);
}
export async function assertApproved(
  root: string,
  build: Build
): Promise<void> {
  if (
    build.stage !== "approved" ||
    !build.approvedPlan ||
    !build.plan ||
    !build.stopText
  ) {
    throw new Error(
      "The plan is not approved. Answer every stop section ok and run without --chapter to save approval first."
    );
  }
  const stop = await optionalText(
    join(root, "courses", build.course, "stop.md")
  );
  if (
    stop !== build.stopText ||
    [...stopAnswers(stop, stopSections(build)).values()].some(
      (a) => a.toLowerCase() !== "ok"
    )
  ) {
    throw new Error(
      "The approved stop file has changed or is missing. Restore it or review the plan before building a chapter."
    );
  }
}
async function publishChapter(
  input: Parameters<typeof buildChapter>[0]
): Promise<AdvanceResult> {
  const { build, root, chapter } = input;
  const stop = build.stopText;
  const { plan } = build;
  if (!(stop && plan)) {
    throw new Error("An approved plan and stop are required.");
  }
  const directory = join(root, "courses", build.course, "chapters");
  const path = join(directory, `${chapter}.json`);
  const page = join(directory, `${chapter}.md`);
  const save = () =>
    writeJson(buildPath(root, build.course), BuildSchema, build);
  const record = (run: string) => {
    build.chapters = [
      ...(build.chapters ?? []).filter((c) => c.chapter !== chapter),
      { chapter, run },
    ].sort((a, b) => a.chapter - b.chapter);
  };
  if (!input.again && (await exists(path))) {
    const saved = await readJson(path, ChapterSchema);
    if (saved.chapter !== chapter) {
      throw new Error("Chapter identity differs from its file.");
    }
    await atomicWrite(page, renderChapter(saved, build));
    record(saved.run);
    await save();
    return {
      build,
      code: 0,
      message: `Chapter ${chapter} is already finished. No model calls. Use --again to rebuild.\n${page}`,
    };
  }
  if (!sameModels(input.models, build.models) && input.models) {
    const previous = {
      answers: stopAnswers(stop, stopSections(build)),
      sections: stopSections(build),
    };
    build.models = input.models;
    build.estimate = estimateCost(build, plan);
    await publishStop(root, build, previous);
    return {
      build,
      code: 1,
      message:
        "Model choices changed. Approve the revised cost estimate, then run without --chapter to save approval.",
    };
  }
  const saved = await runChapter({
    ...input,
    chapters: await input.chapters(),
    checker: await input.checker(),
    save,
  });
  await atomicWrite(page, renderChapter(saved, build));
  await writeJson(path, ChapterSchema, saved);
  // The chapter data fingerprint invalidates the saved joining result.
  if (build.skippedChapters) {
    build.skippedChapters = build.skippedChapters.filter(
      (c) => c.chapter !== chapter
    );
  }
  record(saved.run);
  await save();
  return { build, code: 0, message: `Chapter ${chapter} built.\n${page}` };
}
async function recoverLock(root: string, path: string): Promise<void> {
  const recoveryPath = join(root, "build.lock-recovery");
  let recovery: Awaited<ReturnType<typeof open>>;
  try {
    recovery = await open(recoveryPath, "wx", 0o600);
  } catch (error) {
    throw new Error(
      `Another course build is running or recovering its lock: ${path}`,
      { cause: error }
    );
  }
  try {
    const pid = Number(await optionalText(path));
    if (!Number.isSafeInteger(pid) || pid < 1) {
      throw new Error(
        `Another course build is running or initializing its lock. If interrupted, inspect ${path}.`
      );
    }
    let stale = false;
    try {
      process.kill(pid, 0);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "ESRCH") {
        stale = true;
      } else if (code !== "EPERM") {
        throw error;
      }
    }
    if (!stale) {
      throw new Error(`Another course build is running (PID ${pid}).`);
    }
    await rm(path, { force: true });
  } finally {
    await recovery.close();
    await rm(recoveryPath, { force: true });
  }
}
/** One writer per learning root. A stale PID lock is recovered on the next command;
 * no model or copy starts while another command owns it. */
export async function withBuildLock<T>(
  root: string,
  action: () => Promise<T>
): Promise<T> {
  await learningRoot(root);
  const path = join(root, "build.lock");
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      throw error;
    }
    // Serialize stale removers and re-read the PID under the recovery claim.
    await recoverLock(root, path);
    return withBuildLock(root, action);
  }
  try {
    await handle.writeFile(String(process.pid));
    return await action();
  } finally {
    await handle.close();
    await rm(path);
  }
}
