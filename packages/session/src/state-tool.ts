import type { AgentTool } from "@earendil-works/pi-agent-core";
import { phase } from "@learning-harness/phases";
import type { RecordView } from "@learning-harness/record";
import { Type } from "typebox";
import { compactionState } from "./compaction-state.ts";
import { catalogText } from "./probe-evidence.ts";

const DESCRIPTION =
  "Returns the current saved state of this session as data: target revision, current brief and its accepted support, unused receipts, consents, answered-question status, saved handles, plan and position. Call it when you are unsure which handle, receipt or brief is current. It changes nothing.";

/**
 * Read-only state snapshot for stamped sessions (B4). The result is ordinary saved history, so a
 * later request replays it instead of rebuilding it; only the tool's own result is saved.
 */
export function sessionStateTool(view: () => RecordView): AgentTool {
  return {
    description: DESCRIPTION,
    execute: () => {
      const current = view();
      const state = compactionState(current);
      const text =
        current.probePolicy === "source-grounded" &&
        phase(current).kind === "probe"
          ? `${catalogText(current)}\n\n${state}`
          : state;
      return Promise.resolve({
        content: [{ text, type: "text" as const }],
        details: { kind: "session-state" },
      });
    },
    label: "Session state",
    name: "session_state",
    parameters: Type.Object({}, { additionalProperties: false }),
  };
}
