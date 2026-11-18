import assert from "node:assert/strict";
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  CredentialFileStore,
  debugCaptureDirectory,
  faux,
  ModelSettings,
} from "@learning-harness/models";
import { serve } from "@learning-harness/server";
import { Sessions } from "@learning-harness/session";
import { memoryFolders } from "@learning-harness/sources";
import { learningRoot } from "@learning-harness/storage";
import { tinyPdf } from "../packages/pdf-reader/test/helpers/tiny-pdf.ts";
import {
  type GroundedProbeOptions,
  groundedProbeResponse,
  isGroundedProbeRequest,
} from "../packages/session/test/helpers/grounded-probe.ts";
import { scrollPreviewDispatch } from "./faux-dispatch.ts";
import { conversationResponse } from "./faux-practice.ts";
import {
  fauxLaunchMode,
  preparePracticePreview,
  prepareQuestionPreview,
} from "./faux-preview.ts";
import {
  prepareScrollPreview,
  scrollJourneyResponse,
  scrollResponse,
  scrollWebClient,
} from "./faux-scroll.ts";
import { measuredLabSpec } from "./faux-teaching.ts";
import { courseAttemptResponse } from "./fixtures/course-attempt.ts";
import {
  courseFixtureDirectory,
  courseFixtureId,
} from "./fixtures/course-fixture.ts";
import { previewControlPath, writePreviewControl } from "./preview-append.ts";

const execute = promisify(execFile);
const whitespace = /\s+/u;
/** How long the launcher waits for LaunchServices to create the app process. */
export const fauxAppStartupMs = 15_000;
/** How long reopen waits for the app to finish launching once its process exists. */
export const fauxAppLaunchingMs = 15_000;
// The send itself: osascript's startup plus the event's own five-second timeout.
const reopenSendMs = 6000;
/** How long the launcher waits for reopen: the app finishing launching, then the send. */
export const fauxAppReopenMs = fauxAppLaunchingMs + reopenSendMs;
// What open -W prints, before exiting 1, when the app exits before open starts watching it.
const appAlreadyExited =
  /Unable to block on applications \(initial call to kevent\(\) failed: No such process\)/u;

/** `open` inherits its environment; secret values must never become --env arguments. */
export function fauxAppLaunch(
  bundle: string,
  environment: NodeJS.ProcessEnv,
  marker: string,
  logsDirectory: string
) {
  return {
    args: [
      ...(environment.LH_FAUX_FOREGROUND === "1" ? [] : ["-g"]),
      "-n",
      "-W",
      bundle,
      "--stdout",
      join(logsDirectory, "stdout.log"),
      "--stderr",
      join(logsDirectory, "stderr.log"),
      ...[
        "LH_BASE_URL",
        "LH_FAUX_PREVIEW_SESSION",
        "LH_SWIFT_INTEGRATION",
        "LH_SCROLL_TRACE",
      ]
        .filter((key) => environment[key] !== undefined)
        .flatMap((key) => ["--env", `${key}=${environment[key]}`]),
      "--args",
      marker,
    ],
    command: "/usr/bin/open",
    env: environment,
  };
}

/**
 * Reopen only this PID once it has finished launching; never activate it or allow Apple-event
 * interaction. A running PID and an accepted no-reply event do not show the app is ready. Reports
 * went missing while other instances of the same bundle launched concurrently; that a reopen sent
 * before launch finished was lost there is a suspected delivery race, not an observed one.
 */
