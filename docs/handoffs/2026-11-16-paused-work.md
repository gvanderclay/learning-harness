# Paused work: where everything stands

Written 16 November 2026 (local), when the owner froze all implementation to plan the curriculum builder. State below was checked against the repository at the time of writing. Verify it again before resuming: line numbers and worktrees drift.

Fuller running log: `.pi/notes/task.md` (same facts, in time order).

## 1. Repository state

- **main = `30a0066`** ("Prioritize bounded same-criterion probe escalation"). Working tree clean except an untracked `.impeccable/` folder (config for the design skill; not part of this work).
- **No git remote is configured** (`git remote -v` prints nothing). Nothing has been pushed anywhere. The owner's standing instruction: do not push without an explicit word.
- `just check` last passed on this exact tree (in the `prober-escalation` worktree, then fast-forwarded to main).
- No backend, live-drive or background job is running. All delegates have finished.

| Branch | Commit | Worktree | Status |
|---|---|---|---|
| `main` | `30a0066` | main checkout | current |
| `read-path-refusal` | `47f6502` | `../learning-harness__worktrees/read-path-refusal` (clean) | **On hold, unmerged** (section 3) |
| `prober-escalation` | `30a0066` | `../learning-harness__worktrees/prober-escalation` (clean) | Merged. Worktree and branch can be removed |
| `question-evidence-without-rebrief` | `522dbf6` | `../learning-harness__worktrees/question-evidence-without-rebrief` (clean) | Already an ancestor of main. Worktree and branch can be removed |
| `e4-prepare-shapes` | `571588a` | none | Spike test only. Deliberately unmerged (decision §58) |
| `spike-pi-durable`, `spike-webpage` | `8813f49`, `5e7eec6` | none | Older spikes, not part of this work; not examined |

Cleanup when resuming (not done, because of the freeze): `git worktree remove` then `git branch -d` for `prober-escalation` and `question-evidence-without-rebrief`.

## 2. What landed on main in this effort

The plan is `.scratch/specs/context-prompt-plan/README.md`. Landed, newest first:

- `30a0066` decision §61: after a correct answer, ask a harder follow-up on the same criterion before switching. **Did not achieve its aim; see section 4.**
- `08e9d24` / `c860985` decision §60 (ticket B7): the prober's tool list stays the same before and after the brief.
- `601a264` decision §59 (ticket B9): new sessions from `just app-live` and `just live-drive start` use the event-anchored layout by default. `LH_CONTEXT_LAYOUT=legacy` goes back.
- `e462e3e` decision §58 (ticket E4): `probe_prepare` keeps its flat input shape. The union schema failed 0 of 24 on two OpenAI models.
- `fdda94e` / `6209136` / `5a5a0ff` decision §57 (tickets E5, E7): source results are labelled, and read results carry `N|` line numbers in probe requests.
- `097502c` / `9782bab` decision §56: builds and checks run at lower priority; `LH_TEST_JOBS`.
- Earlier: tickets A1 to A4, B1 to B5, B8, D2, E1, E2, E3, E6.

Verified live (one run each unless stated; DeepSeek through Mistral):
- The new layout is append-only: first differences 0/0/0/58/0 in run v2-3, one tool-list hash.
- Cache share on an OpenAI model: 96.2% new layout against 15.0% old. On DeepSeek through Mistral caching stays at 1.8 to 2.4%, which is on the provider's side.
- Line citations: 26 of 26 (v2-2) and 48 of 48 (v2-3) resolved to the intended text, with no off-by-one.

Not started from that plan: C1, C2, C3 to C7 (saved-source reader, learner-evidence index, trials), D3, D4 (teacher and practice rewrite), F0 to F2 (knowledge graph; see section 6).

## 3. On hold: relative file paths (`read-path-refusal`, `47f6502`)

**Problem.** In run v2-3 the tutor asked for `followup-study/intro.md` after `ls` and `find` had shown it the absolute path. Relative paths were resolved against the home directory, so the read was refused, twice.

