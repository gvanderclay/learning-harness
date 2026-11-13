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

/**
 * Hidden notes the session saves when a completed reply ends a turn it should not end (spec §6.6,
 * §11; decisions.md §31). Worded after LearnHarness's one-time PDF-reader nudge
 * (src/agent/subagents/pdf-reader.ts UNREAD_FINISH_MESSAGE, 713377f) and DeepTutor's empty-round
 * nudge (deeptutor/agents/chat/prompts/en/agentic_chat.yaml finish_empty_nudge, 60fb3bd).
 */
export const NUDGE_TEXT = {
  "empty-reply":
    "This note is from the app, not the learner. Your last reply was empty, with no text and no tool call, so the learner saw nothing. Continue where you left off.",
  "probe-stalled":
    "This note is from the app, not the learner. Your turn ended without a tool call, so the learner has no question to answer and the probe cannot move on. Continue now: pose the next question, after any reading or check it needs, or call probe_done if every strand is bracketed. Ask the learner for anything you need with ask_user_question, not in prose.",
  "probe-unprepared":
    "This note is from the app, not the learner. Your turn ended without a tool call, so the learner has no question to answer and the probe cannot move on. Continue now: commit the diagnostic brief with probe_prepare, after any discovery, reading or scope consent it needs; acceptance makes the graded tools available. Ask the learner for anything you need with ask_user_question, not in prose.",
  "teacher-stalled":
    "This note is from the app, not the learner. Your turn ended without a question tool call, so the learner has no question to answer. Continue now: pose the check for the step you just taught, or the next question if no check is due. If he has reached the goal, use ask_user_question to offer review, go deeper, or stop. Ask the learner for anything you need with ask_user_question, not in prose.",
} as const;
export type NudgeReason = keyof typeof NUDGE_TEXT;
