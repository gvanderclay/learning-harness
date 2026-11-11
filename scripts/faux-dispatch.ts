import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { isGroundedProbeRequest } from "../packages/session/test/helpers/grounded-probe.ts";

/**
 * Scroll-preview mode dispatch, shared by scripts/faux-app.ts and its headless regression.
 * The source-grounded journey is selected before the ordinary scroll teaching response; the
 * preview's long-reading response remains the fallback for every other request.
 */
export function scrollPreviewDispatch(
  grounded: FauxResponseFactory,
  ordinary: FauxResponseFactory,
  context: Parameters<FauxResponseFactory>[0],
  options: Parameters<FauxResponseFactory>[1],
  state: Parameters<FauxResponseFactory>[2],
  model: Parameters<FauxResponseFactory>[3]
): AssistantMessage | Promise<AssistantMessage> {
  return isGroundedProbeRequest(context)
    ? grounded(context, options, state, model)
    : ordinary(context, options, state, model);
}
