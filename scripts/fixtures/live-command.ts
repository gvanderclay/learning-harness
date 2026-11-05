import assert from "node:assert/strict";
import { join } from "node:path";
import { runLiveCommand } from "../live-app.ts";

const output = process.env.TEST_APP_OUTPUT;
if (!output) {
  throw new Error("No test output");
}
assert.ok(
  process.execArgv.includes("--no-warnings"),
  "the test launcher must have a real inherited execution flag"
);
await runLiveCommand({
  appArgs: [join(import.meta.dirname, "live-app.ts"), output, "hold"],
  appCommand: process.execPath,
  backendModule: join(import.meta.dirname, "live-backend.ts"),
});
