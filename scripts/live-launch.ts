import { type ChildProcess, spawn } from "node:child_process";
import { completion, launchBackend, terminate } from "./live-backend-launch.ts";
import { type BackendConfig, LaunchError } from "./live-config.ts";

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
  const launched = await launchBackend(input);
  const { child: backend, done: backendDone, port } = launched;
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