export async function reopenFauxApp(
  pid: number,
  signal?: AbortSignal,
  launchingMs = fauxAppLaunchingMs
): Promise<void> {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    throw new Error("Invalid faux app PID.");
  }
  await execute(
    "/usr/bin/osascript",
    [
      "-l",
      "JavaScript",
      "-e",
      `ObjC.import("AppKit");
function run(argv) {
  const pid = Number(argv[0]);
  const deadline = Date.now() + Number(argv[1]);
  // The run loop keeps NSRunningApplication's launch state current.
  for (;;) {
    const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
    if (!app.isNil() && app.finishedLaunching) break;
    if (Date.now() > deadline) throw Error("The faux app did not finish launching.");
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.02));
  }
  const target = $.NSAppleEventDescriptor.descriptorWithProcessIdentifier(pid);
  // kCoreEventClass ('aevt'), kAEReopenApplication ('rapp').
  const event = $.NSAppleEventDescriptor.appleEventWithEventClassEventIDTargetDescriptorReturnIDTransactionID(
    0x61657674, 0x72617070, target, -1, 0);
  const error = Ref();
  event.sendEventWithOptionsTimeoutError(
    $.NSAppleEventSendNoReply | $.NSAppleEventSendNeverInteract, 5, error);
  if (!error[0].isNil()) throw Error(ObjC.unwrap(error[0].localizedDescription));
}`,
      String(pid),
      String(launchingMs),
    ],
    { signal, timeout: launchingMs + reopenSendMs }
  );
}

function signalApp(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, signal);
    return true;
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "ESRCH")
    ) {
      throw new Error("Could not stop the faux app.", { cause: error });
    }
    return false;
  }
}

async function fauxAppPIDs(
  marker: string,
  openPID: number | undefined
): Promise<number[]> {
  try {
    const { stdout } = await execute("/usr/bin/pgrep", ["-f", marker]);
    return stdout
      .trim()
      .split(whitespace)
      .map(Number)
      .filter((value) => value !== openPID && value > 0);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === 1)) {
      throw new Error("Could not locate the faux app.", { cause: error });
    }
    return [];
  }
}

async function waitForFauxApp(
  marker: string,
  openPID: number | undefined,
  exited: () => boolean
): Promise<number | undefined> {
  const deadline = Date.now() + fauxAppStartupMs;
  do {
    // biome-ignore lint/performance/noAwaitInLoops: LaunchServices may not have created the app yet.
    const [pid] = await fauxAppPIDs(marker, openPID);
    if (pid || exited()) {
      return pid;
    }
    await delay(25);
  } while (Date.now() < deadline);
  return undefined;
}

