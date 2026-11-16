import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  advanceBuild,
  buildAll,
  buildChapter,
  courseModels,
  DEFAULT_MODELS,
  findBuild,
  learningDirectory,
  loadBuild,
  prepareBuild,
  withBuildLock,
  writeReview,
} from "@learning-harness/course-builder";
import { sourceDifferences } from "../packages/course-builder/src/archive.ts";
import { createWebClient } from "../packages/web/src/index.ts";

const CHAPTER_NUMBER = /^[1-9][0-9]*$/u;
function modelOption(
  key: string,
  value: string | undefined
): { key: keyof typeof DEFAULT_MODELS; value: string } {
  if (
    !(
      (key === "planning" || key === "chapters" || key === "checker") &&
      value
    ) ||
    value.startsWith("--")
  ) {
    throw new Error(
      "Use --planning, --chapters or --checker provider/model:thinking."
    );
  }
  return { key, value };
}
function chapterNumber(value: string | undefined, flag: string): number {
  if (
    !(
      value &&
      CHAPTER_NUMBER.test(value) &&
      Number.isSafeInteger(Number(value))
    )
  ) {
    throw new Error(`Use ${flag} with a positive chapter number.`);
  }
  return Number(value);
}
function parseOptions(args: readonly string[]) {
  const explicit: Partial<typeof DEFAULT_MODELS> = {};
  const positional: string[] = [];
  let chapter: number | undefined;
  let again = false;
  let end = false;
  let skipChapter: number | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--end") {
      end = true;
    } else if (arg === "--skip-chapter") {
      i += 1;
      skipChapter = chapterNumber(args[i], "--skip-chapter");
    } else if (arg === "--again") {
      again = true;
    } else if (arg === "--chapter") {
      i += 1;
      chapter = chapterNumber(args[i], "--chapter");
    } else if (arg.startsWith("--")) {
      i += 1;
      const { key, value } = modelOption(arg.slice(2), args[i]);
      explicit[key] = value;
    } else {
      positional.push(arg);
    }
  }
  if (again && chapter === undefined) {
    throw new Error("--again requires --chapter <n>.");
  }
  if (chapter !== undefined && (end || skipChapter !== undefined)) {
    throw new Error(
      "--chapter cannot be combined with --end or --skip-chapter."
    );
  }
  return { again, chapter, end, explicit, positional, skipChapter };
}
async function printBuildStart(
  build: Awaited<ReturnType<typeof loadBuild>>,
  root: string,
  existing: boolean
) {
  console.log(
    `${build.course}: ${build.units.length} units. ${existing ? "Resuming from the saved source copy." : `Source files copied ${build.sources.reduce((sum, s) => sum + s.copied, 0)}, reused ${build.sources.reduce((sum, s) => sum + s.reused, 0)}.`}`
  );
  if (existing) {
    for (const warning of await sourceDifferences(build.sources, root)) {
      console.warn(warning);
    }
  }
  console.log(
    `Files not copied: ${build.sources.reduce((sum, s) => sum + s.skipped.length, 0)}; reasons appear at the end of the stop file.`
  );
}
function printCheckerNotice(build: Awaited<ReturnType<typeof loadBuild>>) {
  if (build.checkerImageNotice) {
    console.warn(build.checkerImageNotice);
  }
}
export async function buildCourseCommand(
  args: readonly string[]
): Promise<number> {
  const root = learningDirectory();
  if (args[0] === "status") {
    if (args.length !== 2 || !args[1]) {
      throw new Error("Usage: just build-course status <course>");
    }
    const build = await loadBuild(root, args[1]);
    console.log(
      `${build.course}: ${build.stage}; ${build.units.length} units; ${build.calls.length} model calls; approval round ${build.round}`
    );
    return 0;
  }
  if (args[0] === "review") {
    if (
      !args[1] ||
      (args.length !== 2 &&
        !(args.length === 4 && args[2] === "--seed" && args[3]))
    ) {
      throw new Error(
        "Usage: just build-course review <course> [--seed <seed>]"
      );
    }
    const [, course] = args;
    return withBuildLock(root, async () => {
      const build = await loadBuild(root, course);
      const review = await writeReview(root, build, args[3]);
      console.log(`Review seed: ${review.seed}\n${review.path}`);
      return 0;
    });
  }
  const { again, chapter, end, skipChapter, explicit, positional } =
    parseOptions(args);
  const [goal, ...sourcePaths] = positional;
  const originals = sourcePaths.map((path) =>
    resolve(process.env.LH_INVOCATION_DIR ?? process.cwd(), path)
  );
  if (!(goal && originals.length)) {
    throw new Error(
      "Usage: just build-course GOAL SOURCE... [--planning provider/model:thinking] [--chapters ...] [--checker ...] [--chapter <n> [--again] | --skip-chapter <n> | --end]"
    );
  }
  return await withBuildLock(root, async () => {
    const existing = await findBuild(root, goal, originals);
    const savedOptions = existing
      ? Object.fromEntries(
          Object.entries(existing.models).map(([role, model]) => [
            role,
            `${model.selection.provider}/${model.selection.id}:${model.selection.thinking}`,
          ])
        )
      : {};
    const selected = await courseModels({
      ...DEFAULT_MODELS,
      ...savedOptions,
      ...explicit,
    });
    const build =
      existing ??
      (await prepareBuild({
        goal,
        models: selected.models,
        originals,
        root,
      }));
    if (
      Object.keys(explicit).length &&
      JSON.stringify(selected.models) !== JSON.stringify(build.models)
    ) {
      console.log(
        "Explicit model options change the saved choices; the next proposal will use these choices."
      );
    }
    // Absent flags reuse saved choices, including for a correction pass.
    const controller = new AbortController();
    const abort = () =>
      controller.abort(new Error("Course build interrupted; rerun to resume."));
    process.once("SIGINT", abort);
    process.once("SIGTERM", abort);
    try {
      await printBuildStart(build, root, Boolean(existing));
      if (chapter !== undefined) {
        const result = await buildChapter({
          again,
          build,
          chapter,
          chapters: selected.chapters,
          checker: selected.checker,
          models: selected.models,
          onActivity: (line) => console.log(line),
          root,
          signal: controller.signal,
        });
        console.log(result.message);
        printCheckerNotice(build);
        return result.code;
      }
      const result = await advanceBuild({
        build,
        models: selected.models,
        onActivity: (line) => console.log(line),
        planning: selected.planning,
        root,
        signal: controller.signal,
        web: createWebClient,
      });
      console.log(result.message);
      printCheckerNotice(build);
      if (result.code !== 0 || build.stage !== "approved") {
        return result.code;
      }
      const finished = await buildAll({
        build,
        chapters: selected.chapters,
        checker: selected.checker,
        models: selected.models,
        planning: selected.planning,
        root,
        ...(end ? { end } : {}),
        ...(skipChapter === undefined ? {} : { skipChapter }),
        onActivity: (line) => console.log(line),
        signal: controller.signal,
      });
      console.log(finished.message);
      return finished.code;
    } finally {
      process.removeListener("SIGINT", abort);
      process.removeListener("SIGTERM", abort);
    }
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  buildCourseCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
