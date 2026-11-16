import { randomBytes } from "node:crypto";
import { open, readdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ModelRuntime } from "@learning-harness/models";
import type { WebClient } from "@learning-harness/web";
import { archiveSources } from "./archive.ts";
import { estimateCost } from "./cost.ts";
import { runOutline } from "./outline.ts";
import { type Build, BuildSchema, SourceSchema } from "./schema.ts";
import { renderStop, stopAnswers, stopSections } from "./stop.ts";
import {
  atomicWrite,
  optionalText,
  privateDirectory,
  readJson,
  sha256,
  writeJson,
} from "./storage.ts";
import { unitsFor } from "./units.ts";

// biome-ignore lint/performance/noBarrelFile: public package boundary for command and test callers.
export { courseModels, DEFAULT_MODELS } from "./models.ts";
export type { Build } from "./schema.ts";
export { learningDirectory } from "./storage.ts";

const TRAILING_DASH = /-$/u;
const COURSE_ID = /^[a-z0-9][a-z0-9-]*-[a-f0-9]{8}$/u;
export function buildPath(root: string, course: string): string {
  if (!COURSE_ID.test(course)) {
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
export async function prepareBuild(input: {
  root: string;
  goal: string;
  originals: readonly string[];
  models: Build["models"];
  appPdfDirectory?: string;
  home?: string;
}): Promise<Build> {
  const { root } = input;
  if (!(input.goal.trim() && input.originals.length)) {
    throw new Error("Supply a goal and one or more local source paths.");
  }
  const originals = [
    ...new Set(input.originals.map((path) => resolve(path))),
  ].sort();
  const match = sha256(JSON.stringify([input.goal.trim(), originals]));
  await privateDirectory(root);
  await privateDirectory(join(root, "courses"));
  for (const course of (await readdir(join(root, "courses"))).sort()) {
    if (!COURSE_ID.test(course)) {
      continue;
    }
    const build = await loadBuild(root, course);
    if (build.match === match) {
      return build;
    }
  }
  const { sources, pdfs } = await archiveSources(root, originals, {
    ...(input.appPdfDirectory
      ? { appPdfDirectory: input.appPdfDirectory }
      : {}),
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
export async function advanceBuild(input: {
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
    message: "Plan approved. Building chapters is not built yet.",
  });
  if (build.stage === "approved") {
    return approved();
  }
  let previous: Parameters<typeof renderStop>[1];
  let corrections: string | undefined;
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
      return {
        build,
        code: 1,
        message:
          "Unanswered sections: " +
          unanswered.map((section) => section.title).join("; ") +
          "\n" +
          stopPath,
      };
    }
    const corrected = sections.filter(
      (section) => answers.get(section.id)?.toLowerCase() !== "ok"
    );
    previous = { answers, sections };
    const changedModels =
      input.models &&
      JSON.stringify(input.models) !== JSON.stringify(build.models);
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
    corrections = corrected
      .map((section) => `${section.title}: ${answers.get(section.id)}`)
      .join("\n");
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
  build.estimate = estimateCost(build, plan);
  await publishStop(root, build, previous);
  return { build, code: 0, message: `Plan ready. Read and answer ${stopPath}` };
}
/** One writer per learning root. A stale PID lock is recovered on the next command;
 * no model or copy starts while another command owns it. */
export async function withBuildLock<T>(
  root: string,
  action: () => Promise<T>
): Promise<T> {
  await privateDirectory(root);
  const path = join(root, "build.lock");
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      throw error;
    }
    const pid = Number(await readFile(path, "utf8"));
    if (!Number.isSafeInteger(pid) || pid < 1) {
      throw new Error(`Build lock is invalid; inspect ${path}`, {
        cause: error,
      });
    }
    try {
      process.kill(pid, 0);
    } catch (probe) {
      if ((probe as NodeJS.ErrnoException).code === "ESRCH") {
        await rm(path);
        return withBuildLock(root, action);
      }
      throw probe;
    }
    throw new Error(`Another course build is running (PID ${pid}).`, {
      cause: error,
    });
  }
  try {
    await handle.writeFile(String(process.pid));
    return await action();
  } finally {
    await handle.close();
    await rm(path);
  }
}
