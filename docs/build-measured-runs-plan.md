Status: approved 2026-11-08 with the five recommended defaults (`decisions.md` §17, "Handoff A with defaults"); the planning review below is retained as written. Legacy-v1 preservation clauses are historical and superseded by the flow's removal on 2026-11-10 (`decisions.md` §21); the learning teacher and optional lab are unchanged.

# Draft: build assistance and one measured run

Planning review only, 2026-11-07; no repository or course files changed. Approval is still required by `docs/handoffs/2026-11-07-next-session.md:50–67` (in git history at `1483a67`).

## Recommended phone-sized decision

Approve a small continuation of the existing teacher: explain one existing cache-stampede experiment, agree who does what, capture a written outcome/confidence/because, run externally, supply evidence, explain the gap, answer one transfer check, and resume intact.
Keep run predictions conversational; keep the tutor’s expectation private by doctrine rather than introducing a durable commitment tool. Use pasted summary/logs for the first trial; already-allowed text reads can supply evidence without a new tool if the owner approves that clarification. Defer agent file writes and container execution.
This validates **one measured run**, plus build-assistance instructions; it does **not** finish all of spec §4.5, all cache-stampede checkpoints, or prove teaching quality.

## What exists and what is missing

| Requirement | Built today | Remaining gap |
|---|---|---|
| Goal → plan → teacher → optional lab | New learning has the teacher and lab tools; legacy v1 probes remain assessment-only (`packages/phases/src/index.ts:35–56,374–384`; `packages/session/src/index.ts:513–535`). | No new entry, association or handoff architecture needed; preserve the approved contracts (`docs/decisions.md:217–310`). |
| §4.5 build steps | Teacher material instructions say external editor/terminal, inspect existing work, agree a missing Who writes split, and state what/why/where/bring back (`packages/phases/prompts/teacher-shared/30-learner-files.md:11–13`). | No separate build/run phase, code-writing tool or command tool in the armed registry; no structured work-piece ownership model (`packages/session/src/index.ts:513–535`; `packages/questions/src/index.ts:25–34`). Keep these as teacher activities for this pilot, as the experience map already allows. |
| §4.5 ownership | Whole spec reaches the teacher via `lab_read`; its sections are not parsed into ownership marks (`packages/session/src/course.ts:104–121`). | Actual cache-stampede lacks Who writes; owner must agree/add it by hand (`docs/spec.md:103–109`; `docs/decisions.md:255–260`). No automatic ownership/spec editing. |
| §4.5 help | Generic single-step teaching and question doctrine exist (`packages/phases/prompts/teacher/20-teaching.md:5–22`). | The active lab fragment omits the explicit Crux/tooling distinction: hints → question exposing wrong belief → one-sentence answer only when asked; direct tooling answers (`docs/teaching-methodology.md:109–118`). Add only this existing lab adaptation. |
| §4.6 prediction | Lab fragment requests prediction in spec, outcome/confidence/because and hidden tutor numbers (`packages/phases/prompts/teacher-shared/30-learner-files.md:13`). A durable ungraded text answer is exercised (`packages/session/test/experiment.test.ts:24–25,75–80,147–151`). | No run-specific tool, required numeric/yes-no validation, run identity, or structured run-confidence field. Ask answers preserve text/thinking but not typed confidence as a dedicated value (`packages/questions/src/index.ts:419–483`). Prompt must specify number or yes/no and request a missing component before the run. |
| Hidden expectation | Graded questions save a private key, including recall/explain’s committed answer (`packages/questions/src/index.ts:72–89,354–380`; `packages/record/src/schema.ts:115–145`). | There is no measured-run expectation field/tool. `ask_user_question` has no key; graded keys reveal on answer: quiz would grade before measurement, while recall/explain would disclose the expected answer before the run (`packages/questions/src/index.ts:385–408,486–493`; `packages/session/src/history.ts:182–198`). Private reasoning is not a durable or auditable commitment. |
| Results | Pasted messages/answers are durable; the existing experiment test requests missing logs, saves evidence and reopens unchanged (`packages/session/test/experiment.test.ts:82–115,152–202`). Teacher also already has allowed-folder `read` (`packages/session/src/index.ts:522–525`). | Spec §11’s “no result-file reads” row (`docs/spec.md:277`) predates the general read capability; settle wording before expanding the lab instruction. No automatic results discovery, JSON metric extraction or freshness verification exists. |
| Bounded file evidence | `read` accepts text paths, caps output at 2,000 lines/50 KB and saves exact returned text (`packages/sources/src/tools.ts:37–46,171–203,224–245`; `packages/sources/src/text.ts:7–8,199–245`). Allowlist containment is enforced (`packages/sources/src/access.ts:237–250`); course session records are denied (`packages/session/src/course.ts:62–78`). | A lab choice does not itself grant folder access. Reuse existing grant/read behavior; do not invent a container dependency for read-only host references, or claim an old file is a fresh run. |
| Gap + transfer | Lab fragment says discuss gap and pose one new-case check. Existing faux experiment goes straight from tutor explanation to a process-local transfer quiz (`packages/session/test/experiment.test.ts:86–113`). | Neither that fixture nor the fragment explicitly waits for the **learner’s** gap explanation. Make that exchange explicit, including “no gap” and missing-evidence cases, then one tagged `quiz`/`explain` check; repair a miss before continuing. |
| App presentation | Native text answers and optional thinking exist; slider is only for choice questions (`app/Package/Sources/Questions/QuestionCard.swift:31–66`; `QuestionCardView.swift:142–177`). Checks use the existing reveal gate (`QuestionCard.swift:26–29`); source reads render exact plain output (`app/Package/Sources/Session/SessionReadingContent.swift:121–142`). | No dedicated run form/editor, run-confidence slider, run dashboard or hidden-expectation UI. None is necessary for typed prediction text. Existing faux lab bridge stops at “we can explain the experiment” (`scripts/faux-teaching.ts:48–79`), so extend it to exercise the measured loop through the generated client. |

