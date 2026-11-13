# Goal-to-plan alignment: investigation plan

Status: proposed, 2026-11-11; revised after independent plan review. The review findings are addressed below; independent re-approval and owner execution approval are not claimed. The owner requested this plan; execution has not started. This document authorizes no implementation, prompt/method change, provider experiment, worker dispatch, commit or merge. Existing permission to inspect the relevant saved session remains read-only.

## 1. Question and success criterion

Determine whether the map contains unjustified goal narrowing; if so, locate its first observable appearance, including the prober's strand selection, and propose the smallest evidence-supported correction. Legitimate pruning, a focused session goal, or a mismatch between the original request and later expectations are valid outcomes, not failures to find a bug.

The owner clarified the desired behavior: plan toward the student's goal; use the diagnostic to personalize the route, rather than expanding the questions into a curriculum. A focused first lesson is compatible with a broader route. Neither a larger diagram nor a complete generic syllabus is the objective.

Keep five things distinct throughout: long-term goal, agreed session goal, source-supported scope, assessed understanding, and next lesson. Identify which one each artifact describes.

Success is one evidence-backed diagnosis, or a precise statement of what remains unidentifiable. It is not a prompt patch, a good-looking replacement map or proof of interview readiness.

## 2. Established basis and open hypotheses

Checked basis:

- LearnHarness's methodology asks for the smallest dependency route from current to goal understanding; the probe prunes held branches, and coverage is not the objective.
- Its planning prompt scopes the field before using the probe to choose the route. Our planning file differs only in the unavailable-research clause.
- Its handoff requests the full teaching arc to goal understanding. Our saved handoff retains that direction.
- The private audit and saved derived facts named in §3 record a 24-node map and 14 graded diagnostics; the coordinator rechecked those counts in the facts, rather than relying on recall. The detailed branches resemble the diagnostic topics. That resemblance is an observation, not proof of goal loss or causality. The independent plan reviewer did not inspect this private case.
- The feature inventory does not establish that another product generates better plans, or that a missing feature causes this result.

Hypotheses to distinguish, not findings to assume:

| Hypothesis | Discriminating evidence |
| --- | --- |
| No unintended goal loss: the focus reflects legitimate pruning or an agreed session goal | Whether the route is sufficient for the original task, what the learner already held, and whether the complaint instead identifies a later expectation or presentation mismatch |
| The prober selected too narrow a set of strands before preparation or questioning | Stated strand choices, first saved criteria and relevance rationales, and goal dependencies not represented; distinguish visible selections from unobservable internal reasoning |
| The broad goal was interpreted as only repairing the first gap | How the brief, assessment and presentation distinguish the long-term goal from the session/lesson; whether narrowing was agreed |
| Available excerpts determined the curriculum | Criteria and scope changes following source reads; whether unsupported areas remained visible as unknown rather than disappearing |
| The assessment over-narrowed the task | What the teacher was told about the goal, measured strands and unassessed areas |
| Context or an active instruction encouraged diagnostic anchoring | Exact planning request, competing instructions and position/volume of preparation/checker material |
| The planner received adequate context but failed to use it | Goal and limits demonstrably present in the request, yet the plan does not justify a sufficient route |

The original request included working on the most important gap first. Preserve that wording and the owner's later broad-map clarification as separate evidence. Do not insert the clarification into the historical request and claim the original model ignored it.

## 3. Phase A — one read-only trace

Use the already-authorized, already-audited session as the initial case. No bulk session search, new interview, or new crawl of the learner's source folders.

Existing private evidence pointers, for the authorized analyst only:

- `.scratch/reports/first-learning-map-audit.md`: the coordinator's earlier interpretation and limitations, not a substitute for primary evidence.
- `.scratch/reports/first-learning-map-facts.json`: the saved derived snapshot, including the case identity, record revision/hash, question faces/answers, assessment, map and selected timeline. It supports the 24/14 counts but is not a frozen raw record or exact provider request. The source record's location is recorded there; do not print it in public deliverables.

