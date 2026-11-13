import type {
  AssistantMessage,
  Context,
  Message,
  ToolCall,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";

const toolUse = { stopReason: "toolUse" } as const;
const mermaid =
  "graph TD\n misses[Independent cache misses] --> shared[Shared database work]";

/** Shared by the faux launcher and offline journey tests; never real run evidence. */
export const measuredLabSpec = `# Cache stampede

Synthetic fixture material: no lab commands have been run.

## Goal
Explain concurrent cache misses.

## Path
Existing single-flight implementation; event 1 TTL 5 seconds; database wait 50 ms.
The existing external recipe is just run-k6 using /scripts/load.ts.
Bring back k6 latency/errors and the relevant event:1 database fetch starting log excerpt.

## Who writes
Learner: prediction, external run and observations. No code changes in this experiment.
Agent: explain and discuss; no course-file writes or command execution.

## Predictions
Historical prediction: all HTTP requests are capped by a pool of ten.

## Results
Historical fixture results, not a newly observed run.
`;

/** Stable stage text for the generated-client journey. This certifies transport/storage only. */
export const measuredStages = {
  complete:
    "The measured-run exchange is saved. This scripted fixture certifies transport and storage, not tutor judgment or learning quality.",
  denied:
    "That result-file read was denied. Paste the run summary and event-1 fetch log excerpt with its observation window, or allow its folder in Settings. A lab choice does not grant file access.",
  gap: "Using the supplied evidence, explain the gap (or no gap) between your prediction and the observed result. What does your because account for, and what remains unmeasured?",
  instructions:
    "Record that prediction in the spec before running. In your external terminal, use just run-k6, whose existing script is /scripts/load.ts. Bring back the latency/error summary and the relevant event:1 database fetch starting log excerpt with its observation window. This fixture executes nothing; any example metrics are synthetic fixture data.",
  missing:
    "The latency summary alone cannot establish one database fetch per expiry. Please bring the event-1 fetch log excerpt and its observation window; until then that claim is not measured.",
  prediction:
    "The chosen lab already has single-flight. We will compare database work across observed expiry windows. Before running, write your prediction: an outcome (number or yes/no), confidence % and because. Historical spec results are not a fresh prediction.",
  readFailed:
    "That result-file read failed. Check the path or paste the run summary and event-1 fetch log excerpt with its observation window.",
  transfer:
    "Two API processes each keep a separate in-memory single-flight promise. Both miss the same key at once. What can this guard establish?",
} as const;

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

  const measured = context.messages.some(
    (message) =>
      message.role === "user" &&
      typeof message.content === "string" &&
      message.content.includes("MEASURED_RUN_FIXTURE")
  );
  const bridge =
    measured ||
    context.messages.some(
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
      if (measured) {
        return measuredResponse(
          context.messages,
          tools.some((tool) => tool.name === "explain")
        );
      }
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
    return closingChoice(
      context.messages,
      "This predict/teach/check cycle is saved. You can continue conceptually or choose a suitable lab; this scripted fixture does not establish learning quality."
    );
  }
  return cycleResponse(recall, answered.length === 1);
}

function callResult(
  messages: readonly Message[],
  name: string,
  question: string
) {
  const call = messages
    .flatMap((message) =>
      message.role === "assistant"
        ? message.content.filter(
            (block): block is ToolCall =>
              block.type === "toolCall" &&
              block.name === name &&
              block.arguments.question === question
          )
        : []
    )
    .at(-1);
  return (
    call &&
    messages.findLast(
      (message): message is ToolResultMessage =>
        message.role === "toolResult" &&
        message.toolCallId === call.id &&
        !message.isError
    )
  );
}

function closingChoice(
  messages: readonly Message[],
  text: string
): AssistantMessage {
  const question = "What would you like next: review, go deeper, or stop?";
  if (callResult(messages, "ask_user_question", question)) {
    return fauxAssistantMessage(text);
  }
  return fauxAssistantMessage(
    [{ text, type: "text" }, fauxToolCall("ask_user_question", { question })],
    toolUse
  );
}

function ask(question: string): AssistantMessage {
  return fauxAssistantMessage(
    fauxToolCall("ask_user_question", { question }),
    toolUse
  );
}

