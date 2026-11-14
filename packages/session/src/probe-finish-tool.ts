import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  finishChoiceInputSchema,
  placeholder,
} from "@learning-harness/questions";

/** Admission owns the fixed saved face; the ordinary question stopper owns the turn. */
export function probeFinishTool(): AgentTool<typeof finishChoiceInputSchema> {
  return {
    description:
      "Offer the learner a fixed partial-finish choice naming the exact unmeasured bounds. Supply the proposed assessment and completion with kind: partial, leaving partialChoice out. After its exact saved Begin teaching answer, call probe_done now with the same partial completion and omit partialChoice; the server resolves approval for these limits. Assessment wording may change. Continue diagnosis and Pause here keep the probe open.",
    execute: () => Promise.resolve(placeholder()),
    executionMode: "sequential",
    label: "Choose assessment limits",
    name: "probe_finish_choice",
    parameters: finishChoiceInputSchema,
  };
}