Important distinction: the current experiment test proves transport, storage and a scripted evidence path; it does not run lab commands, check actual tutor compliance, verify the learner edited Predictions, or judge learning (`packages/session/test/experiment.test.ts:51,170–173`; `docs/goal-first-learning-plan.md:116–118,144–155`).

## Upstream checked in full; copy boundary

Upstream checkout HEAD is `713377f366771e3e4730e6acd1bc290e0ebc6d6e`. Read all `src/agent/prompts/teacher/*`, all `shared/*`, `src/agent/tools.ts`, both practice prompts and README in full, not just search hits.

- **Conceptual predictions are different:** predict the next untaught idea; answering reveals verdict/committed answer, then teaching resolves it (`../learnharness/src/agent/prompts/teacher/28-predictions.md:3–11,18–22`). Do not reuse this unchanged as a run forecast with a known correct measurement.
- **Copy single-step repair and applied checks:** each teaching step is checked and a miss repaired before building on it (`../learnharness/src/agent/prompts/teacher/20-teaching.md:5–12`); prefer a new application over recitation (`../learnharness/src/agent/prompts/teacher/30-question-principles.md:5–10`).
- **Copy teacher-owned plan/confirmation:** plan map is coarse landmarks, may change, and presentation ends with confirmation before teaching (`../learnharness/src/agent/prompts/teacher/10-planning.md:19–33,35–44`). No additional planner or approval transaction is justified here.
- **Existing ungraded collection is suitable mechanically:** upstream ask supports an open response and pauses (`../learnharness/src/agent/tools.ts:80–95`); known-answer quiz grades/reveals and recall’s commitment reveals on submit (`tools.ts:144–195`). Typed run confidence is a lab adaptation, not upstream quiz confidence parity (`../learnharness/src/agent/prompts/shared/25-confidence.md:3–11`).
- **Read-only learner files are upstream practice:** locate/read instead of asking for accessible contents (`../learnharness/src/agent/prompts/shared/30-learner-files.md:1–3`). The complete teacher registry arms read/ls/find/grep, image, plan and job tools, with no lab-code write/shell tool (`../learnharness/src/agent/tools.ts:435–470`). This is a registry finding, not a claim that no code anywhere can write files.
- **Building demos is not building the lab:** upstream’s demo tool asks a background agent for a tested HTML teaching instrument (`../learnharness/src/agent/prompts/teacher/50-demos.md:1–19`); images/research are separate capabilities (`40-jobs.md:1–16`; `55-images.md:1–10`). Do not port them to get boilerplate writes.
- **Practice hints are a separate method:** one rung/request with a full R0–R5 ladder and retests (`../learnharness/src/agent/prompts/practice/10-doctrine.md:83–106,124–130`), plus a private problem solution until conclusion (`00-base.md:16–25`). Do not import practice’s state machine into lab assistance; our already-written lab hint rule is the authority.

Measured outcomes, who-writes marks and external lab work remain our explicit adaptations (`docs/spec.md:246–252`; `docs/teaching-methodology.md:105–132`). Preserve the copied five core teacher fragments and six unchanged shared fragments; extend only the lab-capability fragment. Record each approved change and its reason in spec §11, with the source and owner decision; do not use this milestone to patch the watched omitted-check cadence (`docs/decisions.md:413–418`).

## Actual cache-stampede starting point

