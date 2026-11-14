import { join } from "node:path";
import { runLiveDrive } from "../live-drive.ts";

try {
  const [, , directory] = process.argv;
  if (!directory) {
    throw new Error("Expected scratch directory.");
  }
  await runLiveDrive(process.argv.slice(3), {
    backendModule: join(import.meta.dirname, "live-drive-backend.ts"),
    directory,
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : "Live drive failed.");
  process.exitCode = 1;
}
