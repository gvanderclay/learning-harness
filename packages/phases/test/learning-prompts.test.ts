import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { Type } from "typebox";
import {
  loadLearningProbePrompt,
  loadSourceGroundedProbePrompt,
  probeTurn,
} from "../src/index.ts";

const pasteExcerpt = /add the folder in the app's Settings or paste/u;
const assessmentOnly = /without planning or teaching/u;
const selectedLabInstructions = /check lab fit|selected lab's/u;
const readGrounding =
  /## Grounding — his material, not his description of it\n\nIf he references a local file, the `read` tool can inspect it directly; PDFs go through the `pdf` tool \(cited brief\)\.$/u;
const unarmedJobs = /`research`/u;
const noLab = /No lab is selected/u;
const noCapabilities =
  // Web availability varies per request; static fragments must be true either way (web-reading-plan §3).
  /no execution or standalone image tools, and no cross-session knowledge-graph tools/u;
const directory = join(import.meta.dirname, "../prompts");
// Owner-approved correction to the copied doctrine (spec §11): the prober's graded tools are
// `probe`/`recall`, not the teacher's `quiz`/`explain`. Reversing each edit must reproduce the
// pinned upstream bytes.
const gradedToolNames = [
  [
    "`probe` or `recall`, whichever the learner’s mechanic armed",
    "the quizzing tool: `quiz` or `explain`, whichever the learner’s mechanic armed",
  ],
  [
    "## 4. Binary-search every strand — `probe` or `recall`",
    "## 4. Binary-search every strand — the quizzing tool",
  ],
] as const;

test("goal prober copies pinned upstream goal/strand reasoning and keeps the base and six shared fragments verbatim", async () => {
  const source = await readFile(
    new URL("fixtures/learnharness-goal-prober.txt", import.meta.url),
    "utf8"
  );
  assert.equal(
    createHash("sha256").update(source).digest("hex"),
    "b6d12a8699e42abc85b89f76410a7d9f74d5b15ddfa4392dfaff9ff7191fdcfc"
  );
  const learning = (await loadLearningProbePrompt(directory)).split(
    "\n\n---\n\n"
  );
  // The base and the six shared fragments, as composed upstream (prompts.test.ts pins the hash).
  const upstream = (
    await readFile(
      new URL("fixtures/learnharness-prober.txt", import.meta.url),
      "utf8"
    )
  ).split("\n\n---\n\n");
  assert.equal(learning.length, 9);
  for (const index of [0, 2, 3, 4, 5, 6, 8]) {
    assert.equal(
      learning[index],
      upstream[index],
      `unchanged fragment ${index}`
    );
  }
  const [, doctrine] = learning;
  assert.ok(doctrine);
  // Goal/strand reasoning stays verbatim; assessment-format.test.ts checks the sole conclusion
  // addition. Grounding keeps upstream's `read` line and drops unarmed pdf/research clauses.
  const beforeConclusion = (text: string) =>
    text.slice(0, text.indexOf("## 5."));
  // Decision §53 adds private-work discipline; all other goal/strand reasoning stays copied.
  const privateWork =
    "Ordinary text is visible in the learner's chat. Short learner-facing statuses such as “I’m reading your notes” are fine. Keep tool diagnostics, checker judgments and reasoning about the learner in private reasoning: never put tool trouble, your reaction to a tool result or checker verdict, your brief/question repair plan, or third-person analysis of the learner in chat. After a correctable refusal, make the next read, repair or check with tools, without narrating it. Use question cards for the next learner decision; explain a genuine access/failure blocker in second person when it needs their action.";
  assert.ok(doctrine.includes(privateWork));
  const restored = gradedToolNames.reduce(
    (value, [ours, original]) => value.replace(ours, original),
    doctrine.replace(`${privateWork}\n\n`, "")
  );
  assert.equal(beforeConclusion(restored), beforeConclusion(source.trim()));
  assert.doesNotMatch(doctrine, assessmentOnly);
  assert.match(doctrine, readGrounding);
  assert.doesNotMatch(doctrine, unarmedJobs);
  assert.doesNotMatch(doctrine, selectedLabInstructions);
  assert.match(learning[7] ?? "", noLab);
  assert.match(learning[7] ?? "", noCapabilities);
  assert.match(learning[7] ?? "", pasteExcerpt);
  const fileTool = (name: string) => ({
    description: name,
    execute: () => Promise.reject(new Error("not run")),
    label: name,
    name,
    parameters: Type.Object({}),
  });
  for (const mechanics of ["choice", "recall"] as const) {
    const gate = () => ({
      conclusion: null,
      pendingQuestions: 0,
      source: { assistantId: "a", ordinal: 0 },
    });
    const prompt = learning.join("\n\n---\n\n");
    const quizzing = mechanics === "choice" ? "probe" : "recall";
    assert.deepEqual(
      probeTurn(prompt, mechanics, gate).tools.map((tool) => tool.name),
      [quizzing, "ask_user_question", "probe_done"]
    );
    // Upstream createProberTools order: quizzing, ask, learner files, then probe_done.
    assert.deepEqual(
      probeTurn(
        prompt,
        mechanics,
        gate,
        ["read", "ls", "find", "grep"].map(fileTool)
      ).tools.map((tool) => tool.name),
      [
        quizzing,
        "ask_user_question",
        "read",
        "ls",
        "find",
        "grep",
        "probe_done",
      ]
    );
  }
});

