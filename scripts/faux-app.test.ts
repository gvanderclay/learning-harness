import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import {
  createFauxCore,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { serve } from "@learning-harness/server";
import { learningRoot } from "@learning-harness/storage";
import type {
  CommandWire,
  CourseLessonWire,
  SnapshotWire,
} from "../packages/contract/src/index.ts";
import {
  promptsDirectory,
  settled,
  startSessions,
} from "../packages/server/test/support.ts";
import {
  copyCourseFixture,
  fauxAppLaunch,
  fauxAppReopenMs,
  fauxAppStartupMs,
  fauxFolders,
  launchFauxApp,
  reopenFauxApp,
} from "./faux-app.ts";
import {
  courseAttemptResponse,
  courseQuestion,
  courseStages,
} from "./fixtures/course-attempt.ts";
import {
  courseFixtureDirectory,
  courseFixtureId,
} from "./fixtures/course-fixture.ts";

const exec = promisify(execFile);
const root = join(import.meta.dirname, "..");
const token = "private-token-not-for-argv";
const whitespace = /\s+/u;
const windowLaunchError = /Could not open the background faux app window/u;
const notLaunchedError = /The faux app did not finish launching/u;
const outsideScratch = /inside this checkout/u;
const frontPID = /\bpid = (?<pid>\d+)/u;
const partialLimits = /unmeasured|limits/iu;
const reusedReceipt = /receipt was already used/iu;
const environment = {
  ...process.env,
  LH_BASE_URL: "http://127.0.0.1:12345",
  LH_FAUX_PREVIEW_SESSION: "preview-id",
  LH_SWIFT_INTEGRATION: "1",
  LH_TOKEN: token,
};

// Opt in after app-build: this orders a real native window in the background.
test("reopen creates a background window without saved restoration state or activation", {
  skip: process.platform !== "darwin" || !process.env.LH_TEST_APP_BUNDLE,
  timeout: 30_000,
}, async (t) => {
  const f = await fixture(t, true);
  const bundle = process.env.LH_TEST_APP_BUNDLE;
  assert.ok(bundle);
  let marker = "";
  const front = async () =>
    (await exec("/usr/bin/lsappinfo", ["front"])).stdout.trim();
  const before = await front();
  const done = launchFauxApp(
    bundle,
    environment,
    f.cancel.signal,
    f.logsDirectory,
    (path, env, launchMarker, logs) => {
      marker = launchMarker;
      const launch = fauxAppLaunch(path, env, launchMarker, logs);
      return {
        ...launch,
        args: [...launch.args, "-ApplePersistenceIgnoreState", "YES"],
      };
    }
  );
  // The cleanup hook awaits this result; also observe failures while polling windows.
  done.catch(() => undefined);
  t.after(async () => {
    f.cancel.abort();
    assert.equal(await done, 130);
  });
  let pid: number | undefined;
  const commandPrefix = `${bundle}/Contents/MacOS/LearningHarness ${marker}`;
  const deadline = Date.now() + 10_000;
  while (!pid && Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: LaunchServices creates the process asynchronously.
    const { stdout } = await exec("/bin/ps", ["-axo", "pid=,command="]);
    const row = stdout.split("\n").find((line) => line.includes(commandPrefix));
    pid = row ? Number(row.trim().split(whitespace)[0]) : undefined;
    await delay(25);
  }
  assert.ok(pid, "LaunchServices must create the app process");
  const query = join(f.logsDirectory, "windows.swift");
  await writeFile(
    query,
    `import CoreGraphics
import Foundation
let pid = Int32(CommandLine.arguments[1])!
let windows = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
let owned = windows.filter { ($0[kCGWindowOwnerPID as String] as? Int32) == pid && ($0[kCGWindowLayer as String] as? Int) == 0 }
print(owned.count)
`
  );
  let count = 0;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: Wait for the native scene, checking focus on every poll.
    const { stdout } = await exec("/usr/bin/swift", [query, String(pid)]);
    assert.equal(
      await front(),
      before,
      "Background launch must preserve the frontmost app"
    );
    count = Number(stdout.trim());
    if (count > 0) {
      break;
    }
    await delay(100);
  }
  assert.ok(
    count > 0,
    "Background launch must create a main window without restoration"
  );
  await delay(500);
  assert.equal(
    await front(),
    before,
    "Window creation must not activate the app later"
  );
});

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

