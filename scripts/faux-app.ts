import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { serve } from "@learning-harness/server";
import { Sessions } from "@learning-harness/session";

import { fauxLaunchMode, prepareQuestionPreview } from "./faux-preview.ts";
import { prepareScrollPreview, scrollResponse } from "./faux-scroll.ts";
import { teachingResponse } from "./faux-teaching.ts";
import { previewControlPath, writePreviewControl } from "./preview-append.ts";

const mode = fauxLaunchMode(process.argv.slice(2));
const root = join(import.meta.dirname, "..");
await mkdir(join(root, ".scratch/tmp"), { recursive: true });
const scratch = await realpath(join(root, ".scratch/tmp"));
const requested = process.env.LH_FAUX_LABS;
const labs = requested
  ? await realpath(resolve(requested))
  : await mkdtemp(join(scratch, "swift-faux-"));
if (!labs.startsWith(`${scratch}/`)) {
  throw new Error("LH_FAUX_LABS must be inside this checkout's .scratch/tmp.");
}
await mkdir(join(labs, "cache-stampede"), { recursive: true });
await writeFile(
  join(labs, "cache-stampede/spec.md"),
  "# Cache stampede\n\n## Goal\nExplain concurrent cache misses.\n"
);

const testing = mode === "test";
const recoveryFailures = new Set<string>();
const response: FauxResponseFactory = async (
  context,
  options,
  state,
  model
) => {
  if (!testing) {
    await delay(
      1500,
      undefined,
      options?.signal ? { signal: options.signal } : {}
    );
  }
  if (mode === "scroll") {
    return scrollResponse(context, options, state, model);
  }
  // Offline integration faults use explicit fixture input, never production launcher configuration.
  const recoveryInput =
    testing &&
    context.messages.find(
      (message) =>
        message.role === "user" &&
        typeof message.content === "string" &&
        message.content.startsWith("RECOVERY FIXTURE ")
    );
  const recoveryKey = recoveryInput && JSON.stringify(recoveryInput);
  const answered = context.messages.some(
    (message) => message.role === "toolResult"
  );
  if (
    recoveryKey &&
    !recoveryFailures.has(recoveryKey) &&
    (recoveryKey.includes("opening") || answered)
  ) {
    recoveryFailures.add(recoveryKey);
    if (recoveryKey.includes("thrown")) {
      throw new Error("PRIVATE faux provider failure sentinel");
    }
    return fauxAssistantMessage("Saved partial reply.", {
      errorMessage: "PRIVATE faux provider failure sentinel",
      stopReason: "error",
    });
  }
  // The teacher inherits the probe_done result, so select by the registry it was given.
  const teaching = teachingResponse(context);
  if (teaching) {
    return teaching;
  }
  const results = context.messages.filter(
    (message) => message.role === "toolResult" && !message.isError
  );
  const recall = context.messages.some(
    (message) =>
      message.role === "system" &&
      message.toolsAdded?.some((tool) => tool.name === "recall")
  );
  if (
    results.some(
      (message) =>
        message.role === "toolResult" && message.toolName === "probe_done"
    )
  ) {
    return fauxAssistantMessage(
      "Your starting point is saved. The teacher can plan from here."
    );
  }
  if (results.length === 0) {
    const question = recall
      ? fauxToolCall("recall", {
          correctAnswer:
            "PRIVATE COMMITMENT: each miss independently reaches the database.",
          question: "Why do concurrent cache misses multiply work?",
        })
      : fauxToolCall("probe", {
          correctAnswer: "many",
          explanation:
            "PRIVATE EXPLANATION: independent readers each reach the database.",
          options: [
            { label: "One request", value: "one" },
            { label: "Many requests", value: "many" },
          ],
          question:
            "How many requests reach the database when **N** readers miss? Use $N \\ge 1$.",
        });
    return fauxAssistantMessage(question, { stopReason: "toolUse" });
  }
  if (results.length === 1) {
    return fauxAssistantMessage(
      fauxToolCall("ask_user_question", {
        options: [
          { label: "Sketch it", value: "sketch" },
          { label: "Measure it", value: "measure" },
        ],
        question: "How do you want to start?",
      }),
      { stopReason: "toolUse" }
    );
  }
  return fauxAssistantMessage(
    fauxToolCall("probe_done", {
      assessment: {
        strands: [
          {
            assessment: "Floor: independent reads. Ceiling: coordination.",
            strand: "Cache misses",
          },
        ],
        summary: "Start with fan-out, then coordinate misses.",
      },
    }),
    { stopReason: "toolUse" }
  );
};
const models = faux(Array.from({ length: 256 }, () => response)).runtime;
const sessions = await Sessions.start({
  labsDirectory: labs,
  models,
  promptsDirectory: join(root, "packages/phases/prompts"),
});
const token = randomBytes(32).toString("hex");
const server = await serve({ bearerToken: token, sessions });
if (!testing) {
  console.log(`Faux records: ${labs}`);
}
const command = testing
  ? "swift"
  : join(
      root,
      "app/.build/xcode/Build/Products/Debug/LearningHarness.app/Contents/MacOS/LearningHarness"
    );
const args = testing
  ? [
      "test",
      "--package-path",
      join(root, "app/Package"),
      "--filter",
      "LiveBackendTests",
    ]
  : [];
let previewSession = "";
let removePreviewControl: (() => Promise<void>) | undefined;
try {
  if (mode === "question") {
    previewSession = await prepareQuestionPreview(sessions);
  } else if (mode === "scroll") {
    previewSession = await prepareScrollPreview(sessions);
    removePreviewControl = await writePreviewControl(previewControlPath, {
      port: server.port,
      session: previewSession,
      token,
    });
    console.log(
      "Scroll preview ready. Append from another terminal with: just preview-append"
    );
  }
} catch (error) {
  await server.close();
  throw error;
}
const child = spawn(command, args, {
  env: {
    ...process.env,
    LH_BASE_URL: `http://127.0.0.1:${server.port}`,
    LH_FAUX_PREVIEW_SESSION: previewSession,
    LH_SWIFT_INTEGRATION: "1",
    LH_TOKEN: token,
  },
  stdio: "inherit",
});
const stop = () => child.kill("SIGTERM");
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  process.exitCode = await new Promise<number>((finish, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => finish(code ?? 1));
  });
} finally {
  try {
    await server.close();
  } finally {
    await removePreviewControl?.();
  }
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
}
