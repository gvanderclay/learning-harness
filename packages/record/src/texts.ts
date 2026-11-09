/** LearnHarness src/core/contracts/chat.ts HANDOFF_TEXT, commit dc4c398, plus the
 * course-overview presentation clause (owner, 2026-11-08; spec §11). */
export const HANDOFF_TEXT =
  "Next: plan the full teaching arc from my current understanding to the goal understanding. " +
  "Apply the teaching methodology in your system prompt, and find the optimal way to teach me this. " +
  "Find the unconditional truths, plan the motivated derivations/discoveries, so every reasoning step has to land as obviously true. " +
  "Take your time here and really think this through. " +
  "When it's genuinely reasoned out, call plan_init and present the plan as a short high-level overview of my course (a few sentences or a short list, not an essay), without restating what the map shows; I'll accept it or ask for changes.";

/** LearnHarness src/core/native-messages.ts INTERRUPTED_TEXT, commit dc4c398, verbatim. */
export const QUESTION_INTERRUPTED_TEXT =
  "The question was interrupted — the learner never answered; continue without holding a result for it.";

/** Spike recovery INTERRUPTED_TEXT (see git history); LearnHarness has none for other tools (spec §11). */
export const TOOL_INTERRUPTED_TEXT =
  "The tool call was interrupted: the backend stopped before it returned a result, so whether it ran, fully or partly, is unknown. " +
  "Before calling a tool with side effects again, inspect the current state to see what it already did.";

/** Sent only when Continue follows a completed assistant message, which Agent.continue cannot start from. */
export const RESUME_TEXT = "Continue where you left off.";
