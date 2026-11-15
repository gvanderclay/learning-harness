import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  canonicalMermaid,
  loadLearningProbePrompt,
  loadTeacherPrompt,
  PLAN_INIT_DESCRIPTION,
  PLAN_NODE_IDS_REMINDER,
  planInitTool,
  probeDoneTool,
  teacherTurn,
} from "../src/index.ts";

const directory = join(import.meta.dirname, "../prompts");
const SEPARATOR = "\n\n---\n\n";
const RESEARCH_CLAUSE = "dispatch research to check it";
const patterns = {
  cacheMiss: /cache-miss/u,
  cycle: /would create a cycle/u,
  dispatchResearch: /dispatch research/u,
  empty: /The plan is empty/u,
  handoffOpening:
    /^Conclude the probing phase and hand off to the teaching phase\./u,
  header: /expected the header/u,
  labList: /`lab_list`/u,
  labRead: /`lab_read`/u,
  labTools: /lab_list|lab_read/u,
  learnerField:
    /The learner sees `assessment\.forLearner`; the teacher plans from the strands and summary/u,
  liveStream: /streams to the learner live/u,
  nodeField: /"nodeId"/u,
  noInitialLab: /No lab is selected/u,
  noKnowledgeGraph: /no cross-session knowledge-graph tools/u,
  notChosen: /does not choose it/u,
  predictionField: /"predict"/u,
  slug: /must be a lowercase slug/u,
  staleSizeLimit: /5–15|one reasoning step per node/u,
  // Web tools are conditional; planning must not claim they are always absent (plan §3).
  uncertainty:
    /settle the doubt with the tools available, or flag it to him plainly/u,
  unknownNode:
    /nodeId "missing-node" matches no node in this session's plan map/u,
};

// Owner-approved corrections to copied teacher text (spec §11): name the graded tool the
// mechanic armed instead of always `quiz`, and state the subject's needed size without a
// capacity promise. Reversing each edit must reproduce the pinned upstream bytes.
const teachingToolNames = [
  [
    "with the graded tool the mechanic armed — `quiz` on choice, `explain` on recall.",
    "with `quiz`.",
  ],
  [
    "use the graded tool the mechanic armed (`quiz` on choice, `explain` on recall), not `ask_user_question`",
    "use `quiz`, not `ask_user_question`",
  ],
  [
    "which on choice you then frame as options",
    "which you then frame as options",
  ],
] as const;
const planSize = [
  [
    "- As many nodes as the subject needs — elaborate is fine, wrong is not.",
    "- No size ceiling: as many nodes as the subject genuinely needs — elaborate is fine, wrong is not.",
  ],
] as const;

function restored(
  text: string,
  edits: readonly (readonly [string, string])[]
): string {
  return edits.reduce(
    (value, [ours, upstream]) => value.replace(ours, upstream),
    text
  );
}

async function upstreamTeacher(): Promise<string[]> {
  const source = await readFile(
    new URL("fixtures/learnharness-teacher.txt", import.meta.url),
    "utf8"
  );
  assert.equal(
    createHash("sha256").update(source).digest("hex"),
    "e05ad9d8842eafd39496437a8b3b8ae6821cf1ea83dd23c43bfd8f592e824298"
  );
  return source.split(SEPARATOR);
}

