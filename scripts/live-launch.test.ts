import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { allowedEnvironment } from "@learning-harness/models";
import { type BackendConfig, liveOptions } from "./live-config.ts";
import { launchLive } from "./live-launch.ts";

const root = resolve(import.meta.dirname, "..");
const fauxBackend = join(import.meta.dirname, "fixtures/live-backend.ts");
const fakeApp = join(import.meta.dirname, "fixtures/live-app.ts");
const settingsError = /Settings/u;
const optionError = /--labs.*--model.*--mechanics/u;
const startupError = /labs directory/u;
const learningError = /learning folder.*--learning/u;
const relativeLearningError = /learning folder must be an absolute path/u;
const learningMarker = "learning-harness course builder v1\n";
const appError = /app could not run/u;
const timedOut = /timed out/u;
const backendExited = /stopped unexpectedly/u;
const noSuchProcess = { code: "ESRCH" };

async function fixture(t: TestContext) {
  const scratch = join(root, ".scratch/tmp");
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, "live-launch-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const labs = join(directory, "labs");
  await mkdir(join(labs, "example"), { recursive: true });
  await writeFile(
    join(labs, "example/spec.md"),
    "# Example\n\n## Goal\n\nA real lab goal.\n"
  );
  const output = join(directory, "app.json");
  const config: BackendConfig = {
    credentialsFile: join(directory, "child.json"),
    foldersFile: join(directory, "allowed-folders.json"),
    labsDirectory: labs,
    learningDirectory: join(directory, "learning"),
    mechanics: "recall",
    modelsFile: join(directory, "models.json"),
    pdfModelDirectory: join(directory, "pdf-models"),
    pdfStoreDirectory: join(directory, "pdf-store"),
    promptsDirectory: join(root, "packages/phases/prompts"),
    token: "never-in-argv",
  };
  const cancel = new AbortController();
  t.after(() => cancel.abort());
  return {
    cancel,
    config,
    directory,
    input: {
      appArgs: [fakeApp, output],
      appCommand: process.execPath,
      backendModule: fauxBackend,
      config,
      environment: {
        ...process.env,
        OPENCODE_API_KEY: "offline-opencode-sentinel",
      },
      signal: cancel.signal,
      startupTimeoutMs: 5000,
      stopTimeoutMs: 1000,
    },
    output,
  };
}

test("live command defaults and explicit settings; malformed settings are actionable", () => {
  const defaults = liveOptions([], root, {});
  assert.equal(
    defaults.labsDirectory,
    join(homedir(), "workspace/legacy-labs")
  );
  assert.equal(
    defaults.modelsFile,
    join(
      homedir(),
      "Library/Application Support/dev.learningharness.app/models.json"
    )
  );
  assert.equal(defaults.mechanics, "choice");
  assert.equal(
    defaults.foldersFile,
    join(
      homedir(),
      "Library/Application Support/dev.learningharness.app/allowed-folders.json"
    )
  );
  const options = liveOptions(
    ["--labs", ".scratch/tmp", "--mechanics", "recall"],
    root,
    { LH_CREDENTIALS_FILE: ".scratch/auth.json" }
  );
  assert.equal(options.labsDirectory, resolve(".scratch/tmp"));
  assert.throws(
    () => liveOptions(["--model", "other"], root, {}),
    settingsError
  );
  assert.equal(options.mechanics, "recall");
  assert.equal(options.credentialsFile, resolve(".scratch/auth.json"));
  for (const args of [
    ["--model"],
    ["--mechanics", "wrong"],
    ["--unknown", "x"],
    ["--labs", ""],
  ]) {
    assert.throws(() => liveOptions(args, root, {}), optionError);
  }
});

