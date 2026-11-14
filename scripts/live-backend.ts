import { realpath, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CredentialFileStore,
  chatgpt,
  loginErrorMessage,
  type ModelRuntime,
} from "@learning-harness/models";
import { type Server, serve } from "@learning-harness/server";
import { Sessions } from "@learning-harness/session";
import { FolderFile } from "@learning-harness/sources";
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
async function realRuntime(config: BackendConfig): Promise<ModelRuntime> {
  try {
    return await chatgpt({
      credentials: new CredentialFileStore(config.credentialsFile),
      modelId: config.modelId,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === `Unknown ChatGPT model: ${config.modelId}`
    ) {
      throw new LaunchError(
        "Unknown ChatGPT model. Choose an installed model with --model.",
        { cause: error }
      );
    }
    throw new LaunchError(
      loginErrorMessage(
        error,
        "Cannot open ChatGPT credentials. Check the credential file and run just login.",
        false
      ),
      { cause: error }
    );
  }
}
/** IPC supplies explicit configuration; the process itself has only allowedEnvironment.
 * The injected runtime and web client are offline test seams, never CLI/provider settings:
 * omitting `web` resolves the installed Ketch binary, `null` declares no web tools. */
export function runBackend(
  makeRuntime: (config: BackendConfig) => Promise<ModelRuntime> = realRuntime,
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
        const labsDirectory = await realLabs(config.labsDirectory);
        if (stopped) {
          return;
        }
        const models = await makeRuntime(config);
        if (stopped) {
          return;
        }
        sessions = await Sessions.start({
          ...(config.debugCaptureDirectory
            ? { debugCaptureDirectory: config.debugCaptureDirectory }
            : {}),
          labsDirectory,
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
