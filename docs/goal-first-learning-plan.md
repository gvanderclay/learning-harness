# Goal-first learning: one working path into a lab

Status: **owner approved the bounded plan** (“I think so”, 2026-11-06). Increments 1–3 are implemented; increment 4's scripted evidence-transfer path is implemented, with the real owner-run experiment and usefulness verdict still pending. Final combined verification is recorded below. The owner asked the assistant to keep working until owner input is needed, balancing Claude and OpenAI delegates. Approval is for this scope, not for live requests or desktop control. Completion evidence is recorded with each increment.

## Compatibility superseded (2026-11-10)

`decisions.md` §21 removes the selected-lab v1 flow: the owner is the only user, has no saved data worth preserving, and wants no backward compatibility. All legacy-preservation, both-kind resume and pending-v1-start promises below are historical implementation boundaries/evidence, superseded by that decision. Only goal-first v2 learning remains, with unchanged prompts, teaching, wire history and optional in-session lab choice. Old records/starts are unsupported/ignored, not migrated.

## Approved follow-up after the owner trial

The owner approved `learning-ui-repair-plan.md` (2026-11-06): repair completed-answer recognition and streaming/Mermaid first, then add bounded read-only learner-reference folders. That follow-up deliberately revises the flat completed-answer design and narrowly extends this slice's local-source non-goal. It does not retroactively make the original implementation visually accepted, validate assessments/teaching, or authorize a new live trial. The implementation/evidence below remains the historical record for the initial slice.

## Outcome

Start with a real goal, clarify and probe it, review a proposed route, approve or revise it, and learn through predictions and checks. When an existing lab serves that route, choose it within the same conversation, undertake one existing task in the external terminal/editor, and discuss measured evidence.

This is one thin vertical slice, not a course platform. The reference is the owner's [LearnHarness walkthrough](learnharness-goal-walkthrough.md), with tentative positive feedback on its plan/first teaching step. Assessment grounding and long-term learning quality remain open; another comparison is not a prerequisite to building this path.

## Recommended boundary: one conversation, zero or one lab

- New **learning** sessions exist independently of a lab. Keep their records at `<labs-directory>/.learning-harness/sessions/<id>.json`, under the existing store lease. This adds course-level records without moving the course repo or restructuring its labs.
- Give new records a versioned learning format and a distinct ID namespace, e.g. `learning_<hash>`. Creation identity depends on the immutable creation request, **not** the later lab choice. Keep create-ID/payload mismatch detection and Swift/backend identity parity.
- Initially no lab is associated. Reading a spec or mentioning a lab in a plan does not attach it. When the learner explicitly chooses **Use this lab** within the session, save that association and the supplied spec snapshot through one idempotent command. The ID, path, questions, assessment, plan and receipts do not change or move.
- Support at most one associated lab in this slice. Do not invent a multi-lab scheduler, automatic switching, a synthetic “general” lab, or a second conversation whose summary replaces the first.
- Existing v1 `<lab>/sessions/*.json` are no longer supported or discovered (§21); they are never converted to teaching sessions.
- Discovery/resume covers goal-first learning in the neutral directory only. Neither discovery nor open/watch sends a tutor request. Tagged identity remains independent of lab choice.

This is the approved new-session architecture choice. Alternatives rejected for this slice: silently assigning cache-stampede at creation; moving/renaming a live record after lab selection; splitting probe and teaching into separate histories; migrating all historical records just to add new learning.

## Build in four reviewable increments

### 1. Goal-first start and durable resume

Implementation boundary: the no-lab, goal-derived prober/material instructions move into this increment as a prerequisite for an honest start. It still ends at the assessment until increment 2 adds the teacher. Legacy probe instructions stay unchanged; this does not change bracketing, grading or assessment doctrine.

Reuse the existing native entry/start transaction, but make the normal new-learning action **“What do you want to learn?” → Send**. Nonblank learner-authored words are required; no lab goal or neutral lab-start message is substituted. Do not create or infer while the learner only browses/types. Keep Resume easy to reach and preserve access to existing probes.