test("actual backend child is isolated, receives IPC config, authenticates app and creates nothing", async (t) => {
  const f = await fixture(t);
  const environment = {
    ...process.env,
    LH_CREDENTIALS_FILE: "ambient-file",
    LH_FAUX_PREVIEW_SESSION: "must-not-open",
    LH_MODEL: "ambient-model",
    LH_SWIFT_INTEGRATION: "1",
    NODE_OPTIONS: "--no-warnings",
    OPENAI_API_KEY: "ambient-secret",
    OPENCODE_API_KEY: "offline-opencode-sentinel",
    PI_CACHE_RETENTION: "long",
    UNRELATED_SECRET: "must-not-cross",
  };
  assert.equal(await launchLive({ ...f.input, environment }), 0);
  const child = JSON.parse(await readFile(f.config.credentialsFile, "utf8"));
  const app = JSON.parse(await readFile(f.output, "utf8"));
  assert.deepEqual(
    allowedEnvironment(child.environment),
    allowedEnvironment(environment)
  );
  for (const key of [
    "OPENAI_API_KEY",
    "PI_CACHE_RETENTION",
    "LH_MODEL",
    "LH_CREDENTIALS_FILE",
    "NODE_OPTIONS",
    "UNRELATED_SECRET",
  ]) {
    assert.equal(child.environment[key], undefined, key);
  }
  assert.ok(!JSON.stringify(child.argv).includes(f.config.token));
  assert.deepEqual(child.execArgv, []);
  assert.equal(child.modelsFile, f.config.modelsFile);
  assert.equal(child.mechanics, "recall");
  assert.equal(app.labs.config.mechanics, "recall");
  assert.equal(app.labs.labs[0].goal, "A real lab goal.");
  assert.deepEqual(Object.keys(app.labs.labs[0]).sort(), [
    "goal",
    "id",
    "name",
  ]);
  assert.deepEqual(app.labs.learningSessions, []);
  assert.deepEqual(await readdir(join(f.config.labsDirectory, "example")), [
    "spec.md",
  ]);
  assert.throws(() => process.kill(child.pid, 0), noSuchProcess);
  await assert.rejects(fetch(`${app.baseURL}/health`));
});

test("launch failure closes the actual backend and releases its store", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    launchLive({ ...f.input, appCommand: join(f.directory, "does-not-exist") }),
    appError
  );
  const child = JSON.parse(await readFile(f.config.credentialsFile, "utf8"));
  assert.throws(() => process.kill(child.pid, 0), noSuchProcess);
  assert.equal(await launchLive(f.input), 0);
});

test("cancellation after app readiness stops both child processes", async (t) => {
  const f = await fixture(t);
  const written = new Promise<void>((accept) => {
    const watcher = watch(f.directory, (_event, filename) => {
      if (filename === "app.json") {
        watcher.close();
        accept();
      }
    });
    t.after(() => watcher.close());
  });
  const launched = launchLive({
    ...f.input,
    appArgs: [fakeApp, f.output, "hold"],
  });
  await written;
  f.cancel.abort();
  assert.equal(await launched, 130);
  const child = JSON.parse(await readFile(f.config.credentialsFile, "utf8"));
  const app = JSON.parse(await readFile(f.output, "utf8"));
  assert.throws(() => process.kill(child.pid, 0), noSuchProcess);
  assert.throws(() => process.kill(app.pid, 0), noSuchProcess);
});

test("learning admission creates a missing folder and refuses unmarked or symlinked ones unchanged", {
  timeout: 20_000,
}, async (t) => {
  const f = await fixture(t);
  const realInput = {
    ...f.input,
    backendModule: join(import.meta.dirname, "live-backend.ts"),
  };
  assert.equal(await launchLive(realInput), 0);
  assert.equal(
    await readFile(
      join(f.config.learningDirectory, ".course-builder-root"),
      "utf8"
    ),
    learningMarker
  );
  assert.equal((await stat(f.config.learningDirectory)).mode % 0o1000, 0o700);

  const unmarked = join(f.directory, "owner-folder");
  await mkdir(unmarked, { mode: 0o755 });
  await writeFile(join(unmarked, "owner.txt"), "Keep exactly.");
  await assert.rejects(
    launchLive({
      ...realInput,
      config: { ...f.config, learningDirectory: unmarked },
    }),
    learningError
  );
  assert.equal((await stat(unmarked)).mode % 0o1000, 0o755);
  assert.deepEqual(await readdir(unmarked), ["owner.txt"]);
  assert.equal(
    await readFile(join(unmarked, "owner.txt"), "utf8"),
    "Keep exactly."
  );

  const target = join(f.directory, "marked-target");
  await mkdir(target);
  await writeFile(join(target, ".course-builder-root"), learningMarker);
  const link = join(f.directory, "learning-link");
  await symlink(target, link);
  await assert.rejects(
    launchLive({
      ...realInput,
      config: { ...f.config, learningDirectory: link },
    }),
    learningError
  );
  assert.equal((await lstat(link)).isSymbolicLink(), true);
  assert.deepEqual(await readdir(target), [".course-builder-root"]);
});

test("relative learning directory refuses the launch before anything is created", async (t) => {
  const f = await fixture(t);
  const relativeLearning = relative(
    process.cwd(),
    join(f.directory, "relative-learning")
  );
  assert.equal(
    resolve(relativeLearning),
    join(f.directory, "relative-learning")
  );
  await assert.rejects(
    launchLive({
      ...f.input,
      backendModule: join(import.meta.dirname, "live-backend.ts"),
      config: { ...f.config, learningDirectory: relativeLearning },
    }),
    relativeLearningError
  );
  await assert.rejects(stat(join(f.directory, "relative-learning")), {
    code: "ENOENT",
  });
});

