import {
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { Session, Sessions } from "@learning-harness/session";
import {
  type GroundedQuestion,
  groundedProbeResponse,
  isGroundedProbeRequest,
} from "../packages/session/test/helpers/grounded-probe.ts";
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

export function scrollQuestion(): GroundedQuestion {
  return {
    correctAnswer: "many",
    explanation: passages("Explanation", 12),
    options: [
      { label: "One request", value: "one" },
      { label: "Many requests", value: "many" },
    ],
    stem: "Scroll fixture: how many independent requests can concurrent misses start?",
  };
}

function scrollFor(context: Parameters<FauxResponseFactory>[0]) {
  const results = context.messages.filter(
    (message) => message.role === "toolResult" && !message.isError
  );
  if (results.length === 0) {
    const question = scrollQuestion();
    return fauxAssistantMessage(
      fauxToolCall("probe", {
        correctAnswer: question.correctAnswer,
        explanation: question.explanation ?? "",
        options: question.options ?? [],
        question: question.stem,
      }),
      { stopReason: "toolUse" }
    );
  }
  const teacher = context.messages
    .flatMap((message) =>
      message.role === "system" ? (message.toolsAdded ?? []) : []
    )
    .some((tool) => tool.name === "plan_init");
  const hasPassages = context.messages.some(
    (message) =>
      message.role === "assistant" &&
      message.content.some(
        (block) => block.type === "text" && block.text.includes("Passage-32")
      )
  );
  if (teacher && !hasPassages) {
    return fauxAssistantMessage(
      `${passages("Passage", 32)}\n\n${rendererSamples}`
    );
  }
  const replies = context.messages.filter(
    (message) =>
      message.role === "assistant" &&
      message.content.some((block) => block.type === "text")
  ).length;
  return fauxAssistantMessage(passages(`Append ${replies}`, 8));
}

// Opt-in fixture only. No provider, teaching prompt or production tool changes.
export const scrollResponse: FauxResponseFactory = (context) =>
  scrollFor(context);

/** Scroll preview journey: real discovery, preparation, check, receipt, then long rendering. */
export function scrollJourneyResponse(input: {
  readonly path: string;
  readonly quote: string;
}) {
  const script = groundedProbeResponse({
    ability: "Explain how concurrent misses share one database read",
    assessment: {
      forLearner:
        "- You can follow the shared read.\n- The next step is tracing the waiters.",
      strands: [
        {
          assessment: "Floor: independent reads. Ceiling: shared waiters.",
          strand: "single flight",
        },
      ],
    },
    closingText: "The scroll fixture is saved.",
    expectation: "Names concurrent misses and the shared read.",
    goal: "Understand cache stampedes.",
    guidance: {
      file: "cache-guide.md",
      kind: "file",
      path: input.path,
      quote: input.quote,
    },
    questions: [scrollQuestion()],
  });
  return (context: Parameters<FauxResponseFactory>[0]) =>
    isGroundedProbeRequest(context) ? script(context) : scrollFor(context);
}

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