Here `LAB` means `~/workspace/legacy-labs/cache-stampede`; all following LAB files were read in full, without execution.

- `LAB/spec.md:5–46` contains Goal, Scope, Crux, Checks and Path; `:48–95` contains Expert model, Predictions (including outage/cache/slow-read/in-flight entries), Results and an empty Decisions heading. **No Who writes heading exists**. Old predictions are mostly qualitative, lack explicit confidence percentages, and are not a fresh submission.
- Existing Results show p50 5.97 ms, p99 7.85 ms and 0% errors (`LAB/spec.md:76–93`); treat them as historical records, not newly measured performance. Peak connections are requested by Checks but not recorded there (`:19–23,76–93`).
- Code already has single-flight promises, 50 ms DB delay, event-1 TTL 5 s and event-1 DB-fetch logging (`LAB/api/index.ts:45,62–65,76–87,103–129`). Do not ask the owner to rebuild these as absent.
- Existing recipe is `just run-k6` → `/scripts/load.ts` (`LAB/justfile:8–14`); spec’s `/scripts/load.js` example is stale (`LAB/spec.md:29`). `load.ts:4–28` uses 100 VUs/2 min, skewed IDs and p99 output; `compose.yaml:37–42` mounts scripts/results. A separate `run-k6-results` recipe targets `/results/cache-outage.json`; no actual result files were inspected.
- Notes demand explaining before transcription, a minimal smoke-test introduction when tooling is unfamiliar, and less bundled setup (`LAB/notes.md:5–9`); boilerplate ownership has recorded friction (`:14–16`). Course move and drills stay paused (`docs/course-repo-plan.md:7–15`).

## Owner choices needed (one line each)

1. **Milestone size? Recommended:** validate the existing single-flight implementation with one run, add build-help doctrine, and explicitly defer agent-written pieces; full §4.5 would require a separate container/write plan.
2. **Run-prediction interface? Recommended:** existing conversational/ungraded text collection, with outcome + typed confidence % + because copied by the learner to Predictions; no new tool or hard validation this time.
3. **Where to commit the tutor’s number? Recommended:** nowhere durable in this pilot—keep it private by doctrine until the learner’s prediction is recorded; if an auditable pre-answer commitment is required now, replan a dedicated tool/key rather than misusing recall.
4. **File results? Recommended:** pasted summary/logs for acceptance, with existing read allowed for learner-identified run files inside already-granted folders; update §11’s stale prohibition, add no auto-grant/watch/JSON importer and keep denied reads on the paste/Settings fallback.
5. **Who writes for this experiment? Recommended:** learner writes prediction/observations and runs externally; tutor explains/interprets; no code changes or agent file writes; owner agrees/adds the section by hand before trial, without replacing the future full-lab split.

These defaults are proposals, not authorization to edit the course. Reusing the current teacher for build/measure is already consistent with `docs/experience-map.md` “Journey” and `docs/decisions.md:290–303`; do not reopen phase architecture for this pilot.

## Worker split after approval

Every spec included the owner's worker limits (`docs/orca-worker-brief.md`, retired 2026-11-12; in git history at `1483a67`). Separate worktrees, named file ownership, no live calls, no lab execution, no real course edits. Every implementation worker shows the first failing test where new behavior is introduced, then `just fmt` and `just check`; reviewer checks every diff before coordinator integration. Do not manufacture a failing runtime test for an already-working capability.

**W1 — Complete the bounded lab doctrine and align the docs (independent).**

- Files: `packages/phases/prompts/teacher-shared/30-learner-files.md`, `packages/phases/test/teacher.test.ts`, prompt README; `docs/spec.md` §§3/4/11/12 as needed and `docs/decisions.md` new dated approval record.
- First failing contract test: composed teacher lacks approved Crux-vs-tooling help and the explicit learner-gap-before-transfer instruction; retain upstream byte/provenance checks on unchanged core fragments and legacy prompts. This tests the supplied instruction contract, not whether a model obeys it.
- Add number/yes-no wording, complete prediction before running, explicit gap response before transfer, approved file-evidence boundary and ownership/capability limits. Keep source window/run identity in the requested evidence; do not assert freshness from a filename. Record deviations and why. Gate: `just fmt`, `just check`.

**W2 — Extend existing faux lab path through measured evidence (parallel with W1; separate files).**

