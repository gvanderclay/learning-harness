import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { check } from "./check-receipt.ts";

const run = promisify(execFile);
const versions = async (): Promise<Record<string, string>> => ({
  node: "fixture-node",
  pnpm: "fixture-pnpm",
  swift: "fixture-swift",
  xcodebuild: "fixture-xcode",
});
const receipt = (root: string): string =>
  join(root, ".git/learning-harness/check-receipt.json");
const turnFile = ".git/learning-harness/check.lock";

async function put(root: string, file: string, content: string): Promise<void> {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), content);
}

/** No sessions are started here; like the sibling runner/lock tests this uses a disposable Git repo. */
async function repository(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "check-receipt-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  await run("git", ["init", "--quiet", root]);
  await Promise.all(
    [
      "source.ts",
      "docs/spec.md",
      "packages/phases/prompts/teacher/20-teaching.md",
      ".agents/skills/example/SKILL.md",
      "AGENTS.md",
    ].map((file) => put(root, file, "original"))
  );
  await run("git", ["add", "."], { cwd: root });
  await run(
    "git",
    [
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--quiet",
      "-m",
      "init",
    ],
    { cwd: root }
  );
  return root;
}

test("allowlisted doc bytes may differ, but source, new files, prompts, skills and policy invalidate success", async (t) => {
  const root = await repository(t);
  let runs = 0;
  const options = {
    cwd: root,
    stages: () => {
      runs += 1;
      return Promise.resolve(0);
    },
    versions,
  };
  assert.equal(await check(options), 0);
  await put(root, "docs/spec.md", "explanation changed");
  assert.equal(await check({ ...options, status: true }), 0);
  assert.equal(await check(options), 0);
  assert.equal(runs, 1, "covered inputs must not start stages");
  const saved = await readFile(receipt(root), "utf8");
  for (const file of [
    "source.ts",
    "new-untracked.test.ts",
    "packages/phases/prompts/teacher/20-teaching.md",
    ".agents/skills/example/SKILL.md",
    "AGENTS.md",
    "docs/not-yet-reviewed.md",
  ]) {
    const existed = existsSync(join(root, file));
    // biome-ignore lint/performance/noAwaitInLoops: Each mutation must be checked and restored before the next.
    await put(root, file, "changed");
    assert.equal(await check({ ...options, status: true }), 1, file);
    assert.equal(
      await readFile(receipt(root), "utf8"),
      saved,
      "status is read-only"
    );
    if (existed) {
      await put(root, file, "original");
    } else {
      await rm(join(root, file));
    }
  }
  await rm(join(root, "source.ts"));
  assert.equal(
    await check({ ...options, status: true }),
    1,
    "tracked deletion"
  );
});

test("tool-version changes invalidate a receipt", async (t) => {
  const root = await repository(t);
  assert.equal(await check({ cwd: root, stages: async () => 0, versions }), 0);
  assert.equal(
    await check({
      cwd: root,
      status: true,
      versions: async () => ({ ...(await versions()), swift: "new-swift" }),
    }),
    1
  );
});

test("a mid-run source edit cannot receive a receipt", async (t) => {
  const root = await repository(t);
  assert.equal(
    await check({
      cwd: root,
      stages: async () => {
        await put(root, "source.ts", "edited during stages");
        return 0;
      },
      versions,
    }),
    1
  );
  assert.equal(existsSync(receipt(root)), false);
});

test("a failed forced run deletes prior success and writes no receipt", async (t) => {
  const root = await repository(t);
  const options = { cwd: root, stages: async () => 0, versions };
  assert.equal(await check(options), 0);
  assert.equal(
    await check({ ...options, force: true, stages: async () => 7 }),
    7
  );
  assert.equal(existsSync(receipt(root)), false);
});

test("unclassifiable inputs cannot reuse or create a success receipt", async (t) => {
  const root = await repository(t);
  const options = { cwd: root, stages: async () => 0, versions };
  assert.equal(await check(options), 0);
  // A broken link must not become the same 'missing' state as a tracked deletion.
  await rm(join(root, "source.ts"));
  await symlink("missing-target", join(root, "source.ts"));
  assert.equal(await check({ ...options, status: true }), 1);
  assert.equal(await check(options), 1);
  assert.equal(existsSync(receipt(root)), false);
});