/** A retry can arrive in the pending fallback ask as well as an ordinary message. */
function learnerText(message: Message): string | undefined {
  if (message.role === "user" && typeof message.content === "string") {
    return message.content;
  }
  if (
    message.role !== "toolResult" ||
    message.toolName !== "ask_user_question" ||
    message.isError
  ) {
    return;
  }
  try {
    const answer: unknown = JSON.parse(
      message.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("")
    );
    return typeof answer === "object" &&
      answer !== null &&
      "text" in answer &&
      typeof answer.text === "string"
      ? answer.text
      : undefined;
  } catch {
    // Non-JSON tool text is not a learner answer.
  }
}

function readFallback(result: ToolResultMessage | undefined): string {
  if (!result?.isError) {
    return measuredStages.missing;
  }
  const error = result.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n");
  return error.startsWith("Access denied:")
    ? measuredStages.denied
    : `${measuredStages.readFailed}\n\nRead error: ${error}`;
}

/** All progression comes from the saved transcript, including after a backend restart.
 * These are scripted stage transitions, not completeness checks or evidence interpretation. */
function measuredResponse(
  messages: readonly Message[],
  recall: boolean
): AssistantMessage {
  const predicted = callResult(
    messages,
    "ask_user_question",
    measuredStages.prediction
  );
  if (!predicted) {
    return ask(measuredStages.prediction);
  }
  const instructionsIndex = messages.findLastIndex(
    (message) =>
      message.role === "assistant" &&
      message.content.some(
        (block) =>
          block.type === "text" && block.text === measuredStages.instructions
      )
  );
  if (
    instructionsIndex < 0 ||
    !messages
      .slice(instructionsIndex + 1)
      .some((message) => message.role === "user")
  ) {
    return fauxAssistantMessage(measuredStages.instructions);
  }

  // A learner names a file explicitly; no discovery, watcher, grant or metric parser.
  const fileRequest = messages
    .slice(instructionsIndex + 1)
    .findLast((message) =>
      learnerText(message)?.startsWith("MEASURED_RUN_FILE: ")
    );
  const filePath = fileRequest
    ? learnerText(fileRequest)?.slice("MEASURED_RUN_FILE: ".length).trim()
    : undefined;
  // The same path can be retried after Settings changes; its old result is not this attempt.
  const readCall = messages
    .slice(
      fileRequest ? messages.indexOf(fileRequest) + 1 : instructionsIndex + 1
    )
    .flatMap((message) =>
      message.role === "assistant"
        ? message.content.filter(
            (block): block is ToolCall =>
              block.type === "toolCall" &&
              block.name === "read" &&
              block.arguments.path === filePath
          )
        : []
    )
    .at(-1);
  const readResult =
    readCall &&
    messages.findLast(
      (message): message is ToolResultMessage =>
        message.role === "toolResult" && message.toolCallId === readCall.id
    );
  if (filePath && !readResult) {
    return fauxAssistantMessage(
      fauxToolCall("read", { path: filePath }),
      toolUse
    );
  }
  const evidenceQuestion = readFallback(readResult);
  const evidenceMessages = readResult
    ? messages.slice(messages.indexOf(readResult) + 1)
    : messages;
  if (
    (!readResult || readResult.isError) &&
    !callResult(evidenceMessages, "ask_user_question", evidenceQuestion)
  ) {
    return ask(evidenceQuestion);
  }
  if (!callResult(messages, "ask_user_question", measuredStages.gap)) {
    return ask(measuredStages.gap);
  }
  if (
    callResult(messages, recall ? "explain" : "quiz", measuredStages.transfer)
  ) {
    return closingChoice(messages, measuredStages.complete);
  }
  const common = {
    nodeId: "shared",
    question: measuredStages.transfer,
    type: "check",
  };
  const transfer = recall
    ? fauxToolCall("explain", {
        ...common,
        correctAnswer:
          "PRIVATE TEACHER COMMITMENT: at most one in-flight fetch per process for that key; separate processes do not share an in-memory promise.",
      })
    : fauxToolCall("quiz", {
        ...common,
        correctAnswer: "local",
        explanation:
          "PRIVATE TEACHER EXPLANATION: separate process memory cannot share the in-flight promise; coalescing is process-local.",
        options: [
          { label: "One database fetch across every process", value: "global" },
          {
            label: "At most one in-flight fetch per process for that key",
            value: "local",
          },
        ],
      });
  return fauxAssistantMessage(
    [
      {
        text: "The supplied excerpt is bounded to its observation window. A shared in-flight promise lives in one process's memory; callers in another process cannot wait on that same promise. All metrics in this faux journey are synthetic fixture data.",
        type: "text",
      },
      transfer,
    ],
    toolUse
  );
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
