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

export const descriptions = {
  probe: probeDescription,
  recall: recallDescription,
  ask_user_question:
    "Ask the learner a single question and pause until they answer. NOT graded — there is no correct answer. " +
    "Use when requirements are ambiguous, preferences are needed, a decision would materially affect the lesson, " +
    "or you need an open-ended response. ONE question per turn: call a single ask_user_question, then end your " +
    "turn — his answer determines the next.",
};
