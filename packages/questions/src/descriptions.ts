const quizExampleBody = {
  question:
    "A signal is $y=\\sin(2x)$ and $\\frac{dx}{dt}=3$. What is $\\frac{dy}{dt}$?",
  options: [
    { label: "$6\\cos(2x)$", value: "a" },
    { label: "$2\\cos(2x)$", value: "b" },
    { label: "$3\\cos(2x)$", value: "c" },
  ],
  explanation:
    "The phase changes twice as fast as $x$; multiply by the sine's slope:\n$$\n\\frac{dy}{dt}=\\cos(2x)\\cdot2\\cdot3=6\\cos(2x)\n$$",
  correctAnswer: "a",
};

const probeDescription =
  "Ask the learner a GRADED question with a known correct answer, then instantly grade and give feedback. " +
  "Unlike ask_user_question (which collects preferences/decisions with no right answer), " +
  "probe always has a " +
  "correct answer supplied by you, marks the learner's selection right/wrong, reveals the correct answer, and " +
  "can show an explanation. Options-only: single-select or multi-select, plus an automatic 'I don't know' " +
  "choice so the learner can signal a genuine gap instead of guessing. An always-present optional thinking " +
  "field lets the learner attach his reasoning to ANY answer; it reaches you only when non-empty. " +
  "No free-text answers — for non-graded questions use ask_user_question instead. " +
  "ONE question per turn: call a single probe, then end your turn — his answer determines the next." +
  "\nExample arguments — copy the escaping exactly: inside JSON strings a LaTeX backslash is \\\\ and a newline is \\n.\n```json\n" +
  JSON.stringify(quizExampleBody, null, 2) +
  "\n```";

const recallDescription =
  "Ask the learner to EXPLAIN something in his own words — a graded check with NO options: he types a free-text " +
  "answer. Unlike ask_user_question (no right answer), recall always has one. THE COMMITMENT RULE: " +
  "correctAnswer is the FULL correct answer in your own words, reasoning included, COMMITTED before he ever " +
  "sees the question. When his answer returns, grade it strictly against the commitment — never revise it " +
  "after seeing his words. He sees the committed answer on submit. " +
  "ONE question per turn: call a single recall, then end your turn — his answer determines the next.";

// Teacher mechanical descriptions copied from LearnHarness tools.ts at
// 713377f366771e3e4730e6acd1bc290e0ebc6d6e. Prober text above is unchanged.
function quizDescription(delta: {
  name: "quiz" | "probe";
  nodeId: boolean;
  types: boolean;
}): string {
  const base =
    "Ask the learner a GRADED question with a known correct answer, then instantly grade and give feedback. " +
    "Unlike ask_user_question (which collects preferences/decisions with no right answer), " +
    delta.name +
    " always has a " +
    "correct answer supplied by you, marks the learner's selection right/wrong, reveals the correct answer, and " +
    "can show an explanation. Options-only: single-select or multi-select, plus an automatic 'I don't know' " +
    "choice so the learner can signal a genuine gap instead of guessing. An always-present optional thinking " +
    "field lets the learner attach his reasoning to ANY answer; it reaches you only when non-empty. " +
    "No free-text answers — for non-graded questions use ask_user_question instead. " +
    (delta.types
      ? "Every call declares `type` — the question's role in the teaching cycle; the field's own description says when each kind fires. "
      : "") +
    (delta.nodeId
      ? "Set `nodeId` (required) to the plan node this question is about — validated at call time against the session's plan map. For off-map checks use ask_user_question. "
      : "") +
    "ONE question per turn: call a single " +
    delta.name +
    ", then end your turn — his answer determines the next.";
  // Phase-correct shape: the teach example LEADS with the required pair
  // (type, nodeId — the 2026-10-09 drop-order ruling); the probe example
  // carries no phase metadata at all, exactly like the probe schema.
  const example = delta.nodeId
    ? { type: "check" as const, nodeId: "chain-rule", ...quizExampleBody }
    : quizExampleBody;
  return (
    base +
    "\nExample arguments — copy the escaping exactly: inside JSON strings a LaTeX backslash is \\\\ and a newline is \\n.\n```json\n" +
    JSON.stringify(example, null, 2) +
    "\n```" +
    (delta.nodeId
      ? " The example's nodeId is illustrative — copy an exact id from this session's plan_init."
      : "")
  );
}

/** The explain mechanics (free-recall quizzing): the commitment rule is
 *  the GRADING CONTRACT — mechanics, not doctrine. The softer doctrine
 *  (near-miss reading, genuine gaps) lives in the shared prompt chunk.
 *  `name`: the teach tool self-references as explain, the probe variant
 *  as recall (owner 2026-10-09). */
function explainDescription(
  name: "explain" | "recall",
  nodeId: boolean
): string {
  return (
    "Ask the learner to EXPLAIN something in his own words — a graded check with NO options: he types a free-text " +
    "answer. Unlike ask_user_question (no right answer), " +
    name +
    " always has one. THE COMMITMENT RULE: " +
    "correctAnswer is the FULL correct answer in your own words, reasoning included, COMMITTED before he ever " +
    "sees the question. When his answer returns, grade it strictly against the commitment — never revise it " +
    "after seeing his words. He sees the committed answer on submit. " +
    (nodeId
      ? "Set `nodeId` (required) to the plan node this question is about — validated at call time against the session's plan map. "
      : "") +
    "ONE question per turn: call a single " +
    name +
    ", then end your turn — his answer determines the next."
  );
}

export const descriptions = {
  probe_finish_choice:
    "Offer the fixed saved assessment-limits choice; the server builds its card.",
  quiz: quizDescription({ name: "quiz", nodeId: true, types: true }),
  explain: explainDescription("explain", true),
  probe: probeDescription,
  recall: recallDescription,
  probe_source_gap:
    "Offer the learner the fixed source-gap choice when no usable material covers part of the goal. " +
    "The server builds the card; supply only the current target revision and the saved gap id.",
  ask_user_question:
    "Ask the learner a single question and pause until they answer. NOT graded — there is no correct answer. " +
    "Use when requirements are ambiguous, preferences are needed, a decision would materially affect the lesson, " +
    "or you need an open-ended response. ONE question per turn: call a single ask_user_question, then end your " +
    "turn — his answer determines the next.",
};