async function stopFauxApp(
  pid: number | undefined,
  child: ChildProcess,
  done: Promise<number>
): Promise<void> {
  if (pid) {
    signalApp(pid, "SIGTERM");
  }
  const timer = setTimeout(() => {
    if (pid) {
      signalApp(pid, "SIGKILL");
    }
    child.kill("SIGKILL");
  }, 5000);
  try {
    await done;
    // LaunchServices can release its wait before the app process has been reaped.
    // Keep ownership until the app is gone, even when open itself exited first.
    const stoppedDeadline = Date.now() + 6000;
    while (pid && signalApp(pid, 0)) {
      if (Date.now() >= stoppedDeadline) {
        throw new Error("The faux app did not stop.");
      }
      // biome-ignore lint/performance/noAwaitInLoops: Wait for macOS to reap this app before releasing launcher ownership.
      await delay(25);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function stopLateFauxApps(
  marker: string,
  child: ChildProcess,
  done: Promise<number>
): Promise<void> {
  // LaunchServices can finish a queued launch after its open client has died.
  // Keep looking even though open has exited, and retain ownership while reaping.
  const deadline = Date.now() + 3000;
  do {
    // biome-ignore lint/performance/noAwaitInLoops: Discover late arrivals throughout the bounded shutdown grace period.
    const pids = await fauxAppPIDs(marker, child.pid);
    await Promise.all(pids.map((pid) => stopFauxApp(pid, child, done)));
    await delay(25);
  } while (Date.now() < deadline);
}

/** LaunchServices owns the app, so killing open alone would leave it running. */
export async function launchFauxApp(
  bundle: string,
  environment: NodeJS.ProcessEnv,
  signal: AbortSignal,
  logsDirectory?: string,
  buildLaunch = fauxAppLaunch
): Promise<number> {
  signal.throwIfAborted();
  const marker = `LH-Faux-Launch-${randomUUID()}`;
  const logs =
    logsDirectory ??
    (await mkdtemp(
      join(import.meta.dirname, "../.scratch/tmp/faux-app-logs-")
    ));
  console.log(`Faux app logs: ${logs}`);
  const launch = buildLaunch(bundle, environment, marker, logs);
  // The app's own output goes to the log files; this stderr is open's alone.
  const child = spawn(launch.command, launch.args, {
    env: launch.env,
    stdio: ["inherit", "inherit", "pipe"],
  });
  let openErrors = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
    openErrors += chunk.toString();
  });
  let exited = false;
  const appEnded = new AbortController();
  const done = new Promise<number>((finish) => {
    child.once("error", () => {
      exited = true;
      appEnded.abort();
      finish(1);
    });
    child.once("exit", () => {
      exited = true;
    });
    // After exit, once open's stderr has been read in full.
    child.once("close", (code) => {
      appEnded.abort();
      // An app that exits before open starts waiting loses open's race, not its launch:
      // report it as the exit open would have waited for.
      finish(code === 1 && appAlreadyExited.test(openErrors) ? 0 : (code ?? 1));
    });
  });
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<"aborted">((finish) => {
    onAbort = () => finish("aborted");
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
    }
  });
  try {
    // A unique, nonsecret app argument scopes cleanup to this launch, even if
    // another instance of the same bundle is already running. Never pkill by name.
    const pid = await waitForFauxApp(marker, child.pid, () => exited);
    let reopenError: unknown;
    if (!(exited || signal.aborted) && environment.LH_FAUX_FOREGROUND !== "1") {
      try {
        if (!pid) {
          throw new Error(
            `The faux app did not start within ${fauxAppStartupMs / 1000} seconds.`
          );
        }
        // open -g can suppress the initial scene when there is no window to
        // restore. Reopen creates it without changing the frontmost app.
        // Cancellation stops the wait for a launch that has not finished; the abort result
        // below then takes over. An app that has already exited needs no window: open's
        // status is the result.
        await reopenFauxApp(pid, AbortSignal.any([signal, appEnded.signal]));
      } catch (error) {
        if (!(appEnded.signal.aborted || signal.aborted)) {
          reopenError = error;
        }
      }
    }
    const result = reopenError ? 1 : await Promise.race([done, aborted]);
    if (result === 0) {
      // open -W reports its launch/wait result, not the app's exit status.
      // Without app-side clean-quit IPC, zero also covers crashes and force-quits;
      // backend cleanup still runs, but callers cannot infer a clean app exit.
      return 0;
    }
    await stopFauxApp(pid, child, done);
    if (!pid || reopenError) {
      await stopLateFauxApps(marker, child, done);
    }
    if (signal.aborted) {
      return 130;
    }
    if (reopenError) {
      throw new Error("Could not open the background faux app window.", {
        cause: reopenError,
      });
    }
    return result === "aborted" ? 130 : result;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** Synthetic reference material; the faux launcher grants only this test folder. */
export const cacheGuide =
  "Single-flight collapses concurrent misses into one database read; later readers wait for that read.\n";

export const cacheGuideQuote =
  "Single-flight collapses concurrent misses into one database read";

const probeQuestions = [
  {
    correctAnswer: "many",
    explanation:
      "PRIVATE EXPLANATION: independent readers each reach the database.",
    options: [
      { label: "One request", value: "one" },
      { label: "Many requests", value: "many" },
    ],
    recallAnswer:
      "PRIVATE COMMITMENT: every concurrent miss independently reaches the database.",
    stem: "How many requests reach the database when **N** readers miss? Use $N \\ge 1$.",
  },
  {
    correctAnswer: "wait",
    explanation:
      "PRIVATE EXPLANATION: later callers wait for the same in-flight read.",
    options: [
      { label: "Start another read", value: "duplicate" },
      { label: "Wait for the shared read", value: "wait" },
    ],
    recallAnswer:
      "PRIVATE COMMITMENT: later callers wait for the same in-flight read.",
    stem: "After one caller starts a shared read for a key, what do later callers on that key do?",
  },
] as const;

function fauxPdfResponse(context: Parameters<FauxResponseFactory>[0]) {
  const pdfOpening = context.messages.find(
    (m) =>
      m.role === "user" &&
      typeof m.content === "string" &&
      m.content.startsWith("PDF_FIXTURE ")
  );
  const [system] = context.messages;
  if (
    system?.role === "system" &&
    typeof system.content === "string" &&
    system.content.startsWith("You are a PDF reading specialist.")
  ) {
    return context.messages.some(
      (m) => m.role === "toolResult" && m.toolName === "pdf_extract"
    )
      ? fauxAssistantMessage(
          'Synthetic evidence (p. 1).\n\n```pdf-quotes\n[{"page":1,"quote":"Synthetic PDF evidence."}]\n```\nPages consulted: 1'
        )
      : fauxAssistantMessage(fauxToolCall("pdf_extract", { pages: "1" }), {
          stopReason: "toolUse",
        });
  }
  if (
    pdfOpening &&
    pdfOpening.role === "user" &&
    typeof pdfOpening.content === "string"
  ) {
    if (
      context.messages.some(
        (m) => m.role === "toolResult" && m.toolName === "pdf"
      )
    ) {
      return fauxAssistantMessage("PDF fixture finished.");
    }
    return fauxAssistantMessage(
      fauxToolCall("pdf", {
        path: pdfOpening.content.slice("PDF_FIXTURE ".length),
        question: "What is the evidence?",
      }),
      { stopReason: "toolUse" }
    );
  }
}

async function fauxResponse(
  mode: ReturnType<typeof fauxLaunchMode>,
  recoveryFailures: Set<string>,
  grounded: (context: Parameters<FauxResponseFactory>[0]) => AssistantMessage,
  ...[context, options, state, model]: Parameters<FauxResponseFactory>
) {
  const testing = mode === "test";
  const pdf = testing ? fauxPdfResponse(context) : undefined;
  if (pdf) {
    return pdf;
  }
  if (!testing) {
    await delay(
      1500,
      undefined,
      options?.signal ? { signal: options.signal } : {}
    );
  }
  if (mode === "scroll") {
    return scrollPreviewDispatch(
      grounded,
      scrollResponse,
      context,
      options,
      state,
      model
    );
  }
  // Offline integration faults use explicit fixture input, never production launcher configuration.
  const recoveryInput =
    testing &&
    context.messages.find(
      (message) =>
        message.role === "user" &&
        typeof message.content === "string" &&
        message.content.startsWith("RECOVERY FIXTURE ")
    );
  const recoveryKey = recoveryInput && JSON.stringify(recoveryInput);
  const answered = context.messages.some(
    (message) =>
      message.role === "toolResult" &&
      (message.toolName === "probe" ||
        message.toolName === "recall" ||
        message.toolName === "ask_user_question")
  );
  if (
    recoveryKey &&
    !recoveryFailures.has(recoveryKey) &&
    (recoveryKey.includes("opening") || answered)
  ) {
    recoveryFailures.add(recoveryKey);
    if (recoveryKey.includes("thrown")) {
      throw new Error("PRIVATE faux provider failure sentinel");
    }
    return fauxAssistantMessage("Saved partial reply.", {
      errorMessage: "PRIVATE faux provider failure sentinel",
      stopReason: "error",
    });
  }
  if (isGroundedProbeRequest(context)) {
    return grounded(context);
  }
  // The teacher inherits the probe_done result, so select by the registry it was given.
  const teaching = conversationResponse(context);
  if (teaching) {
    return teaching;
  }
  const results = context.messages.filter(
    (message) => message.role === "toolResult" && !message.isError
  );
  const recall = context.messages.some(
    (message) =>
      message.role === "system" &&
      message.toolsAdded?.some((tool) => tool.name === "recall")
  );
  if (
    results.some(
      (message) =>
        message.role === "toolResult" && message.toolName === "probe_done"
    )
  ) {
    return fauxAssistantMessage(
      "Your starting point is saved. The teacher can plan from here."
    );
  }
  if (results.length === 0) {
    const question = recall
      ? fauxToolCall("recall", {
          correctAnswer:
            "PRIVATE COMMITMENT: each miss independently reaches the database.",
          question: "Why do concurrent cache misses multiply work?",
        })
      : fauxToolCall("probe", {
          correctAnswer: "many",
          explanation:
            "PRIVATE EXPLANATION: independent readers each reach the database.",
          options: [
            { label: "One request", value: "one" },
            { label: "Many requests", value: "many" },
          ],
          question:
            "How many requests reach the database when **N** readers miss? Use $N \\ge 1$.",
        });
    return fauxAssistantMessage(question, { stopReason: "toolUse" });
  }
  if (results.length === 1) {
    return fauxAssistantMessage(
      fauxToolCall("ask_user_question", {
        options: [
          { label: "Sketch it", value: "sketch" },
          { label: "Measure it", value: "measure" },
        ],
        question: "How do you want to start?",
      }),
      { stopReason: "toolUse" }
    );
  }
  return fauxAssistantMessage(
    fauxToolCall("probe_done", {
      assessment: {
        forLearner:
          "- You can follow independent cache reads.\n- You'll start by tracing shared requests, where your explanation got shaky.",
        strands: [
          {
            assessment: "Floor: independent reads. Ceiling: coordination.",
            strand: "Cache misses",
          },
        ],
        summary: "Start with fan-out, then coordinate misses.",
      },
    }),
    { stopReason: "toolUse" }
  );
}

export function fauxOptions(args: readonly string[]) {
  const enabled = args.includes("--debug-capture");
  return {
    mode: fauxLaunchMode(args.filter((arg) => arg !== "--debug-capture")),
    ...(enabled ? { debugCaptureDirectory: debugCaptureDirectory() } : {}),
  };
}

export const completionFixtureCreateId = "00000000-0000-4000-8000-000000000043";
/** Only the explicit fake integration command seeds pre-gate transport fixtures. Production
 * launchers and every ordinary fake preview still use the unmodified stamped creation API. */
export function configureIntegrationCreation(
  sessions: Sessions,
  learning: string,
  testing: boolean
): void {
  if (!testing) {
    return;
  }
  const create = sessions.createLearning.bind(sessions);
  sessions.createLearning = async (input) => {
    if (!input.practiceFrom && input.createId !== completionFixtureCreateId) {
      const id = `learning_${createHash("sha256")
        .update(JSON.stringify(["learning", input.createId]))
        .digest("hex")
        .slice(0, 32)}`;
      const directory = join(learning, "lessons");
      await mkdir(directory, { mode: 0o700, recursive: true });
      const now = Date.now();
      try {
        await writeFile(
          join(directory, `${id}.json`),
          JSON.stringify({
            commands: [],
            createdAt: now,
            createId: input.createId,
            entries: [],
            id,
            kind: "learning",
            mechanics: input.mechanics,
            probePolicy: { kind: "source-grounded", version: 1 },
            revision: 1,
            turn: { kind: "none" },
            updatedAt: now,
            version: 2,
          }),
          { flag: "wx", mode: 0o600 }
        );
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            "code" in error &&
            error.code === "EEXIST"
          )
        ) {
          throw error;
        }
      }
    }
    const session = await create(input);
    if (input.createId === completionFixtureCreateId) {
      assert.deepEqual(session.view().record.probeConclusionPolicy, {
        kind: "answer-evidence",
        version: 1,
      });
    }
    return session;
  };
}
export function fauxGrounded(options: GroundedProbeOptions) {
  const standard = groundedProbeResponse(options);
  const completing = groundedProbeResponse({
    ...options,
    completion: "saved-bounds",
  });
  return (context: Parameters<FauxResponseFactory>[0]) => {
    const attempted = context.messages.some(
      (message) =>
        message.role === "toolResult" && message.toolName === "probe_done"
    );
    return attempted ? completing(context) : standard(context);
  };
}
async function verifyNativeCompletion(sessions: Sessions) {
  const session = await sessions.createLearning({
    createId: completionFixtureCreateId,
    mechanics: "choice",
  });
  const { record } = session.view();
  const refused = record.entries.filter(
    (entry) =>
      entry.kind === "tool" &&
      entry.message.toolName === "probe_done" &&
      (entry.message.details as { ok?: boolean } | undefined)?.ok === false
  );
  assert.equal(refused.length, 1);
  assert.equal(record.phaseEvents[0]?.completion?.kind, "partial");
  assert.equal(record.teacherHandoff.kind, "consumed");
  console.log(
    "Stamped native completion fixture: one refused bare conclusion, fixed card approved, partial handoff consumed."
  );
}
/** The faux launcher's course and learning folders: a fresh pair inside its own scratch
 * folder, or `learning` beside a reused LH_FAUX_LABS folder so ticket 02's saved records
 * survive relaunches. A faux launch never admits the owner's real ~/.learningharness. */
