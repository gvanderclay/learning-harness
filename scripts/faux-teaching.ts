import type {
  AssistantMessage,
  Context,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";

const toolUse = { stopReason: "toolUse" } as const;
const mermaid =
  "graph TD\n misses[Independent cache misses] --> shared[Shared database work]";

/** Offline teaching fixture, selected by the actual teacher registry, not by the presence
 * of an old probe_done result (the teacher intentionally inherits that transcript). */
export function teachingResponse(
  context: Context
): AssistantMessage | undefined {
  // FauxResponseFactory receives a native TranscriptContext: declarations ride the system
  // message rather than Context.tools. Accept both representations, like faux-app recall.
  const tools =
    context.tools ??
    context.messages.flatMap((message) =>
      message.role === "system" ? (message.toolsAdded ?? []) : []
    );
  if (!tools.some((tool) => tool.name === "plan_init")) {
    return undefined;
  }
  const results = context.messages.filter(
    (message): message is ToolResultMessage =>
      message.role === "toolResult" && !message.isError
  );
  const maps = results.filter((message) => message.toolName === "plan_init");
  if (maps.length === 0) {
    return fauxAssistantMessage(
      fauxToolCall("plan_init", { mermaid }),
      toolUse
    );
  }
  const last = context.messages.at(-1);
  if (last?.role === "toolResult" && last.toolName === "plan_init") {
    return fauxAssistantMessage(
      "We will start from independent cache misses, then derive shared work. Does this route fit? Approve it or ask for changes before we begin."
    );
  }

  const bridge = context.messages.some(
    (message) =>
      message.role === "user" &&
      typeof message.content === "string" &&
      message.content.includes("LAB_BRIDGE_FIXTURE")
  );
  if (bridge) {
    const selected = context.messages.some(
      (message) =>
        message.role === "user" &&
        typeof message.content === "string" &&
        message.content.startsWith(
          "The learner explicitly chose to use the lab cache-stampede within this learning session."
        )
    );
    if (selected) {
      return fauxAssistantMessage(
        "The chosen lab and its supplied spec are saved in this conversation. We can explain the experiment before you record a prediction, run externally and bring back observations. This fixture executes nothing."
      );
    }
    if (!results.some((message) => message.toolName === "lab_list")) {
      return fauxAssistantMessage(fauxToolCall("lab_list", {}), toolUse);
    }
    if (!results.some((message) => message.toolName === "lab_read")) {
      return fauxAssistantMessage(
        fauxToolCall("lab_read", { lab: "cache-stampede" }),
        toolUse
      );
    }
    return fauxAssistantMessage(
      "Cache-stampede can illustrate shared database work. Reading its spec has not selected it. Use this lab explicitly, or keep learning without one. External commands and observations remain yours; this fixture runs nothing."
    );
  }

  const recall = tools.some((tool) => tool.name === "explain");
  const answered = results.filter(
    (message) => message.toolName === "quiz" || message.toolName === "explain"
  );
  if (answered.length >= 2) {
    return fauxAssistantMessage(
      "This predict/teach/check cycle is saved. You can continue conceptually or choose a suitable lab; this scripted fixture does not establish learning quality."
    );
  }
  return cycleResponse(recall, answered.length === 1);
}

function cycleResponse(recall: boolean, checking: boolean): AssistantMessage {
  const common = {
    nodeId: "shared",
    question: checking
      ? "A second process keeps a separate in-memory in-flight promise. What scope can each process's guard guarantee?"
      : "How could concurrent misses avoid starting independent database reads?",
    type: checking ? "check" : "predict",
  };
  const question = recall
    ? fauxToolCall("explain", {
        ...common,
        correctAnswer: checking
          ? "PRIVATE TEACHER COMMITMENT: the guard shares work only among callers in the same process, because its promise lives in that process's memory."
          : "PRIVATE TEACHER COMMITMENT: callers can share one in-flight promise for a key rather than each starting a new database read.",
      })
    : fauxToolCall("quiz", {
        ...common,
        correctAnswer: checking ? "local" : "share",
        explanation: checking
          ? "PRIVATE TEACHER EXPLANATION: separate process memory cannot share the same promise; coalescing is process-local."
          : "PRIVATE TEACHER EXPLANATION: callers can wait for one shared in-flight read instead of starting duplicates.",
        options: checking
          ? [
              { label: "One fetch across every process", value: "global" },
              {
                label: "One in-flight fetch per key within each process",
                value: "local",
              },
            ]
          : [
              { label: "Share one in-flight read", value: "share" },
              { label: "Start one read per request", value: "duplicate" },
            ],
      });
  return fauxAssistantMessage(
    checking
      ? [
          {
            text: "Callers can share one in-flight promise for a key: the first starts the read and the others wait for that same work. A promise held in one process's memory is not shared with another process, so the guarantee is local.",
            type: "text",
          },
          question,
        ]
      : question,
    toolUse
  );
}