Add the new record/create/discovery contract, generated Swift mappings and neutral session presentation. Keep the bounded durable Start intent, exact create/command identities, acceptance checks, locking and cancellation protections. Version the remembered intent deliberately so an old pending lab start can still recover unchanged. An empty lab catalog must not prevent a goal-first session.

**Proof:** faux/generated-client start from a goal with no spec; crash/lost-receipt recovery without duplication; resume both kinds; no inference on browse/open; no lab-dependent title or fake cached lab. Test new/legacy namespace routing, file ID/create-identity mismatches, and neutral-directory/sessions symlink escapes; tagged IDs do not replace containment/ownership checks. Keep the existing column, semantic appearance and native controls. Session titles/entry summaries may use the actual saved opening, not an extra model-generated title request.

**Increment 1 evidence (2026-11-06):** `just tools-preflight`, `just fmt` and the parent's full `just check` passed, including 313 Node tests, the contract/import/type gates, Swift tests, the app build and actual generated-client/faux-server journeys for neutral and legacy records. New coverage includes empty-catalog start, both mechanics, exact opening/title/identity, accepted-command checks/replay, restart/repair, unavailable counts, canonical-path/temp-symlink refusal, v1 pending-start decoding (including decomposed Unicode), and cancelled/late acceptance. A read-only review found no additional P0/P1/P2 issue; the legacy character-bound regression found during development was corrected and tested. Native rendered entry/physical interaction and real-provider goal probing were not exercised. The existing renderer, scrolling and legacy prompt files are unchanged; no live requests or desktop control were performed.

### 2. Restore the assessment → teacher → plan → learning continuation

Copy LearnHarness's **two agents over one transcript**: prober for goal/understanding; teacher for both planning and teaching. Do not add a planner agent or independent goal-check phase.

For new learning only:

- Derive probe strands from the goal, not an implicitly selected lab. Preserve bracketing, question mechanics, confidence and assessment shape; this is not an assessment-prompt quality patch.
- After successful durable conclusion **and prober settlement**, construct a fresh teacher and continue into planning using the stored handoff/history. Do not wake a teacher from `probe_done.execute` or switch prompts inside the running prober.
- Present approach prose plus a saved, validated `plan_init` dependency map; then wait for the learner's confirmation or changes before teaching. Reuse ungraded questions/conversation for this. **Upstream confirmation is conversational doctrine, not a `plan_confirm` transaction or a third agent phase.** Do not add a mandatory assessment-approval screen.
- Add `quiz`/`explain` with required `nodeId` and `type: predict|check`, validated against the map active when the call is saved, not retroactively against a later replacement. Predictions arrive open before teaching; checks arrive behind “Check your understanding” after teaching. Preserve committed answers and authoritative backend grading/reveals. Both existing mechanics remain supported.
- Permit map rewrites through `plan_init` again. Node tags locate the conversation; they do not award mastery or mark a node done. Displayed teaching begins with the first tagged teacher question, not map creation.

Save map results and expose them read-only using the existing Mermaid renderer in the learning column; retain earlier versions in history and make the current map/position available without requiring a new floating graph window or sidebar. Keep decisions/submissions native. Exact detailed native layout is an implementation design task within this approved visual system, not a redesign authorization.

Update **all** terminal-probe assumptions together: record question collection/invariants/repair, command acceptance/recovery, phase tools, contract/history/SSE, Swift enablement and composer/phase labels. A teacher question must survive restart instead of being closed as an illegal post-probe question.

Automatic handoff is part of the still-running successful learning flow, not mount-time recovery. Persist its intent/consumption so it cannot launch twice. Abort, failure, shutdown and an interrupted handoff must remain distinguishable; reopening restores state and offers explicit Continue/Retry where needed rather than silently spending quota. Reuse the existing acceptance lane and receipts; a general background-job system is not required just for this transition.

