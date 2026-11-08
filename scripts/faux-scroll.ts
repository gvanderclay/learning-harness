import {
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { Session, Sessions } from "@learning-harness/session";
import {
  prepareQuestionPreview,
  settlePreviewCommand,
} from "./faux-preview.ts";

function passages(label: string, count: number): string {
  return Array.from({ length: count }, (_, index) => {
    const marker = String(index + 1).padStart(2, "0");
    return [
      `### ${label} ${marker}`,
      `Reading marker **${label}-${marker}**. Independent cache readers each observe the same expired value. Without coordination, every miss can start another database request.`,
      "A shared in-flight result lets later readers wait for the first request instead. Keep the cache key and the lifetime of that shared result explicit; unrelated keys should still make progress independently.",
    ].join("\n\n");
  }).join("\n\n");
}

const rendererSamples = [
  "### Renderer checks",
  "Currency stays literal: $5 per month or $50 per year. Math renders: $x^2 + 1$.",
  "> A shared result prevents duplicate cache fills.",
  "> [!IMPORTANT]\n> Concurrent misses on one key should wait for a single database request.",
  "| Reader | Cache key | Result |\n| --- | --- | --- |\n| ConcurrentRequestWithAnIntentionallyLongUnbrokenName | SharedKeyWithAnIntentionallyLongUnbrokenName | OneDatabaseRequestWithAnIntentionallyLongUnbrokenName |",
  "```mermaid\nsequenceDiagram\n Client->>Cache: Read\n Cache->>Database: Miss\n Database-->>Cache: Value\n Cache-->>Client: Value\n```",
  "The next diagram is intentionally invalid; its source should remain readable.",
  "```mermaid\nnot a diagram\n```",
].join("\n\n");

// Opt-in fixture only. No provider, teaching prompt or production tool changes.
export const scrollResponse: FauxResponseFactory = (context) => {
  const results = context.messages.filter(
    (message) => message.role === "toolResult" && !message.isError
  );
  if (results.length === 0) {
    return fauxAssistantMessage(
      fauxToolCall("probe", {
        correctAnswer: "many",
        explanation: passages("Explanation", 12),
        options: [
          { label: "One request", value: "one" },
          { label: "Many requests", value: "many" },
        ],
        question:
          "Scroll fixture: how many independent requests can concurrent misses start?",
      }),
      { stopReason: "toolUse" }
    );
  }
  const replies = context.messages.filter(
    (message) =>
      message.role === "assistant" &&
      message.content.some((block) => block.type === "text")
  ).length;
  return fauxAssistantMessage(
    replies === 0
      ? `${passages("Passage", 32)}\n\n${rendererSamples}`
      : passages(`Append ${replies}`, 8)
  );
};

export async function prepareScrollPreview(
  sessions: Sessions
): Promise<Session["id"]> {
  const id = await prepareQuestionPreview(sessions);
  const session = await sessions.open(id);
  const question = session
    .view()
    .record.questions.find((item) => item.kind === "pending");
  if (!question) {
    throw new Error("Scroll preview has no probe to answer.");
  }
  await settlePreviewCommand(session, {
    answer: { confidence: 50, kind: "submit", values: ["many"] },
    kind: "answer",
    question: question.entry.id,
  });
  if (session.view().record.questions.some((item) => item.kind === "pending")) {
    throw new Error("Scroll preview must start with its composer available.");
  }
  return id;
}
