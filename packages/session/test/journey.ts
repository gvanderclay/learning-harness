import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { DurableInput, RecordView } from "@learning-harness/record";
import type { Session } from "../src/index.ts";
import {
  answer,
  askArgs,
  doneArgs,
  id,
  only,
  pending,
  probeArgs,
  settled,
} from "./support.ts";

/** The provider reuses call_1 in every message, so only batch-local matching finds the right call. */
export function journeyResponses(): FauxResponseStep[] {
  return [
    fauxAssistantMessage(
      [
        fauxText("Let's find where your edge is."),
        fauxToolCall("probe", probeArgs, { id: "call_1" }),
      ],
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage(
      fauxToolCall("ask_user_question", askArgs, { id: "call_1" }),
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage(
      [
        fauxToolCall("probe", probeArgs, { id: "call_1" }),
        fauxToolCall("probe_done", doneArgs, { id: "call_2" }),
      ],
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage(
      fauxToolCall("probe_done", doneArgs, { id: "call_1" }),
      {
        stopReason: "toolUse",
      }
    ),
    fauxAssistantMessage(
      "Your edge is bracketed. The teacher plans from here."
    ),
  ];
}

const steps: readonly {
  readonly id: string;
  readonly action: (view: RecordView) => DurableInput;
}[] = [
  { action: () => ({ kind: "message", text: "Start this lab." }), id: "m1" },
  { action: (view) => answer(only(pending(view)), ["many"]), id: "a1" },
  { action: (view) => answer(only(pending(view)), ["Sketch it"]), id: "a2" },
  { action: (view) => answer(only(pending(view)), ["one"]), id: "a3" },
];

/** Drives the journey's learner side. Stops early when a failed save closes the session. */
export async function drive(
  session: Session,
  after?: (step: string) => void
): Promise<"done" | "closed"> {
  for (const step of steps) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: each step answers the question the previous turn asked.
      await session.submit({
        action: step.action(session.view().record),
        id: id(step.id),
      });
      if ((await settled(session)).at(-1)?.type === "error") {
        return "closed";
      }
    } catch {
      return "closed";
    }
    after?.(step.id);
  }
  return "done";
}
