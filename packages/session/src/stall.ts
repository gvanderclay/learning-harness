import type { AssistantMessage } from "@earendil-works/pi-ai";
import { phase } from "@learning-harness/phases";
import {
  type NudgeReason,
  preparedTarget,
  type RecordView,
  type TranscriptEntry,
} from "@learning-harness/record";

/**
 * Nudges one run may send. DeepTutor 60fb3bd recovers an empty round twice before giving up
 * (`deeptutor/agents/loop/native_seed.py` emptyRecoveryBudget, `agent_loop.py`
 * MAX_REASONING_ONLY_RECOVERIES); a reply with text is redirected at most once, as its
 * `_capability_finish_instruction` guard is (`deeptutor/agents/loop/python_scheduler.py`).
 */
export const NUDGES_PER_RUN = 2;

function callsTools(message: AssistantMessage): boolean {
  return message.content.some((block) => block.type === "toolCall");
}

/** A completed reply with no tool call and no visible text. */
export function silentReply(message: AssistantMessage): boolean {
  return (
    message.stopReason === "stop" &&
    message.content.every(
      (block) =>
        block.type === "thinking" ||
        (block.type === "text" && block.text.trim().length === 0)
    )
  );
}

export interface Stall {
  readonly reason: NudgeReason;
  /** The reply showed the learner nothing. */
  readonly silent: boolean;
}

/**
 * Why the saved reply that ends `view` should not end its turn, or undefined when it may.
 * The prober's turn ends on a question or its conclusion ("Ask, then end your turn",
 * prompts/shared/20-question-tools.md), so a tool-less reply while the probe is open stalls it:
 * always when it is empty, and when it has text only if the model was mid-work, right after a
 * tool result, an answer or a nudge. A prose reply to the learner's own message may stand.
 * The teacher may end a turn in prose (presenting the plan, asking for a paste); only an empty
 * reply stalls it. Every rule reads saved state, never the reply's wording.
 */
export function stallOf(
  agent: "probe" | "teacher",
  view: RecordView
): Stall | undefined {
  const reply = view.entries.at(-1);
  if (
    reply?.kind !== "assistant" ||
    reply.message.stopReason !== "stop" ||
    callsTools(reply.message) ||
    view.questions.some((state) => state.kind === "pending")
  ) {
    return;
  }
  const silent = silentReply(reply.message);
  if (agent === "teacher") {
    return silent ? { reason: "empty-reply", silent } : undefined;
  }
  // After probe_done the closing sentence ends the prober's run; the teacher follows.
  if (phase(view).kind !== "probe") {
    return;
  }
  const before = view.entries.at(-2);
  const working =
    before?.kind === "tool" ||
    (before?.kind === "user" && before.origin === "nudge");
  if (!(silent || working)) {
    return;
  }
  const unprepared =
    view.probePolicy === "source-grounded" && !preparedTarget(view.entries);
  return {
    reason: unprepared ? "probe-unprepared" : "probe-stalled",
    silent,
  };
}

/**
 * The saved entries a provider request carries. Empty replies and nudges that already have their
 * reply stay in the record but leave the wire, so the model never sees a run of stalls and nudges
 * to repeat: session learning_4d7dbc09 replayed two or three earlier empty final replies in each
 * request that produced another one (spec §11).
 */
export function wireEntries(
  entries: readonly TranscriptEntry[]
): TranscriptEntry[] {
  const lastReply = entries.findLastIndex(
    (entry) =>
      entry.kind === "assistant" &&
      entry.message.stopReason !== "error" &&
      entry.message.stopReason !== "aborted"
  );
  return entries.filter((entry, index) => {
    if (entry.kind === "assistant") {
      return !silentReply(entry.message);
    }
    return !(
      entry.kind === "user" &&
      entry.origin === "nudge" &&
      index < lastReply
    );
  });
}