**Change.** `packages/sources/src/access.ts` `guardedPath`: a plain relative path that is refused for being outside the allowed folders is tried against each allowed folder. Exactly one existing match that passes every existing check is accepted; several are refused with the candidates listed; none gives the old refusal plus the list of allowed folders. Paths containing `..` never use the fallback. Decision §62 and `docs/spec.md` are updated on the branch. The tool descriptions are unchanged on purpose.

**Checks.** `just check` passed on the branch (1,382 Node tests, Swift tests, app build). No live run.

**Review.** Independent read-only security review (Opus), verdict **merge**, no way found to reach a file outside the allowed folders. Report: `.scratch/reports/read-path-review.md`.

**Owed before merging** (from the review):
1. *Medium, missing test.* A protected location **inside** an allowed folder, read through a relative path (for example `protectedRoots: [root/sessions]` and the path `sessions/x.md`). Today no test would fail if `relativeMatches` skipped the denial check, because the existing cases are refused earlier by the home-relative check.
2. *Low, missing test.* The "does not reveal whether an outside file exists" test uses a file that does not exist. Compare the refusal for an outside file that exists with one that does not.
3. Optional: tests for `.`, an empty path, a trailing slash, the exact ambiguity text, a deleted allowed folder, and a first segment that differs only in case.

**Known and accepted, worth a second look:**
- A candidate that is denied or unreadable is dropped silently, so the message can say "outside the allowed folders" for an unreadable path inside one. Nothing leaks; the wording is misleading.
- `packages/pdf-reader/src/index.ts` (about lines 137 to 150) resolves the relative path again on each operation.
- Tool parameter text in `tools.ts` still says "home-relative". Changing it needs a `just live-drive` run.
- §62 says the offline tests cover protected names, which overstates it until test 1 exists.

**Merge steps.**
1. Add the two tests on the branch; `just fmt`; `just check`.
2. Merge into main. `docs/decisions.md` will conflict: the branch placed §62 after §60, and main now has §61. Place §62 after §61 by hand.
3. `just check` on main, then remove the worktree and branch.

## 4. On hold: questions do not get harder after a correct answer

This is the main unsolved behaviour problem in the lesson. It is **not** fixed, and the current wording on main may have made finishing too early more likely.

**History.**
- Runs v2-1 and v2-2: after a confident correct answer the tutor switched to another criterion 13 times out of 14. Investigation: `.scratch/reports/difficulty-investigation.md`. Cause found: the tutor prefers covering unmeasured criteria, and it treats "a different sub-case" as harder. Checker rejections were not the cause. It read no new material after the brief in either run.
- Run v2-3 (before the wording change): 19 questions, 7 criteria, a ceiling measured on 1.
- Decision §61 (`30a0066`) changed one paragraph in `packages/phases/prompts/prober-v2/10-probing.md`: ask a harder follow-up on the same criterion first. I added a bounding sentence: "Once the learner has answered two successively harder follow-ups … leave that ceiling unmeasured, sample the next strand, name the unmeasured limit."
- Run v2-4 (after): report `.scratch/reports/context-ab-v2-4.md`.

| After a confident correct answer | v2-3 (before) | v2-4 (after) |
|---|---|---|
| Transitions counted | 15 | 9 |
| Stayed on the same criterion | 5 | 5 |
| Stayed and clearly harder | 3 | 1 |
| Stayed but same or easier | 2 | 4 |
| Switched criterion | 10 | 4 |
| Questions before the finish card | 19 | 10 |
| Criteria with a measured ceiling | 1 of 7 | 0 of 5 |

**What went wrong in v2-4.**
1. The tutor read my bounding sentence as "two answers in total per criterion". It asked exactly two questions on each of five criteria and offered to finish. This does not depend on anyone's judgement of difficulty.
2. Staying on a criterion did not make the next question harder: three follow-ups were easier by the driver's reading.
3. It still retreats to an easier question when it expects the sources will not support a harder one, instead of reading further. No reads after the brief.

One run each, one reader's difficulty judgements.

**Consequence while frozen.** New sessions on main use the §61 wording. A real session may be offered a finish after about two questions per ability with no upper limit found. The finish card still names what is unmeasured, and choosing Continue diagnosis keeps going.