**Proof:** deterministic faux path through probe, proposed/revised plan, approval and one predict/teach/check cycle; history/keys preserved; missing/invalid node tags and invalid graphs return correctable tool errors; teacher-question crash recovery; no teacher turn before durable settlement or on legacy resume. Inject crashes around conclusion, handoff, map save and teacher question/answer. Remove/rename a previously used map node and reopen: historical questions, answers and reveals must survive, while new invalid tags get correctable errors. Compare actual request prompts/tool registries/history, not just displayed phase names.

### 3. A bounded existing-lab bridge

The tutor needs enough material to recommend a real lab, not a fabricated exercise. Add narrow read-only course operations: **list lab IDs/title/Goal** and **read a spec by validated lab ID**. Persist successful reads/results in the conversation so what was actually supplied is inspectable. Do not inject every full spec or import other sessions' assessments as current learner evidence.

Reuse/extract the record store's canonical-path/contained-spec loader. `labMaterial()` alone is **not** that security boundary: it joins and reads the named spec without the catalog's resolved-file containment check. No arbitrary host paths or shell execution are introduced. These are bounded course-data operations, not the general agent filesystem/container bridge.

The teacher explains how a candidate lab serves the goal. The learner may continue conceptual teaching or decline it; no fit means **no forced lab**. A secondary native chooser can reuse the catalog/introduction components and submit an explicit **Use this lab** command. Do not parse approval or a lab slug out of tutor prose. Reading/recommending/`plan_init` alone never associates a lab. Preserve current pending-question rules: resolve/skip before a new lab-use action, not a new interruption channel.

On explicit choice, atomically save the association and exact material supplied, then let the teacher continue over the same record. Repeated commands must neither duplicate material nor create another session. Reopening does not silently replace the saved spec with a newer file. Changing to a second lab is outside this slice.

**Proof:** valid recommendation/read/choice; decline and no-fit paths; deleted/unsafe/symlinked specs; lost association receipt and delayed retry; one stored association/context snapshot; stable ID/history before and after choice; no association caused merely by reading. Busy/pending-question rejection leaves association/material unchanged; a second different lab is refused; same command ID with changed payload conflicts. Accepted-command replay still succeeds after its spec changes/disappears, without rereading material or starting another turn.

### 4. Reach one real task and measured-result discussion

Use cache-stampede only as the first **validation lab**, not the default for arbitrary goals. Its code already includes single-flight, a five-second event-1 TTL, 50 ms database reads and an event-1 database-fetch log; do not ask the owner to rebuild them as though absent.

For a genuinely suitable goal, explain one existing experiment and the evidence it can establish. Teach/check the prerequisites first. Then the learner records a prediction (outcome, confidence, because) in the spec, runs externally, and returns with the summary and relevant log excerpt. The existing recipe is `just run-k6` and uses `/scripts/load.ts`, not the spec's stale `/scripts/load.js` example. No lab commands are run by the app or assistant in this milestone's validation setup.

The tutor compares the prediction with the **supplied evidence**, asks for missing evidence rather than inventing it, and poses one applied transfer check. A k6 latency summary alone does not prove one database fetch per expiry. Use ordinary durable pasted input; there is no need for result-file tooling to exercise this loop.

Before the owner resumes the real lab, agree/add its still-missing `## Who writes` section by hand, as already required by the course plan. Explain the experiment before asking for documentation: the lab's notes specifically record that transcription without understanding was friction. No automatic spec/notes edits or new scaffolding generator are included.

**Proof:** faux fixture exercises prediction → pasted observations → evidence-grounded discussion → transfer check; the owner then tries one suitable real path. This does not complete the whole lab, validate every build phase or establish retention.

## Copy, reuse, adapt