test("cancellation cannot preserve old success or publish a receipt", {
  timeout: 10_000,
}, async (t) => {
  const root = await repository(t);
  assert.equal(await check({ cwd: root, stages: async () => 0, versions }), 0);
  const executable = join(root, ".git/bin/just");
  await put(root, ".git/bin/just", "#!/bin/sh\necho ready\nexec sleep 600\n");
  await chmod(executable, 0o700);
  const driver = join(root, ".git/receipt-driver.mjs");
  await writeFile(
    driver,
    `import { check } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "check-receipt.ts")).href)};
process.exitCode = await check({cwd: ${JSON.stringify(root)}, force: true, versions: () => Promise.resolve({node: "fixture"})});`
  );
  const child = spawn(process.execPath, [driver], {
    cwd: root,
    env: {
      ...process.env,
      PATH: `${dirname(executable)}:${process.env.PATH ?? ""}`,
    },
  });
  t.after(() => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
    }
  });
  const exited = once(child, "close");
  const [output] = await once(child.stdout, "data");
  assert.equal(output.toString(), "ready\n");
  child.kill("SIGTERM");
  const [code] = await exited;
  assert.equal(code, 1);
  assert.equal(existsSync(receipt(root)), false);
});

test("linked worktrees cannot reuse another tree's success receipt", async (t) => {
  const root = await repository(t);
  assert.equal(await check({ cwd: root, stages: async () => 0, versions }), 0);
  const linked = join(root, "linked");
  await run("git", ["worktree", "add", "--quiet", "-b", "linked", linked], {
    cwd: root,
  });
  assert.equal(await check({ cwd: linked, status: true, versions }), 1);
  assert.equal(
    await check({ cwd: linked, stages: async () => 0, versions }),
    0
  );
  const { stdout } = await run("git", ["rev-parse", "--git-dir"], {
    cwd: linked,
  });
  assert.equal(
    existsSync(join(stdout.trim(), "learning-harness/check-receipt.json")),
    true
  );
});

test("a second check waits for the first, even from another worktree", async (t) => {
  const root = await repository(t);
  // Outside the repository: a nested worktree would be an unclassifiable input of the first tree.
  const linked = await mkdtemp(join(tmpdir(), "check-receipt-linked-"));
  t.after(() => rm(linked, { force: true, recursive: true }));
  await run("git", ["worktree", "add", "--quiet", "-b", "linked", linked], {
    cwd: root,
  });
  const order: string[] = [];
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const first = check({
    cwd: root,
    stages: async () => {
      order.push("first starts");
      started.resolve();
      await finish.promise;
      order.push("first ends");
      return 0;
    },
    versions,
    waitMs: 10,
  });
  await started.promise;
  const second = check({
    cwd: linked,
    stages: () => {
      order.push("second starts");
      return Promise.resolve(0);
    },
    versions,
    waitMs: 10,
  });
  await sleep(150);
  assert.deepEqual(order, ["first starts"], "the second gate must not start");
  finish.resolve();
  assert.deepEqual(await Promise.all([first, second]), [0, 0]);
  assert.deepEqual(order, ["first starts", "first ends", "second starts"]);
  assert.equal(existsSync(join(root, turnFile)), false);
});

test("a turn left by a process that has exited does not block a check", async (t) => {
  const root = await repository(t);
  const child = spawn(process.execPath, ["--version"], { stdio: "ignore" });
  await once(child, "close");
  await put(
    root,
    turnFile,
    JSON.stringify({
      pid: child.pid,
      root,
      started: new Date().toISOString(),
      token: "left behind",
    })
  );
  assert.equal(
    await check({ cwd: root, stages: async () => 0, versions, waitMs: 10 }),
    0
  );
  assert.equal(existsSync(join(root, turnFile)), false);
});
