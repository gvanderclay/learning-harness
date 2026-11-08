import { type ChildProcess, fork, spawn } from "node:child_process";
import { allowedEnvironment } from "@learning-harness/models";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { type BackendConfig, LaunchError } from "./live-config.ts";

const Ready = Type.Object({
  kind: Type.Literal("ready"),
  port: Type.Integer({ maximum: 65_535, minimum: 1 }),
});
const Failed = Type.Object({
  kind: Type.Literal("failed"),
  message: Type.String(),
});
function completion(child: ChildProcess): Promise<number> {
  return new Promise((finish) => {
    child.once("error", () => finish(1));
    child.once("exit", (code) => finish(code ?? 1));
  });
}
async function terminate(
  child: ChildProcess,
  done: Promise<number>,
  timeoutMs: number
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) {
    return;
  }
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
  try {
    await done;
  } finally {
    clearTimeout(timer);
  }
}
async function readiness(
  child: ChildProcess,
  done: Promise<number>,
  signal: AbortSignal,
  timeoutMs: number
): Promise<number> {
  let onMessage: (value: unknown) => void = () => undefined;
  let onAbort: () => void = () => undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<number>((accept, reject) => {
      onAbort = () => reject(new LaunchError("Launch cancelled."));
      onMessage = (value: unknown) => {
        if (Value.Check(Ready, value)) {
          accept(value.port);
        } else if (Value.Check(Failed, value)) {
          reject(new LaunchError(value.message));
        }
      };
      timer = setTimeout(
        () =>
          reject(
            new LaunchError(
              "Backend startup timed out. Check sign-in and lab access."
            )
          ),
        timeoutMs
      );
      child.on("message", onMessage);
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) {
        onAbort();
      }
      done.then(
        () => reject(new LaunchError("Backend exited before it was ready.")),
        reject
      );
    });
  } finally {
    clearTimeout(timer);
    child.removeListener("message", onMessage);
    signal.removeEventListener("abort", onAbort);
  }
}
export async function launchLive(input: {
  readonly config: BackendConfig;
  readonly appCommand: string;
  readonly appArgs?: readonly string[];
  readonly environment?: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
  readonly backendModule?: string;
  readonly startupTimeoutMs?: number;
  readonly stopTimeoutMs?: number;
}): Promise<number> {
  input.signal.throwIfAborted();
  const environment = input.environment ?? process.env;
  const backend = fork(
    input.backendModule ?? new URL("./live-backend.ts", import.meta.url),
    [],
    {
      env: allowedEnvironment(environment),
      execArgv: [],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    }
  );
  const backendDone = completion(backend);
  if (input.config.debugCaptureDirectory) {
    console.log(
      `Private debug captures: ${input.config.debugCaptureDirectory}`
    );
  }
  let app: ChildProcess | undefined;
  let appDone: Promise<number> | undefined;
  let onAbort: () => void = () => undefined;
  const stopTimeoutMs = input.stopTimeoutMs ?? 5000;
  try {
    const ready = readiness(
      backend,
      backendDone,
      input.signal,
      input.startupTimeoutMs ?? 45_000
    );
    backend.send(input.config, () => {
      /* completion/readiness handles a closed channel. */
    });
    const port = await ready;
    if (input.signal.aborted) {
      return 130;
    }
    app = spawn(input.appCommand, [...(input.appArgs ?? [])], {
      env: {
        ...environment,
        LH_BASE_URL: `http://127.0.0.1:${port}`,
        LH_FAUX_PREVIEW_SESSION: "",
        LH_SWIFT_INTEGRATION: "",
        LH_TOKEN: input.config.token,
      },
      stdio: "inherit",
    });
    appDone = completion(app);
    const aborted = new Promise<"aborted">((finish) => {
      onAbort = () => finish("aborted");
      input.signal.addEventListener("abort", onAbort, { once: true });
      if (input.signal.aborted) {
        onAbort();
      }
    });
    const result = await Promise.race([
      appDone,
      backendDone.then(() => "backend-exited" as const),
      aborted,
    ]);
    if (result === "backend-exited") {
      throw new LaunchError(
        "Backend stopped unexpectedly. Quit the app and relaunch."
      );
    }
    if (result === "aborted") {
      return 130;
    }
    if (result !== 0) {
      throw new LaunchError(
        "The app could not run. Build it with just app-build, then retry just app-live."
      );
    }
    return result;
  } finally {
    input.signal.removeEventListener("abort", onAbort);
    await Promise.all([
      app && appDone
        ? terminate(app, appDone, stopTimeoutMs)
        : Promise.resolve(),
      terminate(backend, backendDone, stopTimeoutMs),
    ]);
  }
}
