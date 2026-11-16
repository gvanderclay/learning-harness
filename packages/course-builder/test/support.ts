import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { JsonObject } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { WebClient } from "@learning-harness/web";
import { prepareBuild } from "../src/index.ts";
import type { Build, Plan, PricedModel } from "../src/schema.ts";

export const call = (name: string, args: JsonObject = {}) =>
  fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
export const finish = (plan: Plan) => call("finish_outline", plan);
const model = (id: string): PricedModel => ({
  input: 2,
  output: 8,
  planBilling: false,
  selection: { id, provider: "faux", thinking: "off" },
});
export const models = {
  chapters: model("writer"),
  checker: model("checker"),
  planning: model("planner"),
};
export const NO_WEB: WebClient = {
  fetch: () =>
    Promise.reject(new Error("Provide an explicit offline page fixture.")),
  search: () =>
    Promise.reject(new Error("Provide an explicit offline search fixture.")),
};
export function webFixture(
  markdown = "# Stage\nPublished description."
): WebClient {
  return {
    fetch: (url) =>
      Promise.resolve({ markdown, title: "Published stages", url }),
    search: () =>
      Promise.resolve([
        {
          description: "A fixture lead.",
          title: "Published stages",
          url: "https://example.org/stages",
        },
      ]),
  };
}
export async function fixture(t: TestContext) {
  const directory = await realpath(
    await mkdtemp(join(tmpdir(), "course-builder-"))
  );
  t.after(() => rm(directory, { force: true, recursive: true }));
  const source = join(directory, "source");
  const root = join(directory, "learning");
  await mkdir(source);
  await writeFile(
    join(source, "README.md"),
    "# Course\n## Core\nRead topic.md.\n"
  );
  await writeFile(
    join(source, "topic.md"),
    "# Topic\nA mechanism and its tradeoff.\n"
  );
  const build = await prepareBuild({
    goal: "Learn a subject",
    home: directory,
    models,
    originals: [source],
    root,
  });
  return { build, directory, root, source };
}
export function planFor(build: Build): Plan {
  const [source] = build.sources;
  assert.ok(source);
  return {
    backbone: {
      path: "README.md",
      reason: "It supplies the source order.",
      source: source.id,
    },
    chapters: [
      { title: "Core concepts", units: build.units.map((unit) => unit.id) },
    ],
    gaps: [],
    leftOut: [],
    level: {
      descriptionSource: "Example Standards Body",
      differences: [],
      milestones: [{ id: "core", name: "Core", sentences: [] }],
      missing: [],
      searched: ["Published stages"],
      sentences: [
        {
          references: [
            {
              heading: "Stage",
              kind: "level-setting-body",
              path: "https://example.org/stages",
              source: "",
            },
          ],
          text: "Perform the published stage.",
        },
      ],
      target: "Published stage",
    },
    pagesToFetch: [],
    reaches: { explanation: "Material reaches Core.", milestone: "core" },
    revisionChanges: [],
    scope: [
      {
        inScope: true,
        part: "Core",
        reason: "Fits the goal.",
        source: source.id,
        units: build.units.map((unit) => unit.id),
      },
    ],
  };
}
