import { LaunchError } from "./live-config.ts";

/** Launch-time choice for new learning only; saved sessions keep their own layout. */
export function liveContextLayout(value: string | undefined): {
  readonly contextLayout?: "event-anchored";
} {
  if (value === "legacy") {
    return {};
  }
  if (value === undefined || value === "" || value === "event-anchored") {
    return { contextLayout: "event-anchored" };
  }
  throw new LaunchError(
    'LH_CONTEXT_LAYOUT must be "event-anchored" or "legacy" (unset or empty defaults to "event-anchored").'
  );
}
