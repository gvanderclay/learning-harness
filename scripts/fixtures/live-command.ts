import { join } from "node:path";
import { runLiveCommand } from "../live-app.ts";

const output = process.env.TEST_APP_OUTPUT;
if (!output) {
  throw new Error("No test output");
}
await runLiveCommand({
  appArgs: [join(import.meta.dirname, "live-app.ts"), output, "hold"],
  appCommand: process.execPath,
  backendModule: join(import.meta.dirname, "live-backend.ts"),
});