export async function fauxFolders(
  environment: NodeJS.ProcessEnv,
  scratch: string
): Promise<{ readonly labs: string; readonly learning: string }> {
  const requested = environment.LH_FAUX_LABS;
  const labs = requested
    ? await realpath(resolve(requested))
    : await mkdtemp(join(scratch, "swift-faux-"));
  if (!labs.startsWith(`${scratch}/`)) {
    throw new Error(
      "LH_FAUX_LABS must be inside this checkout's .scratch/tmp."
    );
  }
  return {
    labs,
    learning: requested
      ? join(dirname(labs), "learning")
      : await mkdtemp(join(scratch, "faux-learning-")),
  };
}
/** Copies the invented course into a learning folder so every faux launch has one. */
export async function copyCourseFixture(learning: string): Promise<void> {
  const directory = join(learning, "courses", courseFixtureId);
  await mkdir(directory, { mode: 0o700, recursive: true });
  await Promise.all(
    ["course.json", "build.json"].map((name) =>
      copyFile(join(courseFixtureDirectory, name), join(directory, name))
    )
  );
  await cp(
    join(courseFixtureDirectory, "../../archive"),
    join(learning, "archive"),
    { recursive: true }
  );
}

/** Only the headless integration launch has destructive test targets. Its learning
 * root is the freshly created child of this run's scratch directory, not an env path. */
