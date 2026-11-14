import {
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type {
  Session,
  SessionPrompts,
  Sessions,
} from "@learning-harness/session";
import {
  type GroundedQuestion,
  groundedProbeResponse,
  isGroundedProbeRequest,
} from "../packages/session/test/helpers/grounded-probe.ts";
import {
  approvePreviewLimits,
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

// Synthetic pages only: the scroll preview must never spend a real web call.
const previewPages = [
  {
    title: "Preview: shared cache reads",
    url: "https://example.com/preview/cache",
  },
  {
    title: "Preview: following the waiters",
    url: "https://example.com/preview/waiters",
  },
  {
    title: "Preview: one fetched page",
    url: "https://example.com/preview/check",
  },
] as const;

export const scrollWebClient: NonNullable<SessionPrompts["web"]> = {
  fetch: (url) => {
    const page = previewPages.find((item) => item.url === url);
    if (!page) {
      return Promise.reject(new Error("Unknown synthetic preview page."));
    }
    return Promise.resolve({
      ...page,
      markdown: passages(page.title, 4),
    });
  },
  search: (query) =>
    Promise.resolve(
      [
        {
          description:
            "Synthetic search lead for the scroll preview, not a live result.",
          title: previewPages[0].title,
          url: previewPages[0].url,
        },
      ].filter(() => query === "shared cache reads preview")
    ),
};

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
      [
        fauxText(
          `${passages("Passage", 32)}\n\n${rendererSamples}\n\n### Synthetic web reading\n\nThe next three rows show web-only, mixed file/web, and single-page deliveries.`
        ),
        fauxToolCall("web_search", { query: "shared cache reads preview" }),
        fauxToolCall("web_fetch", { url: previewPages[0].url }),
      ],
      { stopReason: "toolUse" }
    );
  }
  const fetched = results.filter(
    (message) =>
      message.role === "toolResult" && message.toolName === "web_fetch"
  ).length;
  if (teacher && fetched === 1) {
    return fauxAssistantMessage(
      [
        fauxText(
          "The next row mixes a local folder listing with a synthetic web page."
        ),
        fauxToolCall("ls", {}),
        fauxToolCall("web_fetch", { url: previewPages[1].url }),
      ],
      { stopReason: "toolUse" }
    );
  }
  if (teacher && fetched === 2) {
    return fauxAssistantMessage(
      [
        fauxText(
          "The final row is one fetched page, with its title on the disclosure."
        ),
        fauxToolCall("web_fetch", { url: previewPages[2].url }),
      ],
      { stopReason: "toolUse" }
    );
  }
  const last = context.messages.at(-1);
  if (
    teacher &&
    fetched === 3 &&
    last?.role === "toolResult" &&
    last.toolName === "web_fetch"
  ) {
    return fauxAssistantMessage(
      "Synthetic web reading complete. These rows contain fixture text only; no public page was requested."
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
    completion: "saved-bounds",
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
  await approvePreviewLimits(session);
  if (session.view().record.questions.some((item) => item.kind === "pending")) {
    throw new Error("Scroll preview must start with its composer available.");
  }
  return id;
}
