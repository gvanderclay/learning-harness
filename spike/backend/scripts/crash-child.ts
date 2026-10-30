// The backend as a child process, for ticket 06's crash tests (test/crash.test.ts).
// Same server, session and store as src/main.ts; a scripted faux model keyed
// on the learner's text, and a slow non-question tool. Prints {"port":N} once
// listening on a free port, and "slow_step started" when that tool runs.
// Env: LH_TOKEN, LH_LABS_DIR, LH_LAB (all required).
import { setTimeout as sleep } from "node:timers/promises";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
  Type,
} from "@earendil-works/pi-ai";
import { quizTool } from "../src/quiz.ts";
import { startServer } from "../src/server.ts";
import { SessionStore } from "../src/store.ts";

const { LH_LAB, LH_LABS_DIR, LH_TOKEN } = process.env;
if (!(LH_TOKEN && LH_LABS_DIR && LH_LAB)) {
  console.error("LH_TOKEN, LH_LABS_DIR and LH_LAB are required");
  process.exit(2);
}

const crashQuiz = {
  correctAnswer: "many",
  explanation: "Every miss before the refill lands queries the database.",
  options: [
    { label: "One query", value: "one" },
    { label: "One query per concurrent miss", value: "many" },
    { label: "None", value: "none" },
  ],
  question: "How many database queries run before the refill lands?",
  type: "predict",
};

const slowParameters = Type.Object({});
const slowTool: AgentTool<typeof slowParameters> = {
  description: "A slow step that takes a minute.",
  execute: async () => {
    console.log("slow_step started");
    await sleep(60_000);
    return { content: [{ text: "slow step done", type: "text" }], details: {} };
  },
  label: "slow_step",
  name: "slow_step",
  parameters: slowParameters,
};

const LONG = "The stampede starts when a hot key expires. ".repeat(200);

const replies = (): FauxResponseStep => (context) => {
  const last = context.messages.at(-1);
  if (last?.role === "toolResult") {
    return fauxAssistantMessage(
      `Continued after the ${last.toolName} result, and this reply streams for a little while.`
    );
  }
  const text =
    last?.role === "user"
      ? typeof last.content === "string"
        ? last.content
        : last.content.map((c) => (c.type === "text" ? c.text : "")).join("")
      : "";
  if (text === "quiz") {
    return fauxAssistantMessage(
      [
        fauxText("One prediction first."),
        fauxToolCall("quiz", crashQuiz, { id: "quiz-crash" }),
      ],
      { stopReason: "toolUse" }
    );
  }
  if (text === "slow tool") {
    return fauxAssistantMessage(
      [
        fauxText("Running the slow step."),
        fauxToolCall("slow_step", {}, { id: "slow-1" }),
      ],
      { stopReason: "toolUse" }
    );
  }
  if (text === "stream") {
    return fauxAssistantMessage(LONG);
  }
  return fauxAssistantMessage(`You said: ${text}`);
};

const app = await startServer({
  port: 0,
  session: {
    replies,
    store: new SessionStore(LH_LABS_DIR, LH_LAB),
    tokensPerSecond: 100,
    tools: [quizTool, slowTool],
  },
  token: LH_TOKEN,
});
const address = app.server.address();
console.log(
  JSON.stringify({ port: typeof address === "object" ? address?.port : 0 })
);