async function seedCourseRemovalFixtures(learning: string, scratch: string) {
  assert.equal(dirname(learning), scratch);
  assert.equal(await realpath(learning), learning);
  assert.ok(learning.startsWith(join(scratch, "faux-learning-")));
  const suffix = randomBytes(4).toString("hex");
  const target = `reset-delete-fixture-${suffix}`;
  const sibling = `removal-sibling-fixture-${suffix}`;
  await Promise.all(
    (
      [
        [target, "Observe coastal change"],
        [sibling, "Compare coastal observations"],
      ] as const
    ).map(async ([id, goal]) => {
      const directory = join(learning, "courses", id);
      await mkdir(directory, { mode: 0o700 });
      await Promise.all(
        ["course.json", "build.json"].map(async (name) => {
          const fixture = JSON.parse(
            await readFile(join(courseFixtureDirectory, name), "utf8")
          ) as Record<string, unknown>;
          assert.equal(fixture.course, courseFixtureId);
          await writeFile(
            join(directory, name),
            JSON.stringify({ ...fixture, course: id, goal }),
            { flag: "wx", mode: 0o600 }
          );
        })
      );
    })
  );
  // Other suites may add their own cached sources during this run. The original
  // files (including a shared source both courses point into) must remain intact.
  const archive = await readdir(join(learning, "archive"), {
    recursive: true,
    withFileTypes: true,
  });
  const paths = [
    ...archive
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name)),
    ...[sibling, courseFixtureId].flatMap((id) =>
      ["course.json", "build.json"].map((name) =>
        join(learning, "courses", id, name)
      )
    ),
  ];
  assert.ok(archive.some((entry) => entry.isFile()));
  const before = await Promise.all(paths.map((path) => readFile(path)));

  return {
    sibling,
    target,
    verify: async () => {
      assert.deepEqual(
        await Promise.all(paths.map((path) => readFile(path))),
        before,
        "Reset/Delete changed a shared archive or sibling publication"
      );
      await assert.rejects(lstat(join(learning, "courses", target)), {
        code: "ENOENT",
      });
      console.log(
        "Native course removal fixture: archived sources and sibling publications unchanged."
      );
    },
  };
}