// A launched app reports within the launcher's own limits: LaunchServices may take up to
// fauxAppStartupMs to create the process, then reopen may take up to fauxAppReopenMs. Waiting
// on `launcher` also fails fast with its outcome; before, the cleanup's abort made a failed
// launcher return 130 and hid it. Tests that wait for two launches allow for two such reports.
const reportMs = fauxAppStartupMs + fauxAppReopenMs + 2000;

async function report(
  path: string,
  launcher?: Promise<number>
): Promise<{
  pid: number;
  argv: string[];
  token: string;
  baseURL: string;
  preview: string;
  reopenCount?: number;
}> {
  let ended: { cause?: unknown; status?: number } | undefined;
  launcher?.then(
    (status) => {
      ended = { status };
    },
    (cause: unknown) => {
      ended = { cause };
    }
  );
  const deadline = Date.now() + reportMs;
  while (Date.now() < deadline) {
    const outcome = ended;
    try {
      // biome-ignore lint/performance/noAwaitInLoops: Wait for this background process to publish its startup report.
      return JSON.parse(await readFile(path, "utf8"));
    } catch {
      // Not written yet, or written in part; the launcher's outcome decides below.
    }
    if (outcome !== undefined) {
      throw new Error(
        `The launcher ended (status ${outcome.status ?? "none"}) before its app reported.`,
        { cause: outcome.cause }
      );
    }
    await delay(25);
  }
  throw new Error("Background app did not report startup.");
}

async function nativeFixture(t: TestContext) {
  const f = await fixture(t, true);
  const source = join(f.logsDirectory, "receiver.swift");
  await writeFile(
    source,
    `import AppKit
final class Receiver: NSObject, NSApplicationDelegate {
  var count = 0
  func writeReport() {
    let report: [String: Any] = ["pid": ProcessInfo.processInfo.processIdentifier, "reopenCount": count]
    try! JSONSerialization.data(withJSONObject: report).write(to: URL(fileURLWithPath: ProcessInfo.processInfo.environment["LH_TEST_OUTPUT"]!), options: .atomic)
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    count += 1
    writeReport()
    return false
  }
}
// A launch held open by a file gate: the PID is visible, but AppKit has not started.
if let gate = ProcessInfo.processInfo.environment["LH_TEST_STARTUP_GATE"] {
  let output = ProcessInfo.processInfo.environment["LH_TEST_OUTPUT"]! + ".starting"
  try! JSONSerialization.data(withJSONObject: ["pid": ProcessInfo.processInfo.processIdentifier]).write(to: URL(fileURLWithPath: output), options: .atomic)
  while !FileManager.default.fileExists(atPath: gate) { Thread.sleep(forTimeInterval: 0.02) }
}
let app = NSApplication.shared
let receiver = Receiver()
app.delegate = receiver
if ProcessInfo.processInfo.environment["LH_TEST_REPORT_STARTUP"] == "1" { receiver.writeReport() }
app.run()
`
  );
  await exec("/usr/bin/swiftc", [
    source,
    "-o",
    join(f.bundle, "Contents/MacOS/probe"),
  ]);
  return f;
}

test("background launcher sends reopen to each owned PID without reopening the other instance", {
  skip: process.platform !== "darwin",
  timeout: 90_000,
}, async (t) => {
  const f = await nativeFixture(t);
  const other = new AbortController();
  const otherOutput = `${f.output}.other`;
  const first = launchFauxApp(
    f.bundle,
    f.env,
    f.cancel.signal,
    f.logsDirectory
  );
  let second: Promise<number> | undefined;
  try {
    const original = await report(f.output, first);
    second = launchFauxApp(
      f.bundle,
      { ...f.env, LH_TEST_OUTPUT: otherOutput },
      other.signal,
      f.logsDirectory
    );
    const reopened = await report(otherOutput, second);
    assert.notEqual(reopened.pid, original.pid);
    assert.equal(reopened.reopenCount, 1);
    assert.equal((await report(f.output)).reopenCount, 1);
  } finally {
    f.cancel.abort();
    other.abort();
    assert.equal(await first, 130);
    if (second !== undefined) {
      assert.equal(await second, 130);
    }
  }
});