These pointers grant no new data access. Public-only workers must not follow them. Put any new authorized case copies, hashes and findings in `.scratch/private/goal-to-plan-alignment/` (§8); writing this plan creates no bundle.

1. **Freeze the case.** Record code/prompt revisions, session revision, settled planning-turn boundary, record hash and available capture identities in the private manifest. Use a consistent settled prefix. If the source has advanced, distinguish the historical derived snapshot from a newly frozen record; do not call them the same revision. If a read races a write, do not combine revisions or loop indefinitely; use consistent existing evidence or report the conflict.
2. **Check capture availability first.** Capture is opt-in through launcher `--debug-capture` and off by default (decisions §15). Inspect only this case's authorized capture location; do not enable capture, restart the app, or run a new turn. Then use `just debug-session ID_OR_RECORD [--labs DIRECTORY] [--captures DIRECTORY] --full-system` as needed. The default capture root is defined by §15; `--captures` selects its parent directory, not a session subdirectory. The CLI decodes the record and reads captures without opening/repairing it. Verify goal, turn and message sequence; association is best effort, not proof from a raw provider ID alone.
3. **Handle missing evidence honestly.** If captures are absent/truncated or configuration is unknown, reconstruct only what the saved record and pinned code support. Label that reconstruction; it is not proof of what the provider received. Preserve uncertainty rather than enabling capture retroactively.
4. **Trace scope in order:** opening goal/clarifications → stated strand selection/first criteria → accepted target and brief revisions → source coverage/limits → question subjects and learner evidence → full assessment → handoff/request → map and accompanying prose. If strand selection is not separately saved, use the first visible selection as a proxy and name that limit; do not invent hidden reasoning.
5. **Audit active instructions.** Read the complete relevant prompts, tool descriptions, injected context and projection code. Compare unchanged upstream doctrine with these local deviations explicitly, testing their intended scope and possible spillover:
   - `learning-prober/10-probe-doctrine.md`, the `forLearner` paragraph (decisions §19): “what we'll work on first … not the end goal.” This governs the learner digest, not the teacher's destination; check whether the context encourages broader application.
   - `source-grounded-prober/20-source-grounding.md`, especially partial coverage: “Assess only strands you actually bracketed”; and `25-question-check.md`, concluding by bracketing, obtaining evidence, narrowing with the learner, or stopping (decision §28). Compare their limits with full-arc planning; do not assume they caused narrowing or authorize bypassing them.
   - `packages/record/src/texts.ts`, the local short-course-overview clause (decision §18). Check whether a presentation instruction affects plan scope, rather than assuming that it does.
   Check these alongside the copied prober's goal/strand selection and the teacher's minimal-tree doctrine. Adding another reminder is not the default remedy.

Produce one scope table. For each transition, record:

- artifact identity and a short evidence reference;
- which of the five scopes from §1 it represents;
- what was retained, added, narrowed or left unknown;
- any learner authorization for narrowing;
- whether the narrowing is legitimate for the next lesson but insufficient for the whole route;
- evidence for and against each hypothesis.

**Exit:** identify the first observable scope change and its downstream effects, or name the missing evidence preventing that conclusion. First observable narrowing alone is not a proven root cause. Stop after this case; propose any additional case separately.

## 4. Phase B — evaluate the route against the goal

Write a short, case-specific set of success capabilities from the original goal and later clarification, recording the distinction. Explain why each capability is needed; do not make the diagnostic's topic list or a generic system-design checklist the answer key.

The analyst has already seen the map, so this pass is not blind. Fix the criteria before examining any experimental outputs.

Evaluate the map using evidence and qualitative verdicts: supported, unclear, or unsupported.

| Criterion | Question |
| --- | --- |
| Goal reachability | Does the route explain how the student will develop the intended capability, rather than merely attaching the goal as its final node? |
| Necessary breadth | Are necessary but unassessed areas considered, or is there an explicit justified scope boundary? |
| Honest personalization | Are demonstrated knowledge, uncertain knowledge and unassessed areas distinguished without claiming mastery? |
| Entry point | Does the first lesson follow from learner evidence, without letting that lesson redefine the destination? |
| Dependency quality | Are major arrows plausible prerequisites, rather than arbitrary sequencing or a disconnected topic list? |
| Economy | Does the route avoid unnecessary material and reteaching while remaining sufficient for the goal? |

