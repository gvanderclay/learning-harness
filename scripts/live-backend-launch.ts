import { type ChildProcess, fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { allowedEnvironment } from "@learning-harness/models";
import { Type } from "typebox";
import { Value } from "typebox/value";
import {
  type BackendConfig,
  backendConfig,
  LaunchError,
} from "./live-config.ts";

const Ready = Type.Object({
  kind: Type.Literal("ready"),
  port: Type.Integer({ maximum: 65_535, minimum: 1 }),
});
const Failed = Type.Object({
  kind: Type.Literal("failed"),
  message: Type.String(),
});
export function completion(child: ChildProcess): Promise<number> {
  return new Promise((finish) => {
    child.once("error", () => finish(1));
    child.once("exit", (code) => finish(code ?? 1));
  });
}
export async function terminate(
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

export async function launchBackend(input: {
  readonly config: BackendConfig;
  readonly signal: AbortSignal;
  readonly environment?: NodeJS.ProcessEnv;
  readonly backendModule?: string;
  readonly startupTimeoutMs?: number;
  readonly stopTimeoutMs?: number;
}) {
  input.signal.throwIfAborted();
  const child = fork(
    input.backendModule ?? new URL("./live-backend.ts", import.meta.url),
    [],
    {
      env: allowedEnvironment(input.environment ?? process.env),
      execArgv: [],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    }
  );
  const done = completion(child);
  const stop = () => terminate(child, done, input.stopTimeoutMs ?? 5000);
  try {
    const ready = readiness(
      child,
      done,
      input.signal,
      input.startupTimeoutMs ?? 45_000
    );
    child.send(input.config, () => {
      /* Readiness handles a closed channel. */
    });
    return { child, done, port: await ready, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Detached headless supervisor. It keeps the same backend IPC ownership as app-live;
 * disconnecting the short-lived CLI must not shut down the backend. */
async function supervise(): Promise<void> {
  const cancel = new AbortController();
  const disconnected = () => cancel.abort();
  process.once("disconnect", disconnected);
  process.once("SIGINT", () => cancel.abort());
  process.once("SIGTERM", () => cancel.abort());
  const input = await new Promise<unknown>((accept, reject) => {
    process.once("message", accept);
    cancel.signal.addEventListener(
      "abort",
      () => reject(new LaunchError("Launch cancelled.")),
      { once: true }
    );
  });
  const schema = Type.Object({
    backendModule: Type.Optional(Type.String()),
    config: Type.Unknown(),
  });
  if (!Value.Check(schema, input)) {
    throw new LaunchError("Invalid headless launch configuration.");
  }
  const backend = await launchBackend({
    ...(input.backendModule ? { backendModule: input.backendModule } : {}),
    config: backendConfig(input.config),
    signal: cancel.signal,
  });
  try {
    // The CLI acknowledges only after saving state. Losing it earlier must stop
    // this launch instead of leaving an unrecorded background backend.
    const detached = new Promise<void>((accept, reject) => {
      process.once("message", (value: unknown) => {
        if (Value.Check(Type.Object({ kind: Type.Literal("detach") }), value)) {
          accept();
        } else {
          reject(new LaunchError("Invalid detach acknowledgement."));
        }
      });
      cancel.signal.addEventListener(
        "abort",
        () => reject(new LaunchError("Launch cancelled.")),
        { once: true }
      );
    });
    process.send?.({
      kind: "ready",
      pid: backend.child.pid,
      port: backend.port,
    });
    await detached;
    // Backend IPC stays connected to us after the short-lived CLI exits.
    process.removeListener("disconnect", disconnected);
    if (process.connected) {
      process.disconnect();
    }
    await Promise.race([
      backend.done,
      new Promise<void>((accept) => {
        cancel.signal.addEventListener("abort", () => accept(), { once: true });
        if (cancel.signal.aborted) {
          accept();
        }
      }),
    ]);
  } finally {
    await backend.stop();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await supervise();
  } catch (error) {
    if (process.connected) {
      process.send?.({
        kind: "failed",
        message:
          error instanceof LaunchError
            ? error.message
            : "Backend startup failed.",
      });
      process.disconnect();
    }
    process.exitCode = 1;
  }
}