test("the prober doctrine names the graded tools every probe session is armed with", async () => {
  const historical = await loadLearningProbePrompt(directory);
  const grounded = await loadSourceGroundedProbePrompt(directory);
  for (const prompt of [historical, grounded]) {
    assert.ok(
      prompt.includes(
        "`probe` or `recall`, whichever the learner’s mechanic armed"
      )
    );
    assert.ok(
      prompt.includes("## 4. Binary-search every strand — `probe` or `recall`")
    );
    assert.ok(!prompt.includes("quizzing tool: `quiz` or `explain`"));
    assert.ok(!prompt.includes("— the quizzing tool"));
  }
});

const boundedLead =
  "A truncated listing, or a directory or document whose title fits the goal, is a lead to follow before you judge coverage";
const boundedAbsence =
  "A bounded search that comes back empty is not evidence that the material is absent.";
const webScopeReading =
  "Follow relevant unit, concept or technology links when the page does not support a needed strand or the next diagnostic difficulty.";
const webGapAfterReading =
  "Use the most relevant leads for that support need, not an exhaustive crawl; if support is still missing, say which pages you read.";
const partialHeading = "## Partial coverage";
const partialClaim =
  "a missing level rubric, certification benchmark or whole-goal map limits the claim and the conclusion";
const bracketing = "Assess only strands you actually bracketed.";
const criterionIds =
  "Name in `criterionIds` only criteria your accepted brief contains";
const logistics =
  "Locating and reading permitted material stays your job, not the learner's.";
const noSilentFallback =
  "Never fall back to general practice silently, and never keep searching without bound.";
const staleQuotaInstructions = [
  /\bquota\b/iu,
  /\bbudget\b/iu,
  /budget is exhausted/u,
  /Retry or Continue/u,
  /starts a new budget/u,
  /stop and end the turn/u,
  /At most three checker requests/u,
];
const mandatoryFetch = /one (?:page|fetch) per strand/iu;
const readingRetryCap =
  /(?:at most|maximum of) \d+ (?:pages|fetches|retries)/iu;
const historicalQuota = /\bquota\b|\bbudget\b/iu;
const staleWebOffsets =
  /bodyStart|catalog gives the body range|counting|start\/end are UTF-16/u;

test("the new-policy prompt names bounded lead-following and partial coverage (text contract, not behavioral proof)", async () => {
  const grounded = await loadSourceGroundedProbePrompt(directory);
  const historical = await loadLearningProbePrompt(directory);
  for (const line of [
    boundedLead,
    boundedAbsence,
    webScopeReading,
    webGapAfterReading,
    partialHeading,
    partialClaim,
    bracketing,
    criterionIds,
    logistics,
    noSilentFallback,
    "For local material, start with `ls` (no path) to see the allowed folders",
    "Read local files directly; do not `web_fetch` web copies of files you can already read locally.",
    'For local text, cite e.g. `{handle: "s1", lineStart: 12, lineEnd: 18}`',
    "Legacy `start`/`end` character offsets still resolve, but use line ranges for new citations.",
    "A fetched web page can support a criterion; web_search results are discovery only, never support.",
    'For a fetched web page, cite `{handle: "wN", view: "page"}`',
    "Local text evidence uses inclusive file line ranges within a saved read window; PDF evidence still requires an existing code-verified quote.",
    "Legacy web quote references still work, but future checks supply that saved page, not just the quote.",
    "A refused citation, check or commit is a correction to make in the same turn",
    "Conclude on the stopping doctrine, not on tool refusals.",
  ]) {
    assert.ok(grounded.includes(line), `missing prompt contract: ${line}`);
  }
  assert.doesNotMatch(grounded, staleWebOffsets);
  const webBullet = grounded
    .split("\n")
    .find((line) => line.startsWith("- When web tools are available,"));
  assert.ok(webBullet);
  assert.ok(webBullet.includes(webScopeReading));
  assert.ok(webBullet.includes(webGapAfterReading));
  // The historical and new-learning baseline composition keeps its own bytes.
  for (const line of [
    boundedLead,
    boundedAbsence,
    partialHeading,
    partialClaim,
    logistics,
  ]) {
    assert.equal(
      historical.includes(line),
      false,
      `historical prompt changed: ${line}`
    );
  }
  // Order: doctrine, the preparation addition, the exact-question check, then shared voice.
  const headings = [
    "# The probe",
    "# Ground the probe in the learner's material",
    "# Check the exact question before it is shown",
    "## Voice",
  ];
  let previous = -1;
  for (const heading of headings) {
    const at = grounded.indexOf(heading);
    assert.ok(at > previous, `prompt section out of order: ${heading}`);
    previous = at;
  }
  // The server-authored consent face is unchanged.
  assert.ok(grounded.includes("The server writes the fixed choice card"));
});

