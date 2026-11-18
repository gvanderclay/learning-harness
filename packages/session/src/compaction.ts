import { randomUUID } from "node:crypto";
import {
  type Message,
  normalizeContext,
  type Usage,
} from "@earendil-works/pi-ai";
import {
  completeAssistant,
  type DebugCapture,
  type ModelRuntime,
} from "@learning-harness/models";
import {
  activeCompaction,
  type Compaction,
  prefixView,
  type RecordChange,
  type RecordView,
  type TurnId,
} from "@learning-harness/record";
import {
  compactionCutIndex,
  type EntryProjector,
  effectiveThresholdTokens,
  keptEntries,
  projectedContextTokens,
  serializeForSummary,
} from "./compaction-core.ts";
import { buildCompactionPrompt } from "./compaction-prompt.ts";
import { compactionState, planTreeText } from "./compaction-state.ts";
import { stateLines } from "./event-state.ts";

const SYSTEM =
  "You are the session-compaction summarizer for a tutoring agent. You receive the transcript span to summarize and write exactly the summary the instructions demand — nothing else, no preamble, no meta-commentary.";

async function summarize(input: {
  readonly runtime: ModelRuntime;
  readonly prompt: string;
  readonly signal: AbortSignal;
  readonly calls: Usage[];
}): Promise<string> {
  const { runtime, signal, calls } = input;
  signal.throwIfAborted();
  const message = await completeAssistant(
    runtime,
    normalizeContext({
      messages: [
        { content: input.prompt, role: "user", timestamp: Date.now() },
      ],
      systemPrompt: SYSTEM,
      tools: [],
    }),
    {
      ...(runtime.thinking === "off" ? {} : { reasoning: runtime.thinking }),
      signal,
    },
    { onResponse: (response) => calls.push(structuredClone(response.usage)) }
  );
  signal.throwIfAborted();
  if (
    message.stopReason !== "stop" ||
    message.content.some((block) => block.type === "toolCall")
  ) {
    throw new Error(
      "Compaction summary did not complete as a text-only response."
    );
  }
  const summary = message.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();
  if (!summary) {
    throw new Error("Compaction summary was empty.");
  }
  return summary;
}

/** The existing run owns this gate, its abort signal and writes, even between tool requests. */
export async function ensureCompacted(input: {
  readonly view: RecordView;
  readonly messages: readonly Message[];
  readonly project?: EntryProjector | undefined;
  readonly requestTailTokens?: number;
  readonly runtime: ModelRuntime;
  readonly signal: AbortSignal;
  readonly turn: TurnId;
  readonly commit: (change: RecordChange) => Promise<unknown>;
  readonly capture?: DebugCapture;
}): Promise<void> {
  const { view, runtime, signal, project } = input;
  const tokensBefore = projectedContextTokens(
    view,
    input.messages,
    project,
    input.requestTailTokens
  );
  if (tokensBefore <= effectiveThresholdTokens(runtime.model.contextWindow)) {
    return;
  }
  const entries = keptEntries(view);
  const cut = compactionCutIndex(entries, undefined, project);
  const firstKept = entries[cut];
  // A lone oversized message or an oversized retained tail has no honest smaller checkpoint.
  if (!firstKept || cut <= 0) {
    return;
  }
  const after = view.entries.at(-1);
  if (!after) {
    return;
  }
  const previous = activeCompaction(view.compactions);
  const span = serializeForSummary(entries.slice(0, cut));
  const spanText =
    (previous
      ? "[SYSTEM NOTE — prior compaction summary, still authoritative where not superseded]\n" +
        previous.result.summary +
        "\n\n"
      : "") + span;
  const prompt = buildCompactionPrompt({
    kind: view.phaseEvents.length ? "teach" : "probe",
    planTreeText: planTreeText(view),
    spanText:
      spanText +
      "\n\n[SYSTEM NOTE — current saved state for continuity, not learner evidence]\n" +
      compactionState(view),
  });
  const capture = input.capture?.run({ ctx: "compaction", turn: input.turn });
  capture?.note("compaction start");
  const calls: Usage[] = [];
  let result: Compaction["result"];
  let failed = false;
  try {
    const summary = await summarize({
      calls,
      prompt,
      runtime: {
        ...runtime,
        stream: capture?.stream(runtime.stream) ?? runtime.stream,
      },
      signal,
    });
    const asOf =
      view.entries.findIndex((entry) => entry.id === firstKept.id) - 1;
    const boundary = view.entries[asOf];
    const frozen =
      boundary && view.contextLayout === "event-anchored"
        ? prefixView(view, asOf)
        : undefined;
    result = {
      firstKeptEntryId: firstKept.id,
      kind: "complete",
      summary,
      ...(frozen && boundary
        ? {
            state: {
              asOfEntryId: boundary.id,
              text:
                compactionState(frozen) +
                "\n\n" +
                stateLines(frozen, asOf).join("\n"),
            },
          }
        : {}),
    };
  } catch {
    failed = true;
    result = {
      kind: "failed",
      reason: signal.aborted ? "aborted" : "unusable summary or failed request",
    };
  }
  const { model, thinking } = runtime;
  await input.commit({
    compaction: {
      afterEntryId: after.id,
      calls,
      id: `compaction:${randomUUID()}`,
      model: {
        api: model.api,
        id: model.id,
        provider: model.provider,
        thinking,
      },
      result,
      timestamp: Date.now(),
      tokensBefore,
      turn: input.turn,
    },
    kind: "compaction",
    revision: view.revision,
  });
  capture?.note(failed ? "compaction failed" : "compaction complete");
  signal.throwIfAborted();
  if (failed) {
    throw new Error(
      "Compaction failed; the saved conversation and prior checkpoint are unchanged."
    );
  }
}
