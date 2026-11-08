import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { fauxAppLaunch, launchFauxApp } from "./faux-app.ts";

const exec = promisify(execFile);
const root = join(import.meta.dirname, "..");
const token = "private-token-not-for-argv";
const environment = {
  ...process.env,
  LH_BASE_URL: "http://127.0.0.1:12345",
  LH_FAUX_PREVIEW_SESSION: "preview-id",
  LH_SWIFT_INTEGRATION: "1",
  LH_TOKEN: token,
};

test("faux app defaults to a new background instance and waits without putting its token in argv", () => {
  const launch = fauxAppLaunch(
    "/An app/LearningHarness.app",
    environment,
    "unique-launch",
    "/private-logs"
  );
  assert.equal(launch.command, "/usr/bin/open");
  assert.deepEqual(launch.args, [
    "-g",
    "-n",
    "-W",
    "/An app/LearningHarness.app",
    "--stdout",
    "/private-logs/stdout.log",
    "--stderr",
    "/private-logs/stderr.log",
    "--env",
    `LH_BASE_URL=${environment.LH_BASE_URL}`,
    "--env",
    "LH_FAUX_PREVIEW_SESSION=preview-id",
    "--env",
    "LH_SWIFT_INTEGRATION=1",
    "--args",
    "unique-launch",
  ]);
  assert.equal(launch.env.LH_TOKEN, token);
  assert.ok(!JSON.stringify(launch.args).includes(token));
  assert.ok(!launch.args.some((arg) => arg.startsWith("LH_TOKEN=")));
});

test("the owner's explicit foreground flag omits only background activation", () => {
  const launch = fauxAppLaunch(
    "App.app",
    { ...environment, LH_FAUX_FOREGROUND: "1" },
    "launch",
    "/private-logs"
  );
  assert.ok(!launch.args.includes("-g"));
  assert.ok(launch.args.includes("-n"));
  assert.ok(launch.args.includes("-W"));
  assert.ok(!JSON.stringify(launch.args).includes(token));
});

async function fixture(t: TestContext, wait: boolean, exitCode = 0) {
  await mkdir(join(root, ".scratch/tmp"), { recursive: true });
  const directory = await mkdtemp(join(root, ".scratch/tmp/faux-launch-test-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const bundle = join(directory, "Probe.app");
  const macos = join(bundle, "Contents/MacOS");
  await mkdir(macos, { recursive: true });
  await writeFile(
    join(bundle, "Contents/Info.plist"),
    `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>probe</string><key>CFBundleIdentifier</key><string>dev.learningharness.faux-launch-test</string><key>CFBundlePackageType</key><string>APPL</string><key>LSBackgroundOnly</key><true/></dict></plist>`
  );
  const logsDirectory = join(directory, "logs");
  await mkdir(logsDirectory);
  const output = join(directory, "output.json");
  const script = join(directory, "probe.mjs");
  await writeFile(
    script,
    `import {writeFileSync} from 'node:fs';
console.log("fixture stdout");
console.error("fixture stderr");
writeFileSync(process.env.LH_TEST_OUTPUT, JSON.stringify({pid:process.pid,argv:process.argv,token:process.env.LH_TOKEN,baseURL:process.env.LH_BASE_URL,preview:process.env.LH_FAUX_PREVIEW_SESSION}));
${wait ? "setInterval(() => {}, 1000);" : `process.exit(${exitCode});`}
`
  );
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  await writeFile(
    join(macos, "probe"),
    `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} "$@"\n`,
    { mode: 0o700 }
  );
  const cancel = new AbortController();
  t.after(() => cancel.abort());
  return {
    bundle,
    cancel,
    env: { ...environment, LH_TEST_OUTPUT: output },
    logsDirectory,
    output,
    script,
  };
}

async function report(path: string): Promise<{
  pid: number;
  argv: string[];
  token: string;
  baseURL: string;
  preview: string;
}> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: Wait for this background process to publish its startup report.
      return JSON.parse(await readFile(path, "utf8"));
    } catch {
      await delay(25);
    }
  }
  throw new Error("Background app did not report startup.");
}