test("a visible PID is not ready to receive reopen until AppKit finishes launching", {
  skip: process.platform !== "darwin",
  timeout: 60_000,
}, async (t) => {
  const f = await nativeFixture(t);
  const gate = `${f.output}.release`;
  const done = launchFauxApp(
    f.bundle,
    { ...f.env, LH_TEST_STARTUP_GATE: gate },
    f.cancel.signal,
    f.logsDirectory
  );
  try {
    const starting = await report(`${f.output}.starting`, done);
    // The file gate holds startup: this PID cannot finish launching before the rejection,
    // however the machine schedules it. A sender that only needs the PID returns instead.
    await assert.rejects(
      reopenFauxApp(starting.pid, undefined, 100),
      notLaunchedError
    );
    await writeFile(gate, "ready");
    // The launcher's own wait is still running and sends exactly one reopen after launch.
    assert.equal((await report(f.output, done)).reopenCount, 1);
  } finally {
    await writeFile(gate, "ready");
    f.cancel.abort();
    assert.equal(await done, 130);
  }
});

test("the foreground opt-in skips reopening without activating the background-only fixture", {
  skip: process.platform !== "darwin",
  timeout: 60_000,
}, async (t) => {
  const f = await nativeFixture(t);
  const done = launchFauxApp(
    f.bundle,
    {
      ...f.env,
      LH_FAUX_FOREGROUND: "1",
      LH_TEST_REPORT_STARTUP: "1",
    },
    f.cancel.signal,
    f.logsDirectory
  );
  try {
    const app = await report(f.output, done);
    await delay(500);
    assert.equal((await report(f.output)).reopenCount, 0);
    // Ask whether the fixture is in front, not whether the front app changed: the owner may
    // switch between their own apps meanwhile, which once failed this test.
    const front = (await exec("/usr/bin/lsappinfo", ["front"])).stdout.trim();
    const { stdout } = await exec("/usr/bin/lsappinfo", [
      "info",
      "-only",
      "pid",
      front,
    ]);
    const pid = frontPID.exec(stdout)?.groups?.pid;
    assert.ok(pid, `lsappinfo named no front pid: ${stdout}`);
    assert.notEqual(Number(pid), app.pid);
  } finally {
    f.cancel.abort();
    assert.equal(await done, 130);
  }
});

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
  timeout: 60_000,
}, async (t) => {
  const f = await fixture(t, true);
  const done = launchFauxApp(f.bundle, f.env, f.cancel.signal, f.logsDirectory);
  const app = await report(f.output, done);
  const { stdout } = await exec("/bin/ps", ["-ww", "-axo", "pid=,command="]);
  assert.ok(!stdout.includes(token));
  f.cancel.abort();
  assert.equal(await done, 130);
  assert.throws(() => process.kill(app.pid, 0), { code: "ESRCH" });
});

