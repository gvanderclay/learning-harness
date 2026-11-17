import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CredentialFileStore,
  endClaudeCodeProcesses,
  type ModelRuntime,
  ModelSettings,
  type TaskRuntimes,
} from "@learning-harness/models";
import { type Server, serve } from "@learning-harness/server";
import { Sessions } from "@learning-harness/session";
import { FolderFile } from "@learning-harness/sources";
import { learningRoot } from "@learning-harness/storage";
import {
  type BackendConfig,
  backendConfig,
  LaunchError,
} from "./live-config.ts";

async function realLabs(path: string): Promise<string> {
  try {
    const directory = await realpath(path);
    if (!(await stat(directory)).isDirectory()) {
      throw new Error("Not a directory");
    }
    return directory;
  } catch (error) {
    throw new LaunchError(
      "Cannot open the labs directory. Use --labs with an existing readable directory.",
      { cause: error }
    );
  }
}
/** The backend contract is an absolute path. A relative value would resolve against the
 * backend's working directory, admitting a folder the launcher never chose, so refuse it
 * before any resource is acquired or created. */
function absoluteLearning(path: string): string {
  if (!isAbsolute(path)) {
    throw new LaunchError(
      "The learning folder must be an absolute path. Use an absolute --learning directory or set LH_LEARNING_DIR to one."
    );
  }
  return path;
}
/** The builder's admission rule, applied before any resource is acquired: a marked folder is
 * accepted, a missing or empty one is created and marked, and a symlinked or non-empty
 * unmarked folder stops the launch without changing anything in it. */
async function admittedLearning(path: string): Promise<string> {
  const directory = resolve(path);
  try {
    await learningRoot(directory);
    return directory;
  } catch (error) {
    throw new LaunchError(
      "Cannot use the learning folder. Use --learning with a new or empty folder, or one this app already marked; a symlinked folder cannot be used.",
      { cause: error }
    );
  }
}
function realRuntime(
  config: BackendConfig
): Promise<() => Promise<TaskRuntimes>> {
  const settings = new ModelSettings(
    config.modelsFile,
    new CredentialFileStore(config.credentialsFile)
  );
  return Promise.resolve(() => settings.resolveOverride(config.modelOverride));
}
/** IPC supplies explicit configuration; the process itself has only allowedEnvironment.
 * The injected runtime and web client are offline test seams, never CLI/provider settings:
 * omitting `web` resolves the installed Ketch binary, `null` declares no web tools. */
export function runBackend(
  makeRuntime: (
    config: BackendConfig
  ) => Promise<ModelRuntime | (() => Promise<TaskRuntimes>)> = realRuntime,
  seams: { readonly web?: Parameters<typeof Sessions.start>[0]["web"] } = {}
): void {
  let server: Server | undefined;
  let sessions: Sessions | undefined;
  let stopped = false;
  let starting: Promise<void> = Promise.resolve();
  let closing = false;
  const stop = (): void => {
    stopped = true;
    if (closing) {
      return;
    }
    closing = true;
    starting
      .then(async () => {
        await endClaudeCodeProcesses();
        await server?.close();
        await sessions?.close();
      })
      .catch(() => {
        process.exitCode = 1;
      })
      .finally(() => {
        if (process.connected) {
          process.disconnect();
        }
      });
  };
  process.once("disconnect", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.once("message", (value: unknown) => {
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: startup checks cancellation after each acquired resource so shutdown cannot orphan a lease.
    starting = (async () => {
      try {
        const config = backendConfig(value);
        const requestedLearning = absoluteLearning(config.learningDirectory);
        const labsDirectory = await realLabs(config.labsDirectory);
        const learningDirectory = await admittedLearning(requestedLearning);
        if (stopped) {
          return;
        }
        const models = await makeRuntime(config);
        if (stopped) {
          return;
        }
        sessions = await Sessions.start({
          ...(config.contextLayout
            ? { contextLayout: config.contextLayout }
            : {}),
          ...(config.debugCaptureDirectory
            ? { debugCaptureDirectory: config.debugCaptureDirectory }
            : {}),
          labsDirectory,
          learningDirectory,
          modelSettings: new ModelSettings(
            config.modelsFile,
            new CredentialFileStore(config.credentialsFile)
          ),
          models,
          ...(seams.web === undefined ? {} : { web: seams.web }),
          pdf: {
            modelDirectory: config.pdfModelDirectory,
            storeDirectory: config.pdfStoreDirectory,
          },
          promptsDirectory: config.promptsDirectory,
          sources: {
            folders: new FolderFile(config.foldersFile),
            // The app's private stores are never readable, even inside an allowed folder.
            protectedRoots: [
              dirname(config.credentialsFile),
              dirname(config.foldersFile),
              dirname(config.modelsFile),
            ],
          },
        });
        if (stopped) {
          return;
        }
        server = await serve({
          bearerToken: config.token,
          mechanics: config.mechanics,
          sessions,
        });
        if (!stopped && process.connected) {
          process.send?.({ kind: "ready", port: server.port });
        }
      } catch (error) {
        const message =
          error instanceof LaunchError
            ? error.message
            : "Backend startup failed. Check lab access, prompt files and whether another backend is running.";
        if (process.connected) {
          process.send?.({ kind: "failed", message });
        }
        process.exitCode = 1;
        queueMicrotask(stop);
      }
    })();
    if (stopped) {
      stop();
    }
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runBackend();
}