test("open inherits the token privately and app exit ends the wait", {
  skip: process.platform !== "darwin",
  timeout: 20_000,
}, async (t) => {
  const f = await fixture(t, false);
  let logsDirectory = "";
  t.mock.method(console, "log", (line: string) => {
    logsDirectory = line.replace("Faux app logs: ", "");
  });
  t.after(async () => {
    if (logsDirectory) {
      await rm(logsDirectory, { force: true, recursive: true });
    }
  });
  const done = launchFauxApp(f.bundle, f.env, f.cancel.signal, f.logsDirectory);
  assert.equal(await done, 0);
  assert.equal(logsDirectory, f.logsDirectory);
  const app = await report(f.output);
  assert.equal(app.token, token);
  assert.equal(app.baseURL, environment.LH_BASE_URL);
  assert.equal(app.preview, "preview-id");
  assert.ok(!JSON.stringify(app.argv).includes(token));
  assert.equal(
    (await readFile(join(logsDirectory, "stdout.log"), "utf8")).trim(),
    "fixture stdout"
  );
  assert.equal(
    (await readFile(join(logsDirectory, "stderr.log"), "utf8")).trim(),
    "fixture stderr"
  );
});

test("stopping the launcher stops only its new app, and token stays out of running argv", {
  skip: process.platform !== "darwin",
  timeout: 20_000,
}, async (t) => {
  const f = await fixture(t, true);
  const done = launchFauxApp(f.bundle, f.env, f.cancel.signal, f.logsDirectory);
  const app = await report(f.output);
  const { stdout } = await exec("/bin/ps", ["-ww", "-axo", "pid=,command="]);
  assert.ok(!stdout.includes(token));
  f.cancel.abort();
  assert.equal(await done, 130);
  assert.throws(() => process.kill(app.pid, 0), { code: "ESRCH" });
});

test("cancellation during app startup still stops the launched app", {
  skip: process.platform !== "darwin",
  timeout: 20_000,
}, async (t) => {
  const f = await fixture(t, true);
  const done = launchFauxApp(f.bundle, f.env, f.cancel.signal, f.logsDirectory);
  f.cancel.abort();
  assert.equal(await done, 130);
  await assert.rejects(exec("/usr/bin/pgrep", ["-f", f.script]), { code: 1 });
});

test("stopping one launcher leaves an existing instance of the same bundle running", {
  skip: process.platform !== "darwin",
  timeout: 20_000,
}, async (t) => {
  const f = await fixture(t, true);
  const other = new AbortController();
  t.after(() => other.abort());
  const otherOutput = `${f.output}.other`;
  await mkdir(join(f.logsDirectory, "other"));
  const otherDone = launchFauxApp(
    f.bundle,
    { ...f.env, LH_TEST_OUTPUT: otherOutput },
    other.signal,
    join(f.logsDirectory, "other")
  );
  const survivor = await report(otherOutput);
  const done = launchFauxApp(f.bundle, f.env, f.cancel.signal, f.logsDirectory);
  const app = await report(f.output);
  f.cancel.abort();
  assert.equal(await done, 130);
  assert.throws(() => process.kill(app.pid, 0), { code: "ESRCH" });
  assert.doesNotThrow(() => process.kill(survivor.pid, 0));
  other.abort();
  assert.equal(await otherDone, 130);
});

test("open status cannot distinguish an app's nonzero exit from a clean quit", {
  skip: process.platform !== "darwin",
  timeout: 20_000,
}, async (t) => {
  const f = await fixture(t, false, 23);
  assert.equal(
    await launchFauxApp(f.bundle, f.env, f.cancel.signal, f.logsDirectory),
    0
  );
  await report(f.output);
});