test("teacher prompt copies upstream 713377f teacher composition, omitting absent-capability fragments", async () => {
  const upstream = await upstreamTeacher();
  // base, 05, 10, 20, 28, 30, 40-jobs, 50-demos, 55-images, then seven shared fragments
  assert.equal(upstream.length, 16);
  const ours = (await loadTeacherPrompt(directory)).split(SEPARATOR);
  assert.equal(ours.length, 15);
  assert.equal(ours[0], upstream[0], "shared base");
  for (const index of [1, 3, 5]) {
    assert.equal(
      restored(ours[index] ?? "", teachingToolNames),
      upstream[index],
      `teacher fragment ${index}`
    );
  }
  const persistence =
    " After his answer, keep going through the teaching for that step and end your turn with the next question tool call, never with prose alone. When he has reached the goal, end the closing turn with `ask_user_question` offering what comes next: review, go deeper, or stop.\n\n";
  assert.equal(
    ours[4]?.replace(persistence, " "),
    upstream[4],
    "prediction doctrine differs only by the approved persistence addition"
  );
  const planning = ours[2] ?? "";
  const upstreamPlanning = upstream[2] ?? "";
  assert.ok(upstreamPlanning.includes(RESEARCH_CLAUSE));
  assert.doesNotMatch(planning, patterns.dispatchResearch);
  assert.match(planning, patterns.uncertainty);
  const withoutLine = (text: string) =>
    text
      .split("\n")
      .filter((line) => !line.startsWith("- Scope the field"))
      .join("\n");
  assert.equal(
    restored(withoutLine(planning), planSize).replace(
      "with `ask_user_question` before teaching",
      "before teaching"
    ),
    withoutLine(upstreamPlanning)
  );
  for (const absent of [
    "## Background research",
    "## Interactive demos",
    "show_image",
  ]) {
    assert.ok(upstream.join(SEPARATOR).includes(absent));
    assert.ok(!ours.join(SEPARATOR).includes(absent), absent);
  }
  // Seven shared fragments: six verbatim; learner files replaced by a teacher variant that names
  // the bounded course tools. The prober's variant names none.
  const learning = (await loadLearningProbePrompt(directory)).split(SEPARATOR);
  for (const index of [0, 1, 2, 3, 4, 6]) {
    assert.equal(
      ours[8 + index],
      upstream[9 + index],
      `shared fragment ${index}`
    );
    assert.equal(ours[8 + index], learning[2 + index]);
  }
  const visual = ours[7] ?? "";
  const upstreamVisual = (upstream[7] ?? "")
    .split("### `visual` — precise static figures\n\n")[1]
    ?.split("\n\n")[0];
  assert.ok(upstreamVisual, "the copied fixture contains the visual doctrine");
  assert.ok(
    visual.includes(
      upstreamVisual.replace("A background sub-agent", "A sub-agent")
    )
  );
  assert.ok(visual.includes("The call is awaited"));
  assert.ok(visual.includes("A text-only model cannot inspect a render"));
  const material = ours[13] ?? "";
  assert.notEqual(material, upstream[14]);
  assert.match(material, patterns.labList);
  assert.match(material, patterns.labRead);
  assert.match(material, patterns.notChosen);
  assert.match(material, patterns.noKnowledgeGraph);
  assert.doesNotMatch(learning[7] ?? "", patterns.labTools);
  assert.match(learning[7] ?? "", patterns.noInitialLab);
});

test("teacher planning follows a learner-named track before own-knowledge scoping", async () => {
  const planning =
    (await loadTeacherPrompt(directory)).split(SEPARATOR)[2] ?? "";
  const scope =
    planning.split("\n").find((line) => line.startsWith("- Scope the field")) ??
    "";
  for (const instruction of [
    "when he has named a published track, course or page to follow, the plan is that track",
    "If you can fetch pages, read its outline first (and the unit pages you need), rather than scoping from memory",
    "make the plan's nodes its units in its order, skipping or compressing units the probe shows he already holds and saying so",
    "when presenting the plan name the track and link the pages each part comes from",
    "His starting point from the probe decides emphasis and pace within the track, not a different curriculum; the minimal tree applies within it, with nothing off the path to his goal added",
    "If you cannot fetch it, say so plainly before planning from your own knowledge",
    "Otherwise, scope the field from your own knowledge: its core concepts",
  ]) {
    assert.ok(scope.includes(instruction), instruction);
  }
});

test("teacher names the graded tool the mechanic armed instead of always quiz", async () => {
  const teaching =
    (await loadTeacherPrompt(directory)).split(SEPARATOR)[3] ?? "";
  assert.ok(
    teaching.includes(
      "with the graded tool the mechanic armed — `quiz` on choice, `explain` on recall."
    )
  );
  assert.ok(
    teaching.includes(
      "use the graded tool the mechanic armed (`quiz` on choice, `explain` on recall), not `ask_user_question`"
    )
  );
  assert.ok(!teaching.includes("every step, with `quiz`"));
  assert.ok(!teaching.includes("use `quiz`, not `ask_user_question`"));
});

test("teacher planning states the subject's needed size without a capacity promise", async () => {
  const planning =
    (await loadTeacherPrompt(directory)).split(SEPARATOR)[2] ?? "";
  assert.ok(
    planning.includes(
      "- As many nodes as the subject needs — elaborate is fine, wrong is not."
    )
  );
  assert.ok(!planning.includes("No size ceiling"));
});

test("plan_init waits for planning and its source reading, not just probe completion", () => {
  assert.ok(
    PLAN_INIT_DESCRIPTION.includes(
      "Call once after planning and any source reading it needs, to present the map"
    )
  );
  assert.ok(
    !PLAN_INIT_DESCRIPTION.includes("Call once right after the probe concludes")
  );
});