async function runSwiftBackendTests(
  root: string,
  selectors: string[],
  environment: NodeJS.ProcessEnv,
  signal: AbortSignal
): Promise<number> {
  signal.throwIfAborted();
  const child = spawn(
    "swift",
    [
      "test",
      // Same compile-job cap as the justfile's build_jobs; priority comes from the niced recipe.
      "--jobs",
      "4",
      "--package-path",
      join(root, "app/Package"),
      ...selectors,
    ],
    { env: environment, stdio: "inherit" }
  );
  const stopTest = () => child.kill("SIGTERM");
  signal.addEventListener("abort", stopTest, { once: true });
  try {
    return await new Promise<number>((finish, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => finish(code ?? 1));
    });
  } finally {
    signal.removeEventListener("abort", stopTest);
  }
}

async function runFauxCommand(): Promise<void> {
  const options = fauxOptions(process.argv.slice(2));
  const { mode } = options;
  if (options.debugCaptureDirectory) {
    console.log(`Private debug captures: ${options.debugCaptureDirectory}`);
  }
  const root = join(import.meta.dirname, "..");
  await mkdir(join(root, ".scratch/tmp"), { recursive: true });
  const scratch = await realpath(join(root, ".scratch/tmp"));
  const testing = mode === "test";
  const { labs, learning } = await fauxFolders(
    testing ? {} : process.env,
    scratch
  );
  await learningRoot(learning);
  // A saved course makes the course page and its lesson details visible in every faux launch.
  await copyCourseFixture(learning);
  const removal = testing
    ? await seedCourseRemovalFixtures(learning, scratch)
    : undefined;
  await mkdir(join(labs, "cache-stampede"), { recursive: true });
  await writeFile(join(labs, "cache-stampede/spec.md"), measuredLabSpec);
  const reference = join(labs, "reference");
  await mkdir(reference, { recursive: true });
  const guidePath = join(reference, "cache-guide.md");
  await writeFile(guidePath, cacheGuide);
  const folders = memoryFolders();
  await folders.write({ folders: [reference] });

  const recoveryFailures = new Set<string>();
  const grounded =
    mode === "scroll"
      ? scrollJourneyResponse({ path: guidePath, quote: cacheGuideQuote })
      : fauxGrounded({
          ability:
            "Explain how a shared in-flight read prevents duplicate database work",
          assessment: {
            forLearner:
              "- You can follow independent cache reads.\n- You'll start by tracing shared requests, where your explanation got shaky.",
            strands: [
              {
                assessment: "Floor: independent reads. Ceiling: coordination.",
                strand: "Cache misses",
              },
            ],
            summary: "Start with fan-out, then coordinate misses.",
          },
          closingText:
            "Your starting point is saved. The teacher can plan from here.",
          expectation:
            "Names concurrent misses and the shared read later callers wait on.",
          goal: "Understand cache misses.",
          guidance: {
            file: "cache-guide.md",
            kind: "file",
            path: guidePath,
            quote: cacheGuideQuote,
          },
          questions: [...probeQuestions],
        });
  const response: FauxResponseFactory = (...args) =>
    courseAttemptResponse(args[0]) ??
    fauxResponse(mode, recoveryFailures, grounded, ...args);
  const models = faux(Array.from({ length: 256 }, () => response)).runtime;
  // Faux services never inspect HOME model stores or download/initialize inference.
  const pdfRoot = await mkdtemp(join(scratch, "faux-pdf-"));
  const pdfPath = join(labs, "synthetic.pdf");
  await writeFile(
    pdfPath,
    tinyPdf([{ runs: [{ text: "Synthetic PDF evidence.", x: 72, y: 700 }] }])
  );
  let modelReady = false;
  const sessions = await Sessions.start({
    ...(options.debugCaptureDirectory
      ? { debugCaptureDirectory: options.debugCaptureDirectory }
      : {}),
    labsDirectory: labs,
    learningDirectory: learning,
    // Existing faux launcher exposes real Settings behavior using private scratch storage.
    // These choices never turn its scripted runtime into live inference.
    modelSettings: new ModelSettings(
      join(pdfRoot, "models.json"),
      new CredentialFileStore(join(pdfRoot, "credentials.json")),
      {
        catalog: {
          fetch: (url) => {
            const provider = new URL(String(url)).pathname.split("/").at(-1);
            if (provider !== "openai" && provider !== "mistral") {
              throw new Error("Unexpected faux catalog provider");
            }
            const api =
              provider === "openai"
                ? "openai-responses"
                : "mistral-conversations";
            return Promise.resolve(
              Response.json([
                {
                  api,
                  contextWindow: 16_000,
                  cost: { cacheRead: 0, cacheWrite: 0, input: 0, output: 0 },
                  id: `example-${provider}-chat`,
                  input: ["text", "image"],
                  maxTokens: 4000,
                  name: "Example chat model",
                  provider,
                  reasoning: false,
                },
              ])
            );
          },
        },
        inspectClaude: () =>
          Promise.resolve({
            minimumVersion: "2.1.259",
            state: "not-found",
            version: null,
          }),
      }
    ),
    models,
    pdf: {
      embedding: {
        calculateInputLength: (text) => text.length,
        dispose: () => Promise.resolve(),
        embed: () =>
          Promise.resolve([1, ...Array.from({ length: 767 }, () => 0)]),
      },
      model: {
        acquire: (signal) => {
          signal.throwIfAborted();
          modelReady = true;
          return Promise.resolve();
        },
        readiness: () => Promise.resolve(modelReady ? "ready" : "missing"),
      },
      modelDirectory: join(pdfRoot, "models"),
    },
    promptsDirectory: join(root, "packages/phases/prompts"),
    sources: { folders, protectedRoots: [] },
    web: mode === "scroll" ? scrollWebClient : null,
  });
  configureIntegrationCreation(sessions, learning, testing);
  const token = randomBytes(32).toString("hex");
  const server = await serve({ bearerToken: token, sessions });
  if (!testing) {
    console.log(`Faux records: ${labs}`);
    console.log(`Faux learning folder: ${learning}`);
  }
  let previewSession = "";
  let removePreviewControl: (() => Promise<void>) | undefined;
  try {
    if (mode === "practice") {
      previewSession = await preparePracticePreview(sessions);
    } else if (mode === "question") {
      previewSession = await prepareQuestionPreview(sessions);
    } else if (mode === "scroll") {
      previewSession = await prepareScrollPreview(sessions);
      removePreviewControl = await writePreviewControl(previewControlPath, {
        port: server.port,
        session: previewSession,
        token,
      });
      console.log(
        "Scroll preview ready. Append from another terminal with: just preview-append"
      );
    }
  } catch (error) {
    await server.close();
    throw error;
  }
  const environment = {
    ...process.env,
    LH_BASE_URL: `http://127.0.0.1:${server.port}`,
    LH_FAUX_PREVIEW_SESSION: previewSession,
    LH_PDF_FIXTURE: pdfPath,
    LH_SWIFT_INTEGRATION: "1",
    LH_TOKEN: token,
  };
  const cancel = new AbortController();
  const stop = () => cancel.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    if (testing) {
      const removalSuite = "CourseRemovalLiveBackendTests";
      process.exitCode = await runSwiftBackendTests(
        root,
        ["--filter", "LiveBackendTests", "--skip", removalSuite],
        environment,
        cancel.signal
      );
      if (process.exitCode === 0) {
        await verifyNativeCompletion(sessions);
        assert.ok(removal);
        // Removal briefly fences admissions to the whole store. Don't run this
        // suite alongside other live suites that are starting sessions.
        process.exitCode = await runSwiftBackendTests(
          root,
          ["--skip-build", "--filter", removalSuite],
          {
            ...environment,
            LH_COURSE_REMOVAL_SIBLING: removal.sibling,
            LH_COURSE_REMOVAL_TARGET: removal.target,
          },
          cancel.signal
        );
        if (process.exitCode === 0) {
          await removal.verify();
        }
      }
    } else {
      process.exitCode = await launchFauxApp(
        join(root, "app/.build/xcode/Build/Products/Debug/LearningHarness.app"),
        environment,
        cancel.signal
      );
    }
  } finally {
    try {
      await server.close();
    } finally {
      await removePreviewControl?.();
    }
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runFauxCommand();
}
