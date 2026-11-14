import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  discoverTestFiles,
  orderByDuration,
  readDurations,
} from "./test-node.ts";

const run = promisify(execFile);
const commonJs = /\.c[jt]s$/u;
const tapPass = /^ok \d+ - (?<name>.+)$/gmu;
const failingTest = /fails on purpose/u;
const passingTest = /passes/u;
const script = resolve(import.meta.dirname, "test-node.ts");

/** The child must not think it runs inside this test file's runner, or run() skips every file. */
function childEnvironment(): NodeJS.ProcessEnv {
  const { NODE_TEST_CONTEXT: _, ...environment } = process.env;
  return environment;
}

async function tree(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "test-node-"));
  await Promise.all(
    Object.entries(files).map(async ([file, content]) => {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await writeFile(join(root, file), content);
    })
  );
  return root;
}

/** A one-test file named after its path; .cjs and .cts files must be CommonJS. */
const passing = (name: string): string =>
  `${commonJs.test(name) ? 'const { test } = require("node:test");' : 'import { test } from "node:test";'}\ntest(${JSON.stringify(name)}, () => {});\n`;

test("finds exactly the files node --test finds", async () => {
  const names = [
    "a.test.ts",
    "b-test.mjs",
    "c_test.js",
    "test.ts",
    "test-d.cjs",
    "pkg/test/helper.ts",
    "pkg/test/deep/fixture.mts",
    "pkg/src/e.test.cts",
    "node_modules/m/f.test.ts",
    "pkg/node_modules/g.test.js",
    "pkg/src/plain.ts",
    "pkg/src/notes.test.md",
    "pkg/contest.ts",
    ".hidden/h.test.ts",
    "pkg/.cache/test/i.ts",
  ];
  const root = await tree(
    Object.fromEntries(names.map((name) => [name, passing(name)]))
  );
  try {
    const { stdout } = await run(
      process.execPath,
      ["--test", "--test-reporter=tap"],
      { cwd: root, env: childEnvironment() }
    );
    const ranByNode = [...stdout.matchAll(tapPass)]
      .map((match) => match.groups?.name)
      .sort();
    assert.deepEqual(discoverTestFiles(root), ranByNode);
    assert.deepEqual(ranByNode, [
      "a.test.ts",
      "b-test.mjs",
      "c_test.js",
      "pkg/src/e.test.cts",
      "pkg/test/deep/fixture.mts",
      "pkg/test/helper.ts",
      "test-d.cjs",
      "test.ts",
    ]);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("starts unmeasured files first, then the longest, ties in path order", () => {
  assert.deepEqual(
    orderByDuration(["a", "b", "c", "d", "e"], { a: 5, b: 50, d: 5, x: 99 }),
    ["c", "e", "b", "a", "d"]
  );
});

test("reads missing, malformed or partly invalid durations as no hints", async () => {
  const root = await mkdtemp(join(tmpdir(), "test-node-"));
  try {
    assert.deepEqual(readDurations(join(root, "missing.json")), {});
    await writeFile(join(root, "bad.json"), "{");
    assert.deepEqual(readDurations(join(root, "bad.json")), {});
    await writeFile(join(root, "list.json"), "[3]");
    assert.deepEqual(readDurations(join(root, "list.json")), {});
    await writeFile(
      join(root, "mixed.json"),
      JSON.stringify({ a: 1.5, b: "2", c: null })
    );
    assert.deepEqual(readDurations(join(root, "mixed.json")), { a: 1.5 });
  } finally {
    await rm(root, { recursive: true });
  }
});

test("fails the run on a failing test and records each file's duration in the shared Git directory", async () => {
  const root = await tree({
    "fail.test.ts":
      'import { test } from "node:test";\ntest("fails on purpose", () => { throw new Error("boom"); });\n',
    "pass.test.ts": passing("passes"),
  });
  try {
    await run("git", ["init", "--quiet"], { cwd: root });
    await assert.rejects(
      run(process.execPath, [script], { cwd: root, env: childEnvironment() }),
      (error: { code?: number; stdout?: string }) => {
        assert.equal(error.code, 1);
        assert.match(error.stdout ?? "", failingTest);
        return true;
      }
    );
    const durations = readDurations(
      join(root, ".git/learning-harness/node-test-durations.json")
    );
    assert.deepEqual(Object.keys(durations).sort(), [
      "fail.test.ts",
      "pass.test.ts",
    ]);

    await rm(join(root, "fail.test.ts"));
    const { stdout } = await run(process.execPath, [script], {
      cwd: root,
      env: childEnvironment(),
    });
    assert.match(stdout, passingTest);
    const after = JSON.parse(
      await readFile(
        join(root, ".git/learning-harness/node-test-durations.json"),
        "utf8"
      )
    );
    assert.deepEqual(Object.keys(after), ["pass.test.ts"]);
  } finally {
    await rm(root, { recursive: true });
  }
});