| Copy from LearnHarness | Reuse here | Necessary adaptation / explicit limitation |
|---|---|---|
| Goal-derived probe, teacher method/planning/predict/check, session-local plan parser/DAG and tagged teacher questions | Existing question authoring/healing/shuffle/grade/stopper, saved transcript and assessment | Remove the new-learning selected-lab requirement and temporary post-assessment stop; retain those contracts for legacy probes |
| Fresh-agent handoff, whole transcript, stored user-role marker | Existing saved handoff, per-message saves, lanes, receipts and recovery | Durable continuation integrated with our explicit-event record rather than copying upstream's jobs subsystem |
| Proposed map, confirmation and revision; position derived from tagged calls | Native controls, persistent content page, bundled Mermaid, reading-follow behaviour | Native plan presentation, not a port of the React floating-DAG UI |
| Referenced material informs a route rather than becoming the syllabus | Existing safe catalog/spec projections | Bounded course reads first; optional lab association, external work and measured-outcome predictions are our lab adaptation |

Pin new copied sources to upstream `713377f366771e3e4730e6acd1bc290e0ebc6d6e` with provenance fixtures/tests. Do not refresh the current unchanged shared fragments wholesale. The core teacher copy set is `05-method`, `10-planning`, `20-teaching`, `28-predictions`, `30-question-principles`. The original legacy-prompt preservation requirement is superseded by §21; keep every fragment composed by learning byte-identical. New-learning material/capability instructions must tell the truth about supplied/read course material and missing optional tools.

The app still has no research/PDF/demo/visual/image workers or general learner-file tools. Omit capability-specific teacher fragments `40-jobs`, `50-demos`, `55-images` from this bounded registry and adapt references to absent capabilities, including research in planning, only as required; record each proposed deviation and reason in spec §11 **when implementation is approved**, not as an unreviewed method improvement. Preserve the unchanged voice/accuracy/thinking/question/confidence/formatting doctrine. This scope deliberately does not reproduce the roadmap-repo interaction yet; that needs an approved material-access/mount boundary, not permissive host reads.

**Upstream inconsistency found, not silently fixed:** `tools/plan.ts` says “5–15 nodes”/“one reasoning step per node”; `teacher/10-planning.md` says no size ceiling/coarse landmarks spanning several steps. The parser enforces neither restriction. Do not turn the stale description into an app limit or silently rewrite the copied method. Resolve/document the wording choice before copying that tool description.

## Implemented offline path (2026-11-06)

- New learning continues over one transcript from the saved assessment into a
  fresh teacher, a validated map, ordinary-message confirmation and both
  prediction/check mechanics. Legacy probes remain terminal.
- The map and earlier versions render in the existing Mermaid reading column.
  Node position is derived from calls, not an understanding/completion score;
  authoritative snapshot/settled metadata also covers invalid or aborted calls.
  Checks and teaching decisions wait behind the reading gate, with optional
  reading thoughts separate from answer thinking. Plan confirmation stays open.
- Curated teacher reads expose lab metadata or one contained spec, with saved
  read/chosen material inspectable. The native chooser uses the normal exact-ID
  acceptance lane; idle goal conversations need no extra assessment prerequisite.
  Busy/pending-question/recovery/uncertain states still block choice.
- Explicit choice saves one association and the exact supplied snapshot atomically.
  Same-command replay precedes reads, even after deletion; stable creation/path,
  map/question history and legacy namespace routing are retained.
- Scripted fixtures reach prediction → external instructions → pasted summary →
  missing-log request → supplied excerpt → bounded discussion → applied transfer.
  No real experiment or provider-quality claim follows from that fixture.

Independent OpenAI core/runtime and Claude native source reviews were combined
with root testing. Corrections included late Abort persistence on both handoff
seams, raw-call phase consistency, truthful session-map capability wording,
Mermaid keyword-safe aliases, direct generated Swift field mapping, and a
faux-transcript registry mismatch exposed by the actual generated-client journey.
The original blocked Claude workers were canceled, their saved work continued in
source-only context forks, and the parent finished and checked their remaining work;
cancellation itself was not counted as successful delegation.

**Final verification (root, 2026-11-06):** `just fmt` and the complete `just check`
passed: 368 Node tests (zero failures), import/type/contract-drift gates, Swift
unit and offscreen tests, SwiftFormat lint, the macOS app build, and real
generated-client/faux-server journeys. The latter exercise both teacher mechanics
through map/approval/predict/teach/check, plus lab read/explicit choice/replay and
resume alongside legacy probes. Native offscreen tests are not owner-desktop
inspection; the owner trial below is still required. No live tutor request,
real lab command, desktop operation or course-content edit was performed.

