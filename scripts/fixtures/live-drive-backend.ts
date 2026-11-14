import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { runBackend } from "../live-backend.ts";

runBackend(
  async (config) => {
    await writeFile(
      join(config.labsDirectory, "../child.json"),
      JSON.stringify({ ...config, environment: process.env, pid: process.pid })
    );
    const response: import("@earendil-works/pi-ai/providers/faux").FauxResponseFactory =
      async (context) => {
        await delay(100);
        const results = context.messages.filter((m) => m.role === "toolResult");
        if (results.length === 0) {
          return fauxAssistantMessage(fauxToolCall("ls", {}), {
            stopReason: "toolUse",
          });
        }
        if (results.length === 1) {
          return fauxAssistantMessage(
            fauxToolCall("ask_user_question", {
              question: "What should we explore?",
            }),
            { stopReason: "toolUse" }
          );
        }
        return fauxAssistantMessage("We will explore cache misses.");
      };
    return faux(Array.from({ length: 20 }, () => response)).runtime;
    // Offline fixture: never resolve the machine's installed Ketch binary.
  },
  { web: null }
);
