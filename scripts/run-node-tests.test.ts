import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { concurrencyFrom, discoverTestFiles } from "./run-node-tests.ts";

const run = promisify(execFile);
const commonJs = /\.c[jt]s$/u;
const tapPass = /^ok \d+ - (?<name>.+)$/gmu;
const failingTest = /fails on purpose/u;
const passingTest = /passes/u;
const script = resolve(import.meta.dirname, "run-node-tests.ts");
const jobsError = /LH_TEST_JOBS must be a positive whole number/u;
/** Records when it starts and ends, so two copies show whether their files ran at once. */
const overlapProbe =
  'import { writeFileSync } from "node:fs";\nimport { test } from "node:test";\nimport { setTimeout as sleep } from "node:timers/promises";\ntest("overlap probe", async () => {\n  const name = process.argv[1].endsWith("a.test.ts") ? "a" : "b";\n  writeFileSync(name + ".start", String(Date.now()));\n  await sleep(400);\n  writeFileSync(name + ".end", String(Date.now()));\n});\n';

test("four test files run at once unless LH_TEST_JOBS names another cap or max", () => {
  assert.equal(concurrencyFrom(undefined), 4);
  assert.equal(concurrencyFrom(""), 4);
  assert.equal(concurrencyFrom("max"), true);
  assert.equal(concurrencyFrom("1"), 1);
  assert.equal(concurrencyFrom("9"), 9);
  for (const bad of ["0", "-1", "2.5", "four", " 3", "MAX"]) {
    assert.throws(() => concurrencyFrom(bad), jobsError, bad);
  }
});

test("LH_TEST_JOBS=1 runs test files one after another", async () => {
  const root = await tree({
    "a.test.ts": overlapProbe,
    "b.test.ts": overlapProbe,
  });
  try {
    await run(process.execPath, [script], {
      cwd: root,
      env: { ...childEnvironment(), LH_TEST_JOBS: "1" },
    });
    const at = async (file: string) =>
      Number(await readFile(join(root, file), "utf8"));
    const aStart = await at("a.start");
    const aEnd = await at("a.end");
    const bStart = await at("b.start");
    const bEnd = await at("b.end");
    assert.ok(
      aEnd <= bStart || bEnd <= aStart,
      `files overlapped: a ${aStart}-${aEnd}, b ${bStart}-${bEnd}`
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

/** The child must not think it runs inside this test file's runner, or run() skips every file. */
function childEnvironment(): NodeJS.ProcessEnv {
  const { NODE_TEST_CONTEXT: _, ...environment } = process.env;
  return environment;
}

async function tree(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "run-node-tests-"));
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

test("fails the run when a test fails and records file durations in the shared Git directory", async () => {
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
        assert.match(error.stdout ?? "", passingTest);
        return true;
      }
    );
    const durations = JSON.parse(
      await readFile(
        join(root, ".git/learning-harness/node-test-durations.json"),
        "utf8"
      )
    );
    assert.deepEqual(Object.keys(durations).sort(), [
      "fail.test.ts",
      "pass.test.ts",
    ]);
  } finally {
    await rm(root, { recursive: true });
  }
});