test("the new-policy prompt omits quota, budget and exhaustion instructions and keeps the historical composition unchanged (text contract, not behavioral proof)", async () => {
  const grounded = await loadSourceGroundedProbePrompt(directory);
  const historical = await loadLearningProbePrompt(directory);
  for (const pattern of staleQuotaInstructions) {
    assert.doesNotMatch(
      grounded,
      pattern,
      `stale quota instruction: ${pattern}`
    );
  }
  // The historical prompt keeps its own nine-part composition and no quota language.
  assert.equal(historical.split("\n\n---\n\n").length, 9);
  assert.doesNotMatch(historical, historicalQuota);
  assert.ok(historical.includes("## 5."));
});

test("the new-policy prompt explains the brief gate and the next action when tools are absent", async () => {
  const grounded = await loadSourceGroundedProbePrompt(directory);
  const historical = await loadLearningProbePrompt(directory);
  const gate =
    "`probe_question_check`, `probe`, `recall` and `probe_done` are offered only after a `probe_prepare` commit is accepted.";
  const next =
    "Their absence means commit the brief next, not that diagnostics are unavailable; never tell the learner that tools are missing.";
  for (const line of [gate, next]) {
    assert.ok(grounded.includes(line), `missing prompt contract: ${line}`);
    assert.equal(historical.includes(line), false);
  }
});

test("evidence depth and support repair follow diagnostic need without changing copied bracketing (text contract, not behavioral proof)", async () => {
  const grounded = await loadSourceGroundedProbePrompt(directory);
  const historical = await loadLearningProbePrompt(directory);
  const depth = "Reason out the needed strands before committing the brief.";
  const fields = "The brief holds:";
  assert.ok(grounded.indexOf(depth) < grounded.indexOf(fields));
  for (const line of [
    depth,
    "For each sourced criterion, choose sources that support its observable expectation at the difficulty the goal needs: the mechanism, trade-off or worked case, not just a concept label.",
    "Inspect the material already read first.",
    "When it lacks that depth and web tools are available, follow the relevant concept or technology links, or search and fetch suitable support.",
    "An overview can be sufficient; a page count is not the test.",
    "For an incorrect or ambiguous question, correct the question.",
    "For missing source support, inspect the read source for the omitted principle first; if it is not there, follow relevant deeper links or search and read supporting material with the available tools.",
    "Cite the new passage in `evidence` for the same criterion and check again without replacing the brief.",
    "After a correct answer on a strand, make its next question harder than its last correct one: jump sharply on a confident answer, gently on a hesitant one.",
    "If what you have read cannot support that harder question, read further in other allowed local material, then on the web, now rather than asking another same-level or easier variant.",
    "Easier questions are only for finding a floor after a miss, not for collecting more correct answers.",
    "Learner-named material is the starting point, not a source restriction; stay within it only when the learner explicitly says to use nothing else.",
    "Replace the brief only to change, add or remove criteria; replacing voids earlier answers.",
    "Rechecking the same unsupported packet is not a repair.",
    "A support refusal is not evidence of the learner's ceiling and is not a reason to repeat an easier question the learner already answered confidently.",
    "If support remains unavailable, use the existing gap and consent path, narrow the target with the learner, or pause.",
    "A malformed reply or provider failure also issues no receipt; correct the input or retry the failed check rather than claiming acceptance.",
  ]) {
    assert.ok(grounded.includes(line), `missing prompt contract: ${line}`);
    assert.ok(!historical.includes(line), `changed historical prompt: ${line}`);
  }
  assert.ok(
    grounded.indexOf("Choose difficulty before preparing the next check.") <
      grounded.indexOf("## Two steps")
  );
  assert.equal(
    grounded.split("Choose difficulty before preparing the next check.")
      .length - 1,
    1
  );
  // Remove only the two added source-grounded fragments: all baseline/shared bytes survive.
  const baselineParts = historical.split("\n\n---\n\n");
  const groundedParts = grounded.split("\n\n---\n\n");
  assert.deepEqual(
    groundedParts.filter((_, index) => index !== 2 && index !== 3),
    baselineParts
  );
  for (const pattern of [
    mandatoryFetch,
    readingRetryCap,
    ...staleQuotaInstructions,
  ]) {
    assert.doesNotMatch(grounded, pattern);
  }
});

test("learning prompt startup refuses either missing adapted fragment", async (t) => {
  const scratch = join(import.meta.dirname, "../../../.scratch/tmp");
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "learning-prompts-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  await Promise.all(
    [
      "learning-prober/10-probe-doctrine.md",
      "learning-shared/30-learner-files.md",
    ].map(async (missing) => {
      const copy = join(root, missing.split("/")[0] ?? "");
      await cp(directory, copy, { recursive: true });
      await rm(join(copy, missing));
      await assert.rejects(loadLearningProbePrompt(copy), Error);
    })
  );
});