test("a launch that appears after startup timeout and open shutdown is still stopped", {
  skip: process.platform !== "darwin",
  timeout: 40_000,
}, async (t) => {
  const f = await fixture(t, true);
  const scheduler = join(f.logsDirectory, "scheduler.mjs");
  const opener = join(f.logsDirectory, "open.mjs");
  await writeFile(
    scheduler,
    `import {spawn} from 'node:child_process';
import {writeFileSync} from 'node:fs';
setTimeout(() => {
  const app = spawn(process.execPath, [process.env.LH_TEST_SCRIPT, process.env.LH_TEST_MARKER], {env:process.env, detached:true, stdio:'ignore'});
  app.unref();
  writeFileSync(process.env.LH_TEST_OUTPUT + '.late', JSON.stringify({pid:app.pid}));
}, 21000);
`
  );
  await writeFile(
    opener,
    `import {spawn} from 'node:child_process';
import {writeFileSync} from 'node:fs';
const scheduler = spawn(process.execPath, [process.env.LH_TEST_SCHEDULER], {env:process.env, detached:true, stdio:'ignore'});
scheduler.unref();
writeFileSync(process.env.LH_TEST_SCHEDULER_REPORT, JSON.stringify({pid:scheduler.pid}));
setInterval(() => {}, 1000);
`
  );
  let latePID: number | undefined;
  let schedulerPID: number | undefined;
  t.after(() => {
    for (const pid of [latePID, schedulerPID]) {
      if (pid) {
        try {
          process.kill(pid, "SIGKILL");
        } catch (error) {
          assert.equal((error as NodeJS.ErrnoException).code, "ESRCH");
        }
      }
    }
  });
  const failed = assert.rejects(
    launchFauxApp(
      f.bundle,
      f.env,
      f.cancel.signal,
      f.logsDirectory,
      (_bundle, env, marker) => ({
        args: [opener],
        command: process.execPath,
        env: {
          ...env,
          LH_TEST_MARKER: marker,
          LH_TEST_SCHEDULER: scheduler,
          LH_TEST_SCHEDULER_REPORT: `${f.output}.scheduler`,
          LH_TEST_SCRIPT: f.script,
        },
      })
    ),
    windowLaunchError
  );
  schedulerPID = (await report(`${f.output}.scheduler`)).pid;
  await failed;
  latePID = (await report(`${f.output}.late`)).pid;
  const stoppedPID = latePID;
  assert.throws(() => process.kill(stoppedPID, 0), { code: "ESRCH" });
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
  timeout: 90_000,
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
  const survivor = await report(otherOutput, otherDone);
  const done = launchFauxApp(f.bundle, f.env, f.cancel.signal, f.logsDirectory);
  const app = await report(f.output, done);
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

// open -W loses a race with an app that exits before open starts watching it: it prints this
// message and exits 1, though the app has already ended as if open had waited for it.
for (const [name, message, expected] of [
  [
    "an app that exits before open starts waiting is an ordinary app exit",
    "Unable to block on applications (initial call to kevent() failed: No such process)",
    0,
  ],
  [
    "other open failures keep open's status",
    "Unable to block on applications (initial call to kevent() failed: Bad file descriptor)",
    1,
  ],
] as const) {
  test(name, { timeout: 20_000 }, async (t) => {
    const f = await fixture(t, false);
    const opener = join(f.logsDirectory, "open.mjs");
    await writeFile(
      opener,
      `process.stderr.write(${JSON.stringify(`${message}\n`)}); process.exitCode = 1;`
    );
    const written: string[] = [];
    t.mock.method(process.stderr, "write", (chunk: string | Uint8Array) => {
      written.push(String(chunk));
      return true;
    });
    const status = await launchFauxApp(
      f.bundle,
      f.env,
      f.cancel.signal,
      f.logsDirectory,
      () => ({ args: [opener], command: process.execPath, env: f.env })
    );
    t.mock.restoreAll();
    assert.equal(status, expected);
    assert.equal(
      written.join(""),
      `${message}\n`,
      "open's message stays visible"
    );
  });
}

test("faux launches keep their learning folder inside the checkout scratch, never at home", async (t) => {
  await mkdir(join(root, ".scratch/tmp"), { recursive: true });
  const scratch = await realpath(join(root, ".scratch/tmp"));
  const fresh = await fauxFolders({}, scratch);
  t.after(() => rm(fresh.labs, { force: true, recursive: true }));
  t.after(() => rm(fresh.learning, { force: true, recursive: true }));
  for (const path of [fresh.labs, fresh.learning]) {
    assert.ok(path.startsWith(`${scratch}/`), path);
    assert.notEqual(path, join(homedir(), ".learningharness"));
  }
  const reused = join(scratch, `faux-reuse-${randomUUID()}`);
  await mkdir(reused);
  t.after(() => rm(reused, { force: true, recursive: true }));
  const beside = await fauxFolders({ LH_FAUX_LABS: reused }, scratch);
  assert.equal(beside.labs, reused);
  assert.equal(beside.learning, join(scratch, "learning"));
  assert.ok(beside.learning.startsWith(`${scratch}/`));
  await assert.rejects(
    fauxFolders({ LH_FAUX_LABS: root }, scratch),
    outsideScratch
  );
});

test("faux launches copy the invented course into their learning folder", async (t) => {
  await mkdir(join(root, ".scratch/tmp"), { recursive: true });
  const learning = await mkdtemp(join(root, ".scratch/tmp/faux-course-"));
  t.after(() => rm(learning, { force: true, recursive: true }));
  await copyCourseFixture(learning);
  const names = ["course.json", "build.json"];
  const copied = await Promise.all(
    names.map((name) =>
      readFile(join(learning, "courses", courseFixtureId, name), "utf8")
    )
  );
  const source = await Promise.all(
    names.map((name) => readFile(join(courseFixtureDirectory, name), "utf8"))
  );
  assert.deepEqual(copied, source);
});

for (const fault of [
  "none",
  "used-receipt",
  "second-probe",
  "teacher-plan",
  "teacher-check",
] as const) {
  test(`faux course HTTP journey reaches its scripted end with Carry On and ${fault}`, {
    timeout: 30_000,
  }, async (t) => {
    await mkdir(join(root, ".scratch/tmp"), { recursive: true });
    const directory = await mkdtemp(
      join(root, ".scratch/tmp/faux-course-journey-")
    );
    t.after(() => rm(directory, { force: true, recursive: true }));
    const learning = join(directory, "learning");
    const labs = join(directory, "labs");
    await mkdir(labs);
    await learningRoot(learning);
    await copyCourseFixture(learning);
    const core = createFauxCore({ tokenSize: { max: 32, min: 32 } });
    let injected = false;
    core.setResponses(
      Array.from({ length: 64 }, () => (context) => {
        const response =
          courseAttemptResponse(context) ??
          fauxAssistantMessage(
            JSON.stringify({
              reason: "Supported by the supplied fixture material.",
              support: [1],
              verdict: "accept",
            })
          );
        const call = response.content.find(
          (block) => block.type === "toolCall"
        );
        // Recreate an old saved attempt, including its original o1 mapping and
        // already-used receipt refusal, before retrying with the repaired script.
        if (fault === "used-receipt" && call?.type === "toolCall") {
          if (
            call.name === "probe_question_check" &&
            call.arguments.question === courseQuestion.question
          ) {
            call.arguments.criterionId = "o1";
          }
          if (
            !injected &&
            context.messages.some(
              (message) =>
                message.role === "toolResult" &&
                message.toolName === "probe" &&
                message.isError
            )
          ) {
            injected = true;
            return fauxAssistantMessage("", {
              errorMessage: "Old faux reply failed.",
              stopReason: "error",
            });
          }
          if (
            !injected &&
            call.name === "probe_question_check" &&
            call.arguments.question !== courseQuestion.question
          ) {
            const checked = context.messages.find(
              (message) =>
                message.role === "toolResult" &&
                message.toolName === "probe_question_check" &&
                !message.isError
            );
            assert.ok(checked?.role === "toolResult");
            const { receipt } = checked.details as { receipt: { id: string } };
            return fauxAssistantMessage(
              fauxToolCall("probe", {
                ...courseQuestion,
                supportReceipt: receipt.id,
              }),
              { stopReason: "toolUse" }
            );
          }
        }
        if (
          !injected &&
          call?.type === "toolCall" &&
          ((fault === "second-probe" &&
            call.name === "probe" &&
            call.arguments.correctAnswer === "opposite") ||
            (fault === "teacher-plan" && call.name === "plan_init") ||
            (fault === "teacher-check" &&
              call.name === "quiz" &&
              call.arguments.type === "check"))
        ) {
          injected = true;
          return fauxAssistantMessage("Synthetic interrupted reply.", {
            errorMessage: "Offline course recovery fixture.",
            stopReason: "error",
          });
        }
        return response;
      })
    );
    const config = {
      labsDirectory: labs,
      learningDirectory: learning,
      models: {
        model: core.getModel(),
        stream: core.streamSimple,
        thinking: "off" as const,
      },
      promptsDirectory,
    };
    let sessions = await startSessions(config);
    let server = await serve({ bearerToken: token, sessions });
    t.after(async () => {
      await server.close();
      await sessions.close();
    });
    const headers = { authorization: `Bearer ${token}` };
    const request = async <T>(
      path: string,
      status = 200,
      payload?: unknown
    ): Promise<T> => {
      const response = await fetch(`http://127.0.0.1:${server.port}${path}`, {
        headers: {
          ...headers,
          ...(payload ? { "content-type": "application/json" } : {}),
        },
        ...(payload ? { body: JSON.stringify(payload), method: "POST" } : {}),
      });
      assert.equal(response.status, status, await response.clone().text());
      return (await response.json()) as T;
    };
    const attempt = async () => {
      const path = `/v1/courses/${courseFixtureId}/lessons/c1-l1`;
      const { courseVersion } = await request<CourseLessonWire>(path);
      return request<{ id: Parameters<typeof sessions.open>[0] }>(
        `${path}/attempt`,
        200,
        { courseVersion }
      );
    };
    const { id } = await attempt();
    await settled(sessions, id);
    const view = async () => (await sessions.open(id)).view().record;
    const snapshot = () => request<SnapshotWire>(`/v1/sessions/${id}`);
    let commandId = 0;
    const send = async (action: CommandWire["action"]) => {
      commandId += 1;
      await request(`/v1/sessions/${id}/commands`, 202, {
        action,
        id: `course-${commandId}`,
      });
      await settled(sessions, id);
      const after = await snapshot();
      if (after.recovery.kind === "reply-failed") {
        assert.ok(injected && fault !== "none", JSON.stringify(await view()));
        commandId += 1;
        await request(`/v1/sessions/${id}/commands`, 202, {
          action: { kind: "continue" },
          id: `retry-${commandId}`,
        });
        await settled(sessions, id);
      }
      assert.equal(
        (await snapshot()).recovery.kind,
        "none",
        JSON.stringify(await view())
      );
    };
    const answer = async (text: string, value: string) => {
      const pending = (await view()).questions.find(
        (q) => q.kind === "pending"
      );
      assert.ok(pending, text);
      assert.equal(pending.entry.face.text, text);
      await send({
        answer: { confidence: 90, kind: "submit", values: [value] },
        kind: "answer",
        question: pending.entry.id,
      });
    };
    const carryOn = async () => {
      const before = await snapshot();
      const calls = core.state.callCount;
      await server.close();
      await sessions.close();
      sessions = await startSessions(config);
      server = await serve({ bearerToken: token, sessions });
      assert.deepEqual(await attempt(), { id });
      assert.deepEqual(await snapshot(), before);
      assert.equal(
        core.state.callCount,
        calls,
        "Carry On reopens without inference or replay"
      );
    };

    await answer("What raises the two tidal bulges?", "gravity");
    await carryOn();
    await answer(
      "Where are the two tidal bulges relative to the Moon?",
      "opposite"
    );
    const finish = (await view()).questions.find((q) => q.kind === "pending");
    assert.ok(finish?.entry.face.kind === "ask");
    assert.deepEqual(
      finish.entry.face.options.map((option) => option.value),
      ["continue", "begin-teaching", "pause"]
    );
    assert.match(finish.entry.face.text, partialLimits);
    await carryOn();
    await answer(finish.entry.face.text, "begin-teaching");
    const planned = await snapshot();
    assert.equal(planned.phase, "plan");
    assert.ok(planned.plan);
    assert.ok(JSON.stringify(planned.history).includes(courseStages.approval));
    await carryOn();
    await send({ kind: "message", text: "This route fits. Begin." });
    await answer(courseStages.prediction, "no");
    assert.ok(
      JSON.stringify((await snapshot()).history).includes(courseStages.teaching)
    );
    await carryOn();
    await answer(courseStages.check, "opposite");
    await carryOn();
    const next = (await view()).questions.find((q) => q.kind === "pending");
    assert.equal(next?.entry.face.text, courseStages.next);
    assert.ok(next);
    await send({
      answer: { kind: "submit", text: "Stop here." },
      kind: "answer",
      question: next.entry.id,
    });
    const final = await snapshot();
    assert.equal(final.phase, "teach");
    assert.ok(JSON.stringify(final.history).includes(courseStages.complete));
    const record = await view();
    assert.equal(record.questions.length, 6);
    assert.ok(!record.questions.some((q) => q.kind === "pending"));
    assert.equal(record.phaseEvents.length, 1);
    assert.equal(record.phaseEvents[0]?.completion?.kind, "partial");
    assert.equal(record.phaseEvents[0]?.completion?.outcomes.length, 2);
    assert.equal(record.teacherHandoff.kind, "consumed");
    const tools = record.entries.flatMap((entry) =>
      entry.kind === "tool" ? [entry.message] : []
    );
    assert.deepEqual(
      tools.filter((tool) => !tool.isError).map((tool) => tool.toolName),
      [
        "probe_prepare",
        "probe_question_check",
        "probe",
        "probe_question_check",
        "probe",
        "probe_finish_choice",
        "probe_done",
        "plan_init",
        "quiz",
        "quiz",
        "ask_user_question",
      ]
    );
    const refused = tools.filter((tool) => tool.isError);
    assert.equal(
      refused.length,
      fault === "used-receipt" ? 1 : 0,
      JSON.stringify(tools)
    );
    if (fault === "used-receipt") {
      assert.match(JSON.stringify(refused), reusedReceipt);
    }
    assert.ok(
      tools.every(
        (tool) => (tool.details as { ok?: boolean } | undefined)?.ok !== false
      ),
      JSON.stringify(tools)
    );
    assert.equal(
      record.entries.filter(
        (entry) =>
          entry.kind === "assistant" && entry.message.stopReason === "error"
      ).length,
      fault === "none" ? 0 : 1
    );
    assert.equal(injected, fault !== "none");
    await carryOn();
  });
}

test("faux capture flag is explicit and defaults off", async () => {
  const { fauxOptions } = await import("./faux-app.ts");
  assert.equal(fauxOptions([]).debugCaptureDirectory, undefined);
  assert.ok(
    fauxOptions(["--debug-capture"]).debugCaptureDirectory?.endsWith(
      "dev.learningharness.app/debug"
    )
  );
  assert.equal(fauxOptions(["--debug-capture", "--test"]).mode, "test");
});
