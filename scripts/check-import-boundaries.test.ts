import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";
import { checkImportBoundaries } from "./check-import-boundaries.ts";

async function fixture({
  source,
  dependencies = { "@learning-harness/b": "workspace:*" },
  extension = "ts",
}: {
  readonly source: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly extension?: string;
}): Promise<string> {
  const temporary = resolve(".scratch/tmp");
  await mkdir(temporary, { recursive: true });
  const root = await mkdtemp(resolve(temporary, "boundaries-"));
  await Promise.all(
    ["a", "b"].map(async (name) => {
      const directory = resolve(root, "packages", name, "src");
      await mkdir(directory, { recursive: true });
      await writeFile(
        resolve(directory, "..", "package.json"),
        JSON.stringify({
          dependencies: name === "a" ? dependencies : {},
          name: `@learning-harness/${name}`,
        })
      );
    })
  );
  await writeFile(
    resolve(root, "packages/a/src", `index.${extension}`),
    source
  );
  return root;
}

test("allows declared package roots, own internals, and external subpaths", async () => {
  const root = await fixture({
    source: `
    import type { B } from "@learning-harness/b";
    import "./private.ts";
    import "@earendil-works/pi-ai/providers/faux";
    const text = 'import "@learning-harness/b/private"';
    // import "@learning-harness/b/private";
  `,
  });
  try {
    assert.deepEqual(await checkImportBoundaries(root), []);
  } finally {
    await rm(root, { recursive: true });
  }
});

const forbidden = [
  {
    reason: "workspace subpath",
    source: 'import "@learning-harness/b/private";',
  },
  {
    reason: "workspace subpath",
    source: 'export * from "@learning-harness/b/src/index.ts";',
  },
  {
    reason: "cross-package path",
    source: 'import type { B } from "../../b/src/index.ts";',
  },
  { reason: "cross-package path", source: 'export * from "../../b";' },
  {
    reason: "workspace subpath",
    source: 'const b = import("@learning-harness/b/private");',
  },
  {
    reason: "workspace subpath",
    source: 'type B = import("@learning-harness/b/private").B;',
  },
  {
    reason: "cross-package path",
    source: 'const b = require("../../b/src/index.ts");',
  },
  {
    reason: "workspace subpath",
    source: 'import b = require("@learning-harness/b/private");',
  },
];

for (const { source, reason } of forbidden) {
  test(`rejects ${source}`, async () => {
    const root = await fixture({ source });
    try {
      const problems = await checkImportBoundaries(root);
      assert.equal(problems.length, 1);
      assert.ok(problems[0]?.includes(reason), problems.join("\n"));
      assert.ok(problems[0]?.startsWith("packages/a/src/index.ts:1:"));
    } finally {
      await rm(root, { recursive: true });
    }
  });
}

test("rejects an undeclared workspace dependency in JavaScript", async () => {
  const root = await fixture({
    dependencies: {},
    extension: "mjs",
    source: 'import "@learning-harness/b";',
  });
  try {
    assert.deepEqual(await checkImportBoundaries(root), [
      'packages/a/src/index.mjs:1: workspace import "@learning-harness/b" is not declared in @learning-harness/a dependencies',
    ]);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("rejects an invalid package manifest at the read boundary", async () => {
  const root = await fixture({ source: "" });
  try {
    await writeFile(
      resolve(root, "packages/a/package.json"),
      JSON.stringify({ dependencies: [], name: 123 })
    );
    await assert.rejects(checkImportBoundaries(root), {
      message: `Invalid workspace package manifest: ${resolve(root, "packages/a/package.json")}`,
    });
  } finally {
    await rm(root, { recursive: true });
  }
});

test("checks the real workspace", async () => {
  assert.deepEqual(await checkImportBoundaries(process.cwd()), []);
});
