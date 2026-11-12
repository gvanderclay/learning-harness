import type { Context, ToolResultMessage } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";

import { teachingResponse } from "./faux-teaching.ts";

export function conversationResponse(context: Context) {
  return practiceResponse(context) ?? teachingResponse(context);
}

const toolUse = { stopReason: "toolUse" } as const;
export const practiceSolution =
  "SYNTHETIC PRIVATE PRACTICE SOLUTION: keep one in-flight promise per key, share it, and clear it after settlement.";
export function practiceResponse(context: Context) {
  const tools =
    context.tools ??
    context.messages.flatMap((message) =>
      message.role === "system" ? (message.toolsAdded ?? []) : []
    );
  if (!tools.some((tool) => tool.name === "problem")) {
    return;
  }
  const results = context.messages.filter(
    (message): message is ToolResultMessage =>
      message.role === "toolResult" && !message.isError
  );
  const last = context.messages.at(-1);
  if (last?.role === "toolResult" && last.toolName === "conclude") {
    return fauxAssistantMessage(
      "You shared the outstanding work. Ask about it, or choose Next problem when ready."
    );
  }
  const problems = results.filter(
    (message) => message.toolName === "problem"
  ).length;
  const conclusions = results.filter(
    (message) => message.toolName === "conclude"
  ).length;
  if (problems === conclusions) {
    return fauxAssistantMessage(
      fauxToolCall("problem", {
        mode: "recall",
        modelSolution: practiceSolution,
        statement: problems
          ? "Two thumbnail requests arrive before a resize finishes. How could they avoid repeating the work?"
          : "Ten readers miss the same cache key before a fetch finishes. How could they share the work?",
      }),
      toolUse
    );
  }
  const text =
    last?.role === "user" && typeof last.content === "string"
      ? last.content
      : "";
  if (text.toLowerCase().includes("hint")) {
    return fauxAssistantMessage(
      "What work is already running that another caller could wait for?"
    );
  }
  return fauxAssistantMessage(
    fauxToolCall("conclude", {
      missClass: "cue",
      outcome: "solvedWithHints",
      retest: true,
      rung: "R1",
      verdict:
        "You shared the pending result rather than launching another fetch.",
    }),
    toolUse
  );
}
