import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LaunchError, liveOptions } from "./live-config.ts";
import { launchLive } from "./live-launch.ts";

/** Process entry point, with executable substitutions only for offline lifecycle tests. */
export async function runLiveCommand(
  overrides: {
    readonly appCommand?: string;
    readonly appArgs?: readonly string[];
    readonly backendModule?: string;
  } = {}
): Promise<void> {
  const cancel = new AbortController();
  const stop = () => cancel.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const root = join(import.meta.dirname, "..");
    const config = {
      ...liveOptions(process.argv.slice(2), root, process.env),
      ...(process.env.LH_CONTEXT_LAYOUT === "event-anchored"
        ? { contextLayout: "event-anchored" as const }
        : {}),
      token: randomBytes(32).toString("hex"),
    };
    process.exitCode = await launchLive({
      appCommand: join(
        root,
        "app/.build/xcode/Build/Products/Debug/LearningHarness.app/Contents/MacOS/LearningHarness"
      ),
      config,
      ...overrides,
      signal: cancel.signal,
    });
  } catch (error) {
    if (!cancel.signal.aborted) {
      console.error(
        error instanceof LaunchError
          ? error.message
          : "Live launch failed; details withheld. Check configuration and retry."
      );
    }
    process.exitCode = cancel.signal.aborted ? 130 : 1;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runLiveCommand();
}
