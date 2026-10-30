// Interactive app-owned ChatGPT login. No Pi CLI or auth.json access.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { SpikeCredentialStore } from "../src/credentials.ts";
import { createSpikeModels } from "../src/providers.ts";

const credentials = new SpikeCredentialStore();
const deviceId = await credentials.deviceId();
const models = createSpikeModels(credentials);
const terminal = createInterface({
  input: process.stdin,
  output: process.stdout,
});
const cancel = new AbortController();
terminal.on("SIGINT", () => cancel.abort(new Error("Login cancelled")));
try {
  await models.login(
    "openai",
    "oauth",
    {
      notify: (event) => {
        if (event.type === "auth_url") {
          console.log(event.instructions ?? "Complete sign-in in the browser.");
          console.log(event.url);
          const browser = spawn("open", [event.url], { stdio: "ignore" });
          browser.on("error", () =>
            console.error("Could not open the browser; use the URL above.")
          );
        } else if (event.type === "progress" || event.type === "info") {
          console.log(event.message);
        }
      },
      prompt: (prompt) =>
        terminal.question(`${prompt.message}\n> `, {
          signal: prompt.signal
            ? AbortSignal.any([cancel.signal, prompt.signal])
            : cancel.signal,
        }),
      signal: cancel.signal,
    },
    { agentName: "Learning Harness Spike", getDeviceId: () => deviceId }
  );
  console.log(
    `ChatGPT signed in. Spike credentials saved privately in ${credentials.path}`
  );
} catch (error) {
  // Only this local bind diagnostic is safe to pass through. Token endpoint
  // errors can include response bodies, so keep all other failures generic.
  console.error(
    error instanceof Error && error.message.startsWith("Port 1455 is in use,")
      ? error.message
      : "ChatGPT sign-in failed or was cancelled. Retry just spike-login."
  );
  process.exitCode = 1;
} finally {
  terminal.close();
}
