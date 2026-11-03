export const planets = {
  correctAnswer: "Mercury",
  explanation: "Mercury is the innermost planet.",
  options: [{ label: "Venus" }, { label: "Mercury" }, { label: "Mars" }],
  question: "Which planet is closest to the Sun?",
};

export const multi = {
  correctAnswer: ["a", "b"],
  explanation: "Both claims follow.",
  multiSelect: true,
  options: [
    { label: "A", value: "a" },
    { label: "B", value: "b" },
    { label: "C", value: "c" },
  ],
  question: "Which claims?",
};

export const calculus = {
  correctAnswer: "$f$ need not be differentiable at $a$.",
  explanation:
    "Existing partial derivatives need not give a linear approximation.",
  options: [
    { label: "$f$ is differentiable at $a$." },
    { label: "$f$ need not be differentiable at $a$." },
  ],
  question:
    "All partial derivatives of $f$ exist at $a$. Must $f$ be differentiable there?",
};

export const whitehead = {
  correctAnswer: [":parmenides"],
  explanation:
    "What truly *is* cannot come to be or pass away — the flux is appearance.",
  options: [
    { label: "Being is changeless and complete", value: "parmenides" },
    { label: "Becoming is fundamental", value: "heraclitus" },
    { label: "Split world", value: "split" },
    { label: "Both unreal", value: "both-illusion" },
  ],
  question: "What was Parmenides' claim?",
};

export const slopeOptions = [
  { label: "The slope of the tangent line", value: "slope" },
  { label: "The value of the curve", value: "value" },
];

export const example = {
  correctAnswer: "a",
  explanation:
    "The phase changes twice as fast as $x$; multiply by the sine's slope:\n$$\n\\frac{dy}{dt}=\\cos(2x)\\cdot2\\cdot3=6\\cos(2x)\n$$",
  options: [
    { label: "$6\\cos(2x)$", value: "a" },
    { label: "$2\\cos(2x)$", value: "b" },
    { label: "$3\\cos(2x)$", value: "c" },
  ],
  question:
    "A signal is $y=\\sin(2x)$ and $\\frac{dx}{dt}=3$. What is $\\frac{dy}{dt}$?",
};
