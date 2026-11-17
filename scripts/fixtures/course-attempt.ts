import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { LessonPacket } from "../../packages/record/src/index.ts";

const toolUse = { stopReason: "toolUse" } as const;
export function lessonPacketFrom(context: Context): LessonPacket | undefined {
  for (const message of context.messages) {
    if (message.role !== "user" || typeof message.content !== "string") {
      continue;
    }
    const text = message.content.split("\n\n--- APP STATE")[0] ?? "";
    try {
      const packet = JSON.parse(text) as Partial<LessonPacket>;
      if (packet.course && packet.material && packet.outcomes) {
        return packet as LessonPacket;
      }
    } catch {
      /* Other conversation messages are not the app packet. */
    }
  }
}
export const courseQuestion = {
  correctAnswer: "gravity",
  explanation: "The Moon's gravity raises the two tidal bulges.",
  options: [
    { label: "The Moon's gravity", value: "gravity" },
    { label: "The wind alone", value: "wind" },
  ],
  question: "What raises the two tidal bulges?",
};
export function courseBrief(packet: LessonPacket) {
  return {
    action: "commit",
    brief: {
      anchors: ["lesson"],
      coverage: { gaps: [], notes: [], supported: packet.outcomes },
      criteria: packet.outcomes.map((ability, index) => ({
        ability,
        evidence: [
          {
            handle: "m1",
            quote:
              "The Moon's gravity raises two tidal bulges, one facing the Moon and one on the opposite side.",
          },
        ],
        expectation: "Identify the mechanism described by the material.",
        id: `o${index + 1}`,
        mode: "sourced",
      })),
      goal: packet.goal,
    },
    predecessor: null,
    targetRevision: 1,
  };
}
/** A model-free fixture, not a claim about diagnostic quality. */
export function courseAttemptResponse(context: Context) {
  const packet = lessonPacketFrom(context);
  if (!packet) {
    return;
  }
  const results = context.messages.filter(
    (message) => message.role === "toolResult"
  );
  const prepared = results.some(
    (message) => message.toolName === "probe_prepare" && !message.isError
  );
  if (!prepared) {
    return fauxAssistantMessage(
      fauxToolCall("probe_prepare", courseBrief(packet)),
      toolUse
    );
  }
  const checked = results.findLast(
    (message) => message.toolName === "probe_question_check" && !message.isError
  );
  if (!checked) {
    return fauxAssistantMessage(
      fauxToolCall("probe_question_check", {
        ...courseQuestion,
        briefId: "current",
        criterionId: "o1",
        targetRevision: 1,
        tool: "probe",
      }),
      toolUse
    );
  }
  const details = checked.details as {
    supportReceipt?: string;
    receipt?: { id: string };
  };
  const supportReceipt = details.supportReceipt ?? details.receipt?.id;
  if (!supportReceipt) {
    throw new Error("Course fixture check returned no receipt.");
  }
  return fauxAssistantMessage(
    fauxToolCall("probe", { ...courseQuestion, supportReceipt }),
    toolUse
  );
}