test("teacher persists through the step to a question and closes the goal with a choice", async () => {
  const prompt = await loadTeacherPrompt(directory);
  for (const sentence of [
    "After his answer, keep going through the teaching for that step and end your turn with the next question tool call, never with prose alone.",
    "When he has reached the goal, end the closing turn with `ask_user_question` offering what comes next: review, go deeper, or stop.",
    "Ask, then end your turn — his answer determines the next.",
    "Ask him to confirm the plan with `ask_user_question` before teaching begins.",
  ]) {
    assert.ok(
      prompt.includes(sentence),
      `missing prompt contract: ${sentence}`
    );
  }
});

test("teacher lab help follows the Crux ladder and answers tooling directly", async () => {
  const prompt = await loadTeacherPrompt(directory);
  assert.ok(
    prompt.includes(
      "On the lab's Crux: hints, then a question that surfaces the wrong belief, then the answer in one sentence only when asked. On tooling: direct answers."
    ),
    "the lab help ladder must distinguish Crux from tooling"
  );
});

test("teacher waits for the learner's gap explanation before a tagged transfer check", async () => {
  const prompt = await loadTeacherPrompt(directory);
  const gap = prompt.indexOf(
    "Ask him to explain the gap between his prediction and the result, and wait for his reply."
  );
  const transfer = prompt.indexOf(
    'Then pose one transfer check with `quiz` or `explain`, tagged with `nodeId` and `type: "check"`'
  );
  assert.ok(gap >= 0, "the learner explains the gap in a separate exchange");
  assert.ok(transfer > gap, "the transfer check follows that exchange");
  assert.ok(prompt.includes("If there is no gap, ask why the result matched."));
  assert.ok(prompt.includes("Repair a miss before continuing."));
  assert.ok(!prompt.includes("discuss the gap, then pose one check"));
});

test("teacher measured runs require complete predictions and bounded evidence", async () => {
  const prompt = await loadTeacherPrompt(directory);
  for (const instruction of [
    "You write no code and edit no files",
    "a number or yes/no outcome, confidence %, and because",
    "Ask for any missing part before the run",
    "keep your own expected numbers private until his prediction is written",
    "conversationally with `ask_user_question`, without grading it",
    'A run forecast is not a `type: "predict"` question; its answer is not known yet.',
    "If `## Who writes` is missing, propose this split and get his agreement before work",
    "he writes predictions and observations and runs the existing code; no code changes",
    "pasted summary/logs or `read` of a learner-named run file inside an allowed folder",
    "a denied read falls back to paste or Settings",
    "Have him record observations in `## Results`",
    "Ask which run and time window the evidence covers",
    "a filename does not establish freshness",
    "as supplied at selection are earlier records",
    "Historical spec Results are not a fresh run",
    "Ask for missing evidence before interpreting the result",
    "A summary metric alone cannot establish the mechanism behind it",
    "latency alone does not show fetch coalescing); ask for the evidence that does",
  ]) {
    assert.ok(prompt.includes(instruction), instruction);
  }
  assert.ok(!prompt.includes("this one-run experiment"));
});

test("teacher registry: the mechanic's tagged question tool, ask_user_question and plan_init", () => {
  for (const [mechanics, quizzing] of [
    ["choice", "quiz"],
    ["recall", "explain"],
  ] as const) {
    const turn = teacherTurn("teacher prompt", mechanics, () => ["a"]);
    assert.equal(turn.kind, "teacher");
    assert.equal(turn.systemPrompt, "teacher prompt");
    assert.deepEqual(
      turn.tools.map((tool) => tool.name),
      [quizzing, "ask_user_question", "plan_init"]
    );
    const parameters = JSON.stringify(turn.tools[0]?.parameters);
    assert.match(parameters, patterns.nodeField);
    assert.match(parameters, patterns.predictionField);
  }
});