## Owner input needed after offline implementation

Do not spend quota or operate the desktop to finish the checks below without
owner approval. The assistant can finish code, faux journeys, formatting,
contract checks, builds and reviews first.

- Owner-run acceptance: open the goal-first flow with Sol selected explicitly,
  inspect the map/check/chooser in light/dark and a narrow window, and judge whether
  the proposed route and first teaching step are useful. Saved new-learning
  assessments should continue explicitly rather than requiring a repeated probe;
  legacy lab probes retain their terminal contract.
- Before real cache-stampede work, agree its missing Who writes section. For the
  first investigation of the existing single-flight implementation, the proposed
  split is: learner writes the prediction and observations and runs externally;
  tutor explains/interprets; no code changes or agent file writes in that
  experiment. This is a proposal for owner approval, not an edit to the course.
- The real experiment and usefulness verdict remain unverified until the owner
  undertakes that path. Scripted evidence-transfer checks cannot establish either.

## Completion and limits

Run `just fmt` before code commits and `just check` before declaring code completion. Exercise the actual generated client/server/faux journey, then owner-assisted native checks of the affected entry, map, collapsed check, recovery and lab transition in light/dark and a narrow window. Existing offscreen tests/builds are not visual or real-provider evidence. No desktop control or live inference is authorized by this proposed plan alone. For an approved owner-run trial, select Sol explicitly rather than silently changing the launcher's current Luna default.

Done for the slice means: a real owner-authored goal can reach an approved route and checked teaching, optionally continue into one appropriate existing lab experiment, and resume with all saved work intact. The owner judges usefulness; transport/tests do not establish assessment truth. Declining a lab or having no matching lab must still leave a usable learning session.

Not included: RAG/indexing, arbitrary external-repo/PDF access, research workers, container execution, agent code-writing tools, course restructuring/editing, multi-lab scheduling, knowledge graph, drills/practice, compaction, renderer replacement, general UI polish or speculative assessment-prompt fixes. New ordinary-message uncertainty/draft persistence guarantees are not added beyond today's approved limits.

A bounded independent read-only review found no architectural contradiction; its three requested regressions (historical-map validity, lab-command rejection/replay, neutral-store containment/ownership) are included above. This is plan review, not implementation or runtime verification.

## Sources opened for this plan

- Product/flow/constraints: `PRODUCT.md`, `DESIGN.md`, `docs/{spec,teaching-methodology,decisions,experience-map,course-repo-plan,macos-design-guidance,learnharness-notes,learnharness-goal-walkthrough}.md`, `docs/design/probe/README.md`, `app/README.md`.
- Current boundaries: `packages/record/src/{file,schema,ids,store,transcript,repair}.ts`; `packages/session/src/{index,decide,material}.ts`; `packages/phases/src/index.ts` and prompt provenance README; `packages/questions/src/authoring.ts`; `packages/contract/src/index.ts`; `app/App/SessionWindow.swift`; `app/Package/Sources/Session/{LabEntryView,LabIntroductionView,SessionView,SessionReadingContent}.swift`; `Questions/ConversationDocument.swift`.
- Upstream at the pin above: `docs/architecture.md`, `docs/archive/probe-teach-split.md` (historical; current source wins), `src/agent/prompts/{README,prober/10-probe-doctrine,teacher/*}.md`, `src/agent/tools/{plan,mermaid-plan}.ts`, `src/core/{plan-tree,phases}.ts`, `src/core/contracts/plan.ts`. Independent read-only investigation also checked the complete agent registries/handoff functions and shared fragments; no upstream requests were run.
- Actual validation lab: `~/workspace/legacy-labs/cache-stampede/{spec.md,notes.md,justfile,api/index.ts,scripts/load.ts,compose.yaml}`. Commands/code were inspected, not executed; current service availability, dependencies, metrics and runtime behaviour were not tested.