- Files: `scripts/faux-teaching.ts`, `scripts/faux-teaching.test.ts`, `scripts/faux-app.ts` only for scratch fixture material; `packages/session/test/experiment.test.ts` (and a narrowly scoped fixture helper only if needed).
- First failing test: a measured-run fixture marker currently returns only the bridge/generic cycle instead of prediction → external instructions → missing-log request → learner gap explanation → transfer. Extend the existing fixture rather than build new preview infrastructure.
- Cover both teaching mechanics for the transfer check; persist typed outcome/confidence/because, incomplete evidence and the learner’s gap response; reopen during evidence collection and pending transfer; assert same history/command replay and unchanged scratch spec. Add a result-file branch only if choice 4 is approved, using existing read with granted/denied paths and saved exact output; no sources implementation rewrite absent a demonstrated failure.
- Keep synthetic metrics visibly fixture data; faux dialogue cannot certify real tutor judgment, prediction completeness enforcement, hidden expectations or gap teaching. Gate: `just fmt`, `just check`.

**W3 — Exercise the path through Swift and prepare owner acceptance (depends on W2 fixture; tests may be authored in parallel).**

- Files: `app/Package/Tests/ConnectionTests/TeachingLiveBackendTests.swift`, `app/Package/Tests/SessionTests/SessionReadingContentTests.swift` or `OffscreenReadingTests.swift` only where needed; `app/README.md`; new `docs/build-measured-runs-plan.md` for the approved plan/runbook.
- First test against the old fixture: generated-client measured-run journey cannot reach the missing-evidence/gap/transfer stages; after W2, verify both mechanics, authoritative answer/reopen history, literal prediction/confidence/because and collapsed transfer check. Use existing offscreen host for a newly exposed presentation risk, not duplicate model tests or change UI design.
- Runbook: how to resume learning, explicitly use cache-stampede, enter prediction, run the already-existing command externally, return summary plus time-bounded event-1 logs, give gap explanation, answer transfer, reopen. Keep the stale load.js caveat and list unverified prerequisites. Gate: `just fmt`, `just check` including the actual generated-client/faux journey.

**W4 — Read-only Codex review and coordinator integration (depends on W1–W3).**

- Files touched: none. Review owned diffs, copied prompt bytes and limits against this approved scope; require each worker’s check evidence. A review has no failing-test-first step; report real bugs/risks and unverified behavior, then send concrete fixes back to the owning worker.
- Coordinator integrates dependency order, runs `just fmt`/`just check` on the combined state and prepares the phone summary; no autonomous live or desktop trial.

DAG: owner choices → W1 ∥ W2 → W3 verification → W4/integration → owner trial. W3 test/runbook authoring can overlap W2, but its passing gate depends on the completed fixture. No shared production schema/UI files need concurrent editing.

## Acceptance and what stays out

- Offline completion: the existing app/client can carry the whole scripted loop and restore it, prompt provenance remains intact, no app execution/spec writes occur, and full checks pass. This is a readiness result.
- Owner acceptance is separate: agree Who writes, explicitly select Sol (do not change Luna default), inspect map/check/chooser under the already-requested appearances/window width, run one experiment externally and judge whether the tutor makes the evidence useful (`docs/goal-first-learning-plan.md:144–159`). A suitable saved v2 learning session can resume; v1 legacy probes remain terminal.
- The learner records a fresh numeric or yes/no forecast, confidence % and because before the run; records results in Results; supplies the run’s summary and relevant fetch-log observation window; explains match/gap; answers one new-case check. The tutor requests missing evidence, bounds claims to it and repairs misses before continuing. Stop after that useful cycle; do not require all lab checkpoints.
- Agent-written scaffolding, shell/file mutation tools and Podman integration are deferred: existing code suffices, while spec §6.3’s future container boundary needs its own implementation/security tests. Do not substitute host writes or make the learner type new boilerplate solely to evade this deferral.
- Durable hidden run commitments, a run schema/form/dashboard, hard numeric validation and automatic result watching/extraction are deferred pending an owner choice/evidence; none is needed for the conversational pilot. Do not claim prompt-only privacy is an immutable commitment.
- Research, practice/drill, debrief/notes editing, course migration/catalog changes, multi-lab scheduling, compaction and provider/renderer redesign remain outside this milestone (`docs/spec.md:28–30,151–153`; `docs/course-repo-plan.md:12–25`). Omitted-check/prober cadence remain watch items, not opportunistic prompt fixes.
- Cache-read token measurement in spec §12 is still pending: when an owner-authorized real teacher run happens, collect saved per-turn usage if available; do not infer cache economics or add live calls for this draft.

## Verification limits of this review

Required local planning docs were read in full. Source inspection only: no tests, model calls, app launches, commands in the lab, course edits, appearance/focus changes, staging or commits. No Pi implementation files were used to justify a change. Did not check upstream practice tool implementation, demo-builder implementation, providers, deployed behavior, actual result-file format/content, service readiness, metric validity, current allowed-folder settings or retention/learning quality. Registry/prompt findings do not establish how a live teacher behaves; existing test source is not a newly passing test run.