**Options, none started.**
- Revert only the bounding sentence (smallest change; removes the early exit, keeps "stay on the criterion").
- Reword the bound, for example "the first question on a strand does not count".
- A mechanism instead of wording (recommendation 2 in the investigation): `probe_question_check` takes a small progression object naming the previous question on the criterion and the additional inference the new one requires.
- Wait for the lesson review. If lessons come from a curriculum whose material describes the target level, "harder" can mean "closer to that level", which is a better basis than wording.

My recommendation at the time of the freeze was the last one. Decide it in the lesson review the owner plans after the curriculum builder map.

## 5. Other open concerns

- The compaction size estimate is still `ceil(chars/4)`; numbered lines can undercount by about 1.8k to 3.8k tokens per 2,000-line read. The reserve is 16,384 tokens.
- The refusal for a quote that includes `N|` prefixes has not been exercised live.
- The refusal for a gated tool called before the brief (decision §60) has not been exercised live: zero such calls in v2-3.
- The text-only PDF reader wording (ticket E6) and the practice text (ticket D2) have not been run live.
- Caching through Mistral could be raised with Mistral.
- In the owner's real session `learning_bb8d3415c3fa56b72469861628cfc54d` the tutor recorded four gaps in the sources and never raised them with the owner (no consent card, no web search).

## 6. Existing plans that the curriculum builder touches

Found while discussing the design. None is approved or built.

- `docs/course-map-plan.md` (13 November): a saved course map above sessions, one facet per session, a Course screen, results carried into the next facet's probe. Differs from the current direction: hard size caps, drafted from the tutor's own knowledge, built inside the first lesson.
- `.scratch/reports/knowledge-graph-port-plan.md` and ticket file `.scratch/specs/context-prompt-plan/F-graph.md`: porting LearnHarness's knowledge graph and the two prober tools `list_sessions` and `list_propositions`. The graph records what teaching covered, not what the learner understands. The report has a section on how it would interact with a course map. Not re-read during the design discussion.
- The copied prober text already mentions those two tools (`packages/phases/prompts/learning-prober/10-probe-doctrine.md` line 11) and falls back to "just probe" because they do not exist here.

## 7. The design discussion

- Diagrams: `.scratch/reports/app-diagram.html` (the app in general), `.scratch/reports/learning-example.html` (the owner's real session; steps 3 and 4 are "should happen"), `.scratch/reports/curriculum-builder-flow.html` (the proposed curriculum builder, end to end).
- The owner walked through section 1 of the example diagram only. Sections 2 to 4 (finding where you are, the plan, teaching) are deferred to a later review of how a lesson runs.
- Agreed so far:
  - A general curriculum builder, not an interview tool. Senior interviews are the owner's first use.
  - Start from a curriculum that already exists: the owner supplies one or more, or the app researches and proposes candidates. Building one from scratch is a last resort.
  - The builder is a bulk step that produces ready-to-start lessons. No size cap. No tailoring to the learner.
  - A stronger model than the lesson tutor does the building. Taking a long time is acceptable.
  - Each lesson evaluates the learner itself and knows what earlier lessons found.
  - Do not read `private study notes`; the owner says it is not useful.
- Words: **source curriculum** is the outside material people already use. **Course** is what the app saves: lessons, their order and the learner's progress. **Lesson** is one part of a course.
- Planning method: the wayfinder skill. Destination: an approved design for the curriculum builder with every open decision closed and the build split into slices, no code. Scope: how a single lesson works is included only where the course touches it (what a lesson is given, what it reads from earlier lessons, what it reports back).

## 8. Process notes for whoever resumes

- `delegation_resume` refuses routed delegates; start a new delegate in the same worktree.
- Reviewers cannot run `node --test` or write outside their worktree. Copy their report out before removing the worktree.
- Tell every worker to create its report file early and append to it.
- Do not edit files in main while `just check` runs there; the receipt fingerprints its inputs.
- Do not run two things that use the backend in the main checkout at once.
- After changing a tutor tool's input schema or a prober or teacher prompt, run one `just live-drive` session and read the saved record.