test("teacher quiz execute rejects a tag outside the supplied map with upstream's correctable text", async () => {
  const turn = teacherTurn("t", "choice", () => ["cache-miss"]);
  const [quiz] = turn.tools;
  assert.ok(quiz);
  const input = {
    correctAnswer: "many",
    explanation: "Concurrent misses all reach the database.",
    nodeId: "missing-node",
    options: [
      { label: "One", value: "one" },
      { label: "Many", value: "many" },
    ],
    question: "How many readers hit the database?",
    type: "check",
  };
  const refused = await quiz.execute("call", input);
  assert.equal(refused.isError, true);
  const [block] = refused.content;
  assert.ok(block?.type === "text");
  assert.match(block.text, patterns.unknownNode);
  assert.match(block.text, patterns.cacheMiss);
  const posed = await quiz.execute("call", { ...input, nodeId: "cache-miss" });
  assert.notEqual(posed.isError, true);
});

test("plan_init saves a validated map and returns correctable errors for invalid graphs", async () => {
  const tool = planInitTool();
  assert.doesNotMatch(PLAN_INIT_DESCRIPTION, patterns.staleSizeLimit);
  const ok = await tool.execute("p", {
    mermaid:
      'graph TD\n  misses[Cache misses] --> expiry["Expiry "storms""]\n  expiry --> fix[Single flight]',
  });
  assert.equal(ok.isError, undefined);
  assert.deepEqual(ok.details, {
    ok: true,
    tree: {
      edges: [
        { from: "misses", to: "expiry" },
        { from: "expiry", to: "fix" },
      ],
      nodes: [
        { id: "misses", title: "Cache misses" },
        { id: "expiry", title: 'Expiry "storms"' },
        { id: "fix", title: "Single flight" },
      ],
      version: 1,
    },
  });
  const [okBlock] = ok.content;
  assert.ok(okBlock?.type === "text");
  assert.deepEqual(JSON.parse(okBlock.text), {
    nodeIds: ["misses", "expiry", "fix"],
    ok: true,
    reminder: PLAN_NODE_IDS_REMINDER,
  });
  assert.ok(ok.details.ok);
  assert.equal(
    canonicalMermaid(ok.details.tree),
    'graph TD\n  n0["Cache misses"]\n  n1["Expiry #quot;storms#quot;"]\n  n2["Single flight"]\n  n0 --> n1\n  n1 --> n2'
  );
  // A slug that is a Mermaid keyword parses as a plan node; the render source aliases it.
  const keyword = await tool.execute("p", {
    mermaid: "graph TD\n  graph --> end",
  });
  assert.ok(keyword.details.ok);
  assert.equal(
    canonicalMermaid(keyword.details.tree),
    'graph TD\n  n0["graph"]\n  n1["end"]\n  n0 --> n1'
  );
  await Promise.all(
    (
      [
        ["graph TD\n  Bad.Id[Title]", patterns.slug],
        ["graph TD\n  a --> b\n  b --> a", patterns.cycle],
        ["", patterns.empty],
        ["flowchart XY\n  a", patterns.header],
      ] as const
    ).map(async ([mermaid, problem]) => {
      const refused = await tool.execute("p", { mermaid });
      assert.equal(
        refused.isError,
        undefined,
        "a refusal is a result the model retries on"
      );
      assert.equal(refused.details.ok, false);
      assert.ok(!refused.details.ok);
      assert.match(refused.details.error, problem);
      const [block] = refused.content;
      assert.ok(block?.type === "text");
      assert.deepEqual(JSON.parse(block.text), refused.details);
    })
  );
  // No artificial node bound: the method says as many nodes as the subject needs.
  const many = Array.from(
    { length: 40 },
    (_, index) => `n${index} --> n${index + 1}`
  );
  const large = await tool.execute("p", {
    mermaid: ["graph TD", ...many].join("\n"),
  });
  assert.ok(large.details.ok && large.details.tree.nodes.length === 41);
});

test("probe_done preserves the upstream handoff with a learner-display acknowledgment", async () => {
  const gate = () => ({
    conclusion: null,
    pendingQuestions: 0,
    source: { assistantId: "a", ordinal: 0 },
  });
  const input = {
    assessment: {
      forLearner: "- You know s.",
      strands: [{ assessment: "a", strand: "s" }],
    },
  };
  const teacher = probeDoneTool(gate);
  assert.match(teacher.description, patterns.handoffOpening);
  assert.match(teacher.description, patterns.learnerField);
  assert.doesNotMatch(teacher.description, patterns.liveStream);
  const handed = await teacher.execute("x", input);
  const [handedBlock] = handed.content;
  assert.ok(handedBlock?.type === "text");
  assert.equal(
    handedBlock.text,
    "Assessment recorded — the learner’s starting point is available now and the teacher plans from the full assessment. Say your closing sentence and end your turn; the teaching phase takes over from here."
  );
});