test("bad labs refuse startup; missing or corrupt credentials do not prevent opening Settings", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    launchLive({
      ...f.input,
      config: { ...f.config, labsDirectory: join(f.directory, "missing") },
    }),
    startupError
  );
  const realInput = {
    ...f.input,
    backendModule: join(import.meta.dirname, "live-backend.ts"),
  };
  assert.equal(await launchLive(realInput), 0);
  await writeFile(f.config.credentialsFile, "SECRET truncated auth");
  assert.equal(await launchLive(realInput), 0);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test("command handles " +
    signal +
    ", stops app and backend, and returns cancellation", {
    timeout: 15_000,
  }, async (t) => {
    const f = await fixture(t);
    const written = new Promise<void>((accept) => {
      const watcher = watch(f.directory, (_event, filename) => {
        if (filename === "app.json") {
          watcher.close();
          accept();
        }
      });
      t.after(() => watcher.close());
    });
    const child = spawn(
      process.execPath,
      [
        "--no-warnings",
        join(import.meta.dirname, "fixtures/live-command.ts"),
        "--labs",
        f.config.labsDirectory,
        "--mechanics",
        "recall",
      ],
      {
        env: {
          ...process.env,
          LH_CREDENTIALS_FILE: f.config.credentialsFile,
          // Never admit the owner's real ~/.learningharness from a test.
          LH_LEARNING_DIR: join(f.directory, "learning"),
          OPENCODE_API_KEY: "offline-opencode-sentinel",
          TEST_APP_OUTPUT: f.output,
        },
        stdio: "ignore",
      }
    );
    t.after(() => child.kill("SIGKILL"));
    const exited = new Promise<number | null>((accept) =>
      child.once("exit", accept)
    );
    await written;
    child.kill(signal);
    assert.equal(await exited, 130);
    const backend = JSON.parse(
      await readFile(f.config.credentialsFile, "utf8")
    );
    const app = JSON.parse(await readFile(f.output, "utf8"));
    assert.deepEqual(
      backend.execArgv,
      [],
      "launcher execution flags must not reach the backend"
    );
    assert.throws(() => process.kill(backend.pid, 0), noSuchProcess);
    assert.throws(() => process.kill(app.pid, 0), noSuchProcess);
  });
}
test("startup timeout and unexpected backend exit do not leave an app running", {
  timeout: 15_000,
}, async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    launchLive({
      ...f.input,
      backendModule: join(import.meta.dirname, "fixtures/live-hang.ts"),
      startupTimeoutMs: 100,
    }),
    timedOut
  );
  const written = new Promise<void>((accept) => {
    const watcher = watch(f.directory, (_event, filename) => {
      if (filename === "app.json") {
        watcher.close();
        accept();
      }
    });
    t.after(() => watcher.close());
  });
  const launched = launchLive({
    ...f.input,
    appArgs: [fakeApp, f.output, "hold"],
  });
  const rejected = assert.rejects(launched, backendExited);
  await written;
  const backend = JSON.parse(await readFile(f.config.credentialsFile, "utf8"));
  process.kill(backend.pid, "SIGKILL");
  await rejected;
  const app = JSON.parse(await readFile(f.output, "utf8"));
  assert.throws(() => process.kill(app.pid, 0), noSuchProcess);
});

test("debug capture is explicit IPC configuration, never ambient environment", async (t) => {
  const f = await fixture(t);
  assert.equal(
    liveOptions([], root, { LH_DEBUG_CAPTURE: "1" }).debugCaptureDirectory,
    undefined
  );
  const options = liveOptions(["--debug-capture"], root, {});
  assert.equal(
    options.debugCaptureDirectory,
    join(homedir(), "Library/Application Support/dev.learningharness.app/debug")
  );
  const config = {
    ...f.config,
    debugCaptureDirectory: join(f.directory, "captures"),
  };
  assert.equal(
    await launchLive({
      ...f.input,
      config,
      environment: {
        ...f.input.environment,
        LH_DEBUG_CAPTURE: "secret-env-sentinel",
      },
    }),
    0
  );
  const child = JSON.parse(await readFile(config.credentialsFile, "utf8"));
  assert.equal(child.debugCaptureDirectory, config.debugCaptureDirectory);
  assert.equal(child.environment.LH_DEBUG_CAPTURE, undefined);
  assert.ok(!JSON.stringify(child.argv).includes(config.debugCaptureDirectory));
});
