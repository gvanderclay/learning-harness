import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { debugSession } from "@learning-harness/session";
import { defaultLearningDirectory } from "@learning-harness/storage";

export function debugSessionCommand(args: readonly string[]): Promise<string> {
  const [target, ...flags] = args;
  if (!target || target.startsWith("--")) {
    throw new Error(
      "Usage: just debug-session ID_OR_RECORD [--learning DIRECTORY] [--captures DIRECTORY] [--full-system]"
    );
  }
  let learningDirectory =
    process.env.LH_LEARNING_DIR?.trim() || defaultLearningDirectory(homedir());
  let capturesDirectory: string | undefined;
  let fullSystem = false;
  for (let at = 0; at < flags.length; at += 1) {
    const flag = flags[at];
    if (flag === "--full-system") {
      fullSystem = true;
      continue;
    }
    const value = flags[at + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${flag}`);
    }
    if (flag === "--learning") {
      learningDirectory = value;
    } else if (flag === "--captures") {
      capturesDirectory = value;
    } else {
      throw new Error(`Unknown debug-session option: ${flag}`);
    }
    at += 1;
  }
  return debugSession({
    fullSystem,
    learningDirectory,
    target,
    ...(capturesDirectory ? { capturesDirectory } : {}),
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(await debugSessionCommand(process.argv.slice(2)));
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Could not read debug session."
    );
    process.exitCode = 1;
  }
}