Necessary breadth does not mean claiming unassessed strands were bracketed or are proven gaps. They may be identified as flagged unknowns or provisional dependencies to investigate, bracket, support/consent, or explicitly narrow with the learner; flags can be in prose or the analysis table, not new UI state. The rubric gives no credit for silently treating them as assessed or teaching-ready, and authorizes no bypass of existing bracketing, evidence or consent rules. If the current method does not permit the needed distinction, report that contract tension for a separate decision instead of grading against an invented exception.

Allow multiple valid routes. Do not require particular node names, a node count, every topic in the field, or an identical graph after different diagnostic answers. A narrow goal should receive a narrow plan.

**Exit:** a cited evaluation that separates weakness in the assessment, the route, its presentation, and uncertainty about the original goal. No aggregate “mastery” score or claim of validated hiring-level calibration.

## 5. Decision gate — evidence before experiments

Deliver Phases A–B together with ranked hypotheses and contrary evidence.

- If the null explanation is supported, recommend no code change or identify the goal/presentation clarification needed. Diagnostic resemblance alone is not a defect.
- If the initial strand selection is too narrow, distinguish that producer failure from a later planner inheriting its emphasis.
- If a mechanical loss or substitution is established, propose its bounded correction and deterministic regression test; model experiments are not required merely to confirm that bytes were lost.
- If the goal is present but semantic anchoring remains unexplained, propose one planning-only contrast.
- If evidence is insufficient, report that result and the smallest next observation needed. Do not broaden into the feature inventory, a new mastery system, a curriculum engine or another checker.

No production edit follows automatically from the findings.

## 6. Optional Phase C — separately approved planning comparison

Before any provider request, present a small experiment packet for owner approval:

- one suspected factor and two conditions, keeping goal, learner evidence, model/thinking and other settings fixed;
- two repetitions per condition: at most **four provider-generation requests**, not four unbounded agent runs;
- exact input construction/diff, capture availability, model/data permissions, output limits, cost estimate and stopping conditions;
- how a proposed map is collected without executing a tool, starting an app/session turn or changing a record.

First perform a non-network replay-feasibility check: inspect the installed adapter's supported conversion path, provider-specific text/thinking/tool-call signatures, encrypted reasoning or continuation references, and complete tool-call/result framing. Determine whether this input can be submitted as one independent request to the approved model. Do not strip/fabricate opaque state to force replay. Any supported normalization is recorded, applied consistently across conditions, and labelled as reconstruction rather than an exact wire replay. The installed Pi message types permit signatures; this is not a claim that this particular saved request contains them. No feasibility provider probe is authorized outside the four-request packet.

A teacher may return reasoning or an intermediate request before `plan_init`. Input replayability therefore does not guarantee a map in one response. If the one-request design cannot answer the question, stop and propose a different protocol/budget for approval rather than silently continuing the agent.

Use the original goal consistently across conditions. A study using the later clarification is a separately labelled input, not an exact historical replay.

Capture the first response/proposed `plan_init` as data; do not execute requested tools or send fabricated successful results. A response requesting more work instead of producing a map is an incomplete result. If the intended contrast cannot fit this one-request design, revise the packet and obtain approval before running anything.

Failed or malformed attempts consume their allotted slot. No automatic regeneration, hidden auxiliary judge, extra condition or “run until good.” Preserve every output and reported usage. This is a study limit, not reintroduction of an app quota or model-facing quota language.

Use the fixed rubric from §4; mask condition labels where practical, but disclose the analyst's prior exposure. Two repetitions per condition cannot separate a condition effect from run-to-run variation; this is an exploratory comparison, not a statistical test. A better sample is at most a candidate signal, not proof of causality, upstream superiority, reliable improvement or learning gains.

**Exit:** record supportive, negative or inconclusive evidence and stop. An expanded trial needs a new scope and usage approval.

