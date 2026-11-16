import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  advanceBuild,
  courseModels,
  DEFAULT_MODELS,
  findBuild,
  learningDirectory,
  loadBuild,
  prepareBuild,
  withBuildLock,
} from "@learning-harness/course-builder";
import { sourceDifferences } from "../packages/course-builder/src/archive.ts";
import { createWebClient } from "../packages/web/src/index.ts";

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
  const explicit: Partial<typeof DEFAULT_MODELS> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      i += 1;
      const value = args[i];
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
      explicit[key] = value;
    } else {
      positional.push(arg);
    }
  }
  const [goal, ...sourcePaths] = positional;
  const originals = sourcePaths.map((path) =>
    resolve(process.env.LH_INVOCATION_DIR ?? process.cwd(), path)
  );
  if (!(goal && originals.length)) {
    throw new Error(
      "Usage: just build-course GOAL SOURCE... [--planning provider/model:thinking] [--chapters ...] [--checker ...]"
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
    if (
      existing &&
      Object.keys(explicit).length &&
      JSON.stringify(selected.models) !== JSON.stringify(existing.models)
    ) {
      console.log(
        "Explicit model options change the saved choices; the next proposal will use these choices."
      );
    }
    const build =
      existing ??
      (await prepareBuild({
        goal,
        models: selected.models,
        originals,
        root,
      }));
    // Absent flags reuse saved choices, including for a correction pass.
    const controller = new AbortController();
    const abort = () =>
      controller.abort(new Error("Course build interrupted; rerun to resume."));
    process.once("SIGINT", abort);
    process.once("SIGTERM", abort);
    try {
      console.log(
        `${build.course}: ${build.units.length} units. ${existing ? "Resuming from the saved source copy." : `Source files copied ${build.sources.reduce((sum, source) => sum + source.copied, 0)}, reused ${build.sources.reduce((sum, source) => sum + source.reused, 0)}.`}`
      );
      if (existing) {
        for (const warning of await sourceDifferences(build.sources, root)) {
          console.warn(warning);
        }
      }
      console.log(
        `Files not copied: ${build.sources.reduce((sum, source) => sum + source.skipped.length, 0)}; reasons appear at the end of the stop file.`
      );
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
      return result.code;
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