## 7. Findings and correction handoff

Return one findings report with:

1. the scope trace and evidence quality;
2. goal-based map evaluation;
3. confirmed facts, supported hypotheses and unresolved questions, separately;
4. the smallest proposed correction, or a justified recommendation not to change code;
5. what that correction could break and how to test it.

Only if the §5 gate supports a concrete correction, prepare synthetic regression cases tied to that finding, without new model trials. A no-change or inconclusive diagnosis ends without test authoring. Candidate shapes, not a preselected solution or mandatory suite, are:

- a broad goal with a narrow diagnostic;
- that broad goal with a different diagnostic emphasis, allowing a different personalized route;
- a genuinely narrow goal that should stay focused;
- one held-out goal outside system design, reserved for later evaluation.

Choose mechanics assertions only for demonstrated data/projection failures; evaluate semantic plan quality with the rubric rather than hard-coded topics or golden graphs.

Deterministic/faux tests can establish request, history and admission mechanics, not semantic plan quality. Any later correction needs separate approval, the copy-rule/deviation review, appropriate independent review and the normal formatting/full-check gates. If a new method deviation is needed, state it rather than treating this investigation as authorization.

## 8. Data, artifacts and boundaries

- New private evidence goes in `.scratch/private/goal-to-plan-alignment/`: `manifest.json` for identity, hashes, input/capture provenance and access scope; `findings.md` for the trace, evaluation and conclusions; supporting copies/experimental artifacts only when authorized. `.scratch/` is git-ignored; verify that before writing. Use 0700 directories and 0600 files. Existing captures remain in their §15 location; record references and hashes rather than modifying them. Do not relocate or rewrite the existing audit/facts. Public reports contain redacted findings, not learner records.
- Only actors/providers authorized for private study data may inspect that bundle. Public-only workers receive entirely synthetic material, not merely renamed learner transcripts.
- Open/repair/resume/send/answer/continue operations are out of scope. No live app/provider call, desktop control, source-grant/settings/course change, automatic download, record rewrite, feature implementation, commit or push is authorized by this plan.
- Preserve unrelated working-tree changes, including the other session's inventory and instruction edits/deletions. Do not resurrect deleted worker guidance.
- Deliverables are one private evidence bundle and one findings report. A model experiment packet is optional; no runner is implemented by writing this plan.

## 9. Checked references and remaining limits

Sources checked for the draft and review revision: `docs/spec.md` §§2,4.2–4.3,11; `docs/teaching-methodology.md` §§7b,10,16; `docs/decisions.md` §§10–12,15,18–19,28–30; `docs/course-repo-plan.md`; `docs/learnharness-notes.md`. Decision §15 was checked during this revision and governs opt-in capture, storage and read-only diagnostics.

Current local sources: `packages/phases/prompts/{learning-prober/10-probe-doctrine,source-grounded-prober/20-source-grounding,source-grounded-prober/25-question-check,teacher/10-planning}.md`; `packages/record/src/texts.ts`; `packages/session/src/request.ts`; relevant projection/target/debug functions in `packages/phases/src/index.ts`, `packages/record/src/probe-preparation.ts`, `packages/session/src/debug-timeline.ts`. These are investigation entry points, not a claim that every surrounding implementation file has already been audited in full.

Upstream paths are relative to sibling `../learnharness/` at checkout `a636647`. The methodology, prober doctrine, teacher `05-method`/`10-planning`, and `src/core/contracts/probe.ts` were read in full and separately diff-checked unchanged from our `713377f` pin. `src/core/contracts/chat.ts` was also read, but that whole contract changed between pins. A separate extraction/comparison confirms its complete `HANDOFF_TEXT` constant's source is unchanged, including the full-arc-to-goal opening; this does not assert that the rest of `chat.ts` is unchanged.

`docs/research/learning-tools-feature-inventory-2026-11-11.md` supplies feature context, not causal evidence. Its external capability inventory has not been independently reverified in full here. No paired upstream run, actual planning-request capture audit, causal experiment or correction has yet been performed for this investigation.
