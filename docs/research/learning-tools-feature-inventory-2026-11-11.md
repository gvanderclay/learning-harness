# LearnHarness and DeepTutor: feature inventory and LearningHarness gaps

Source review: 2026-11-11. Four DeepSeek workers (`opencode-go/deepseek-v4.1-flash`) reviewed LearnHarness, DeepTutor's learning product, DeepTutor's knowledge/research tools, and our current implementation. The coordinator consolidated their reports, inspected selected source files independently, and corrected local-comparison overclaims.

**Bottom line:** LearnHarness's strongest missing pieces for us are **live practice, cross-session coverage reuse, background research/demos/visuals, and long-session compaction**. DeepTutor's are **durable objective-level evidence, scheduled review, reusable questions/artifacts, source-aware teaching/assessment, and a multi-document knowledge library**. We already share much of LearnHarness's core teaching flow; these are extensions around it, not reasons to replace it.

This is an inventory, **not an approved implementation plan or a teaching-method change**. “Does well” below means an inspectable mechanism or useful capability, not demonstrated superiority in learning outcomes.

## 1. Versions and evidence limits

| Repository | Reviewed HEAD | State |
|---|---|---|
| Our LearningHarness (`.`) | `7821760745a7f9a124cee0e56224c220c9961a80` | Backend source unchanged during the review; unrelated instruction edits/deletions and `.impeccable/` were present. |
| LearnHarness (`../learnharness/`, **LH** below) | `713377f366771e3e4730e6acd1bc290e0ebc6d6e` | v0.5.0 source; clean tree. |
| DeepTutor (`../DeepTutor/`, **DT** below) | `60fb3bdfddb30b7740c7ce3bd9b28d908f2af6db` | v1.7.2 source; clean tree. |

Status:

- **Implemented:** source, registration and/or route/component wiring were traced. Not runtime acceptance.
- **Optional:** implemented but requires settings, credentials, a module, external service or executable.
- **Source-only/gated:** code exists, but its built/enabled product was absent in this checkout.
- **Doctrine:** the model is instructed to do it; code does not establish compliance.
- **Partial/unverified:** narrower implementation or incomplete trace; not counted as full parity.

No app, model/provider, web request, build, benchmark or test suite was run. External repositories were not changed. Workers read a mixture of complete files and targeted ranges; their reports disclose which. No claim here establishes grading calibration, effective mastery thresholds, retrieval superiority, security robustness, UX quality or learning gains.

Citation prefixes: **LH** paths are relative to `../learnharness/`. **DT** backend paths (`learning/`, `capabilities/`, `services/`, `agents/`, `tools/`, `knowledge/`, `book/`, `reading/`, `notes/`, `visualizers/`, `modules/`, `plugins/`) are relative to `../DeepTutor/deeptutor/`; DT `web/`, `deeptutor_cli/` and `apps/` paths are relative to `../DeepTutor/`. Unprefixed local paths are relative to this repository; adjacent filenames in a citation share its stated directory.

## 2. What we already have — not gaps

| Current local capability | Boundary / evidence |
|---|---|
| Learner goal → adaptive probe → teacher plan → predict/teach/check | Prober/teacher construction and tool sets: `packages/phases/src/index.ts:357-425`, `packages/session/src/index.ts:495-563`. Bracketing, plan quality and repair cadence remain model-led doctrine. |
| Multiple-choice and free-recall questions, committed keys, thinking, confidence and completed-answer review | `packages/questions/src/authoring.ts:21-125`, `packages/questions/src/index.ts:457-566`, `packages/session/src/history.ts:78-207`. Choice grading is code; recall grading is model judgment. |
| Validated dependency plan and ordinary Mermaid lesson diagrams | `packages/record/src/plan.ts:13-102`; `packages/phases/prompts/teacher/10-planning.md:15-33`. A tag is position, not mastery. |
| Source-grounded diagnostic preparation and exact-question/private-key checking | `packages/session/src/probe-evidence.ts:176-455`, `probe-verifier.ts:14-45,150-200`; single-use receipt admission: `packages/record/src/probe-preparation.ts:579-720`. Entailment and quality remain model judgments. |
| Exact, scope-bound consent to unsourced diagnostic practice | `packages/questions/src/probe-source-gap.ts:17-120`, `packages/record/src/probe-preparation.ts:449-487`. Consent grants no file/network permission. |
| Allowed-folder text discovery/read/search and PDF reader | `packages/sources/src/tools.ts:235-584`, `packages/pdf-reader/src/index.ts:63-65,150-460`. No arbitrary host access or writing; PDF work blocks the current turn. |
| PDF outline, printed labels, local semantic search, cached text/vectors and checked quotations | `packages/pdf-reader/src/tools.ts:1-86`, `quotes.ts:18-123`, `packages/pdf-search/src/index.ts`. Text quote checking does not prove the inference or answer. |
| Runnable retrieval calibration | `packages/pdf-search/scripts/calibrate.ts:1-217`: frozen questions, per-query rankings/hit@5/MRR@10 and regression bounds using existing local weights. Not a generic user-facing KB evaluation product. |
| Optional lab selection, saved spec snapshot and measured-run teaching doctrine | `packages/session/src/course.ts:86-140`, `packages/record/src/reduce.ts:255-298`, `packages/phases/prompts/teacher-shared/30-learner-files.md:11-19`. Learner runs commands and writes Predictions/Results externally; no automated experiment/checkpoint engine. |
| Durable records, recovery and replay-safe commands | `packages/record/src/store.ts:95-146,286-410`, `repair.ts:12-109`, `recovery.ts:5-36`. Prior sessions are stored, but not exposed as current learner evidence to a new tutor. |

## 3. LearnHarness inventory

Most of our probe/plan/teach method is already copied from LearnHarness. Its useful lead is in completing the learning lifecycle and providing supporting tools.

| Feature it offers | Upstream status and evidence | Comparison with us |
|---|---|---|
| Goal-first probe/plan/teach; confidence and thinking; live dependency map | Implemented mechanics + doctrine. LH `src/agent/tools.ts:205-349,352-470`; `src/agent/prompts/{prober,teacher,shared}/`. | Already substantially shared. Our source-grounded diagnostic gate and learner-facing assessment split are additions, not missing upstream features. |
| **Separate live practice sessions** | Implemented. LH `src/agent/tools/practice.ts:77-249`; `src/core/contracts/chat.ts:16-33`; `components/practice-dock.tsx:68-218`. | **Absent.** We currently stop at learning-session checks. |
| Hidden committed practice solution, one-active-problem gate, conclusion/reveal and structured outcome | Implemented. LH `src/agent/tools/practice.ts:77-192`; `components/practice-cards.tsx:61-156`. | **Absent.** Different from our teacher's committed answer to a check. |
| Recall/discrimination/composition demands; R0–R5 hints; fresh-surface retests; learner-paced pause | Doctrine + recorded metadata. LH `src/agent/prompts/practice/00-base.md:5-33`, `10-doctrine.md:31-128`. | **Absent.** Retest completion and hint discipline are not code-enforced upstream. |
| **Persistent propositions/chains graph**, extraction, identity audit and merge | Implemented. LH `src/core/contracts/graph.ts:1-20,40-60,130-175`; `src/agent/subagents/extraction.ts`; `src/core/coverage.ts:87-190`. | **Absent.** Graph records covered ideas/provenance, not understanding or grades. |
| Graph browsing and explicit graph-seeded teaching/practice starts | Implemented. LH `components/graph-view.tsx:811-906`, `components/chain-table.tsx:103-200`; `app/api/chats/route.ts:44-70`. | **Absent.** Useful cumulative material and practice selection. |
| Prober/practice reads past coverage on demand | Optional, settings-gated. LH `src/agent/tools/graph.ts:43-92`; `src/agent/tools.ts:324-328`, `src/agent/tools/practice.ts:220-249`. | **Absent.** Reader returns names/dates, not previous answers, full statements or mastery. Teacher has no such graph reader. |
| Notes/folder import, PDF→Markdown, source organization/provenance | Implemented. LH `app/api/graph/import/route.ts:55-140`; `components/notes-import.tsx:91-127`; `src/server/source-organization.ts`. | **Absent as ingestion.** We can already read allowed notes/PDFs on demand; persistent import is a separate capability. |
| **Background web research and PDF reading** | Implemented; search service optional. LH `src/agent/tools/jobs.ts:34-76,142-190`; `src/agent/subagents/researcher.ts:25-111`; `src/server/jobs.ts:3-53,251-280`. | **Research/jobs absent; PDF already present synchronously.** The gap is web discovery and asynchronous delivery, not PDF reading itself. |
| **Interactive HTML demos tested before delivery** | Implemented source gates. LH `src/agent/subagents/demo-builder.ts:49-134,234-252`; `components/artifacts/demo-card.tsx:140-149`. | **Absent.** Headless execution can catch broken interaction; it cannot prove a simulation teaches the right thing. |
| SVG figures rendered and inspected; annotation over learner images | Implemented source gates. LH `src/agent/subagents/visual-maker.ts:226-290,390-394`; `src/agent/tools/jobs.ts:54-68,161-172`. | **Absent.** We already render Mermaid, but have no visual-maker/annotation workflow. |
| Read/display learner images with saved snapshots | Implemented, vision-dependent for model inspection. LH `src/agent/tools/read.ts:120-140`, `show-image.ts:12-49`. | **Absent for standalone images.** Our PDF reader's page rendering is not the same feature. |
| **Teaching-aware compaction**, preserved tail/plan/current moment | Implemented. LH `src/core/compaction.ts:50-62,230-250,390-434`; `src/server/compaction.ts:144-200`. | **Absent.** Important for long sessions; summaries are model-authored and may lose nuance. |
| Context/cache/cost meters, per-job usage, explicit unknown/CLI billing labels | Implemented. LH `components/stats-bar.tsx:26-97,130-166`; `src/core/cost-summary.ts`. | **Partial.** We save foreground/checker/PDF usage and have private diagnostics, not equivalent learner-facing accounting. |
| Strong/cheap/vision slots, role overrides, session model/thinking selection | Implemented. LH `config.ts:49-61`; `src/core/settings.ts:326-336`; `app/api/chats/[id]/settings/route.ts:1-45`. | **Absent flexibility.** We use one launch-configured model for all roles. |
| Custom OpenAI-compatible endpoints, subscription connections, official Claude Code CLI bridge | Optional. LH `src/agent/models.ts:18-24,132-194`; `src/agent/claude-code/{provider,stream,tool-bridge}.ts`. | **Partial overlap:** ChatGPT OAuth already exists here. Custom/local endpoints and Claude CLI are additional paths; Anthropic remains explicitly deferred locally. |
| Side-question threads anchored to passages; citation chips/comments; session find/export | Implemented wiring. LH `components/side-thread.tsx:20-34,119-175`, `citation-chip.tsx:31-95`, `session-find.tsx:51-201`; `app/api/chats/[id]/markdown/route.ts:1-33`. | Likely useful **provisional UI gaps**; the local baseline did not exhaustively audit equivalent native affordances. No UX acceptance was run. |
| Queued steering and mid-turn dismissal | Implemented. LH `components/queued-steers.tsx:2-25`; `src/server/dismissal-park.ts:1-35`. | We currently reject new messages while a turn runs. This is a turn/recovery behavior choice, not merely a button. |
| Dictation, themes, keyboard rebinding, path attachments, editable prompts | Implemented/optional service. LH `components/dictation.tsx`, `src/core/{dictation,themes,keyboard}.ts`, `src/store/prompt-overrides.ts`. | Dictation deferred; broader convenience/settings features were not exhaustively compared. Prompt overrides are deliberately unsupported locally. |
| **Flashcards: FSRS-6 scheduled, self-rated review**, decks, graph/file generation | **Source-only/gated in this checkout.** LH `plugins/flashcards/src/scheduler.cjs:1-217`, `plugins/flashcards/README.md`; built `core-plugins/` absent and plugins disabled by default. | **Absent.** Not native live practice, not blind-graded drill. Corrects the blanket “LearnHarness has no spaced repetition” claim. |
| Coding questions, drawing pad, rich-code-notation plugins | **Source-only/gated.** LH `plugins/{coding-questions,drawing-pad,rich-code-blocks}/README.md`. | Absent; coding plugin explicitly runs local code **unsandboxed**. Not a safe drop-in for our future container boundary. |

### What LearnHarness does particularly well

1. **Practice is a real workflow, not “ask more quiz questions.”** A committed solution, working trace, hint ladder, conclusion/reveal, miss classification and pause make the distinction concrete. Fresh-surface retests and interleaving are doctrine, not a scheduler.
2. **Coverage reuse has restrained semantics.** The graph stores ideas and provenance rather than fabricated mastery scores. A new prober sees what was covered and can investigate, not simply inherit “the learner knows X.”
3. **Expensive support work has its own lifecycle.** Research/PDF/demo/visual jobs acknowledge dispatch, track work/usage, and deliver into the lesson later. This is substantially more than an async function.
4. **Generated artifacts have concrete admission checks.** Demo execution and render-and-look visual gates are useful checks against broken artifacts, while remaining short of semantic or pedagogical validation.
5. **Long-session operation is a product concern.** Compaction and honest cost/context labels make extended tutoring more viable. That is an infrastructure gap even before adding more learning modes.

## 4. DeepTutor inventory

DeepTutor is a broader study workbench. Its four central learning surfaces are **Books, Mastery Path, Practice and Immersive Reading** (`web/components/learning/surfaces.ts:44-103`). It has CLI, Web/API, SDK and an Electron shell; not every web learning surface has a corresponding CLI command.

| Feature it offers | Status and evidence | Comparison with us |
|---|---|---|
| **Durable objective-level learning path**, typed memory/procedure/concept/design objectives | Implemented. DT `learning/models.py:81-195,736-835`; `learning/policy.py:36-95,281-390`. | **Absent.** Our plan is session-local position, not durable progress/mastery. DeepTutor's mastery is a policy/model-derived estimate, not validated knowledge. |
| Test-out, assessed gates, explicit learner override and objective deferral | Mechanics implemented; test-out use also doctrine. DT `learning/mastery.py:17-37`; `learning/policy.py:137-158,281-390`; `capabilities/mastery/tools.py:1984-2104,2303-2330`. | **Absent as durable progress.** Override and deferral are kept distinct from assessed success. |
| **Scheduled review**, type-specific intervals, evidence replay, retention target and four strategy presets | Implemented. DT `learning/scheduler.py:17-24,282-380,520-575`; `learning/review_strategy.py:33-144`. | **Absent.** Explicitly a baseline forgetting model, not a calibrated FSRS fit. |
| **Question bank/mistake queue**, due-ordered review, Again/Hard/Good/Easy, analytics | Implemented. DT `learning/assessment.py:330-520`; `services/practice/{storage,scheduler,analytics}.py`. | **Absent.** Local answers remain reviewable in their own session, not as a cross-session practice bank. |
| Safe preview/commit import of CSV/TSV/XLSX/JSON question sets; Anki note export | Implemented. DT `services/practice/importing.py:1-212`; `notes/anki_export.py:1-40`. | **Absent.** Anki export is for notebook flashcards; do not assume every question-bank item has the same export. |
| **Exact question/key source binding for source-grounded mastery checks**, fingerprint validation and duplicate-correct-item refusal | Implemented mechanics + model support judgment. DT `learning/semantic_assessment.py:230-448`. | **Narrower locally:** our checker gates diagnostics, not teacher checks. Binding is conditional on source evidence; not a universal factual guarantee. |
| Semantic answer judging with partial/ungraded; ambiguity does not become a false wrong grade | Implemented mechanics + model judgment. DT `learning/semantic_assessment.py:44-112,172-220`. | **Absent as structured semantic verdicts.** Choice grading exists here; free recall is tutor-judged against its commitment. |
| Challenge/void/correct a bad question or key, skip, defer | Implemented. DT `capabilities/mastery/tools.py:2136-2330`; `learning/service.py:2356`. | We already have skip. **Challenge/repair/recomputed downstream progress** is the distinct gap. |
| Source-prepared, objective-bound teaching/assessment evidence packets and an unavailable-evidence path | Implemented, source/vision-dependent. DT `learning/lesson_evidence.py:645-1010`; `capabilities/mastery/pipeline.py:96-200`. | **Absent for teaching.** We already have a diagnostic brief and on-demand PDF tools. The gap is objective-level teaching preparation/gating, not generic grounding. |
| Learner profile and evidence-bound teaching preferences/feedback | Implemented. DT `learning/models.py:640-700`; `learning/teaching.py:1-170`. | **Absent as a persistent profile.** Current goals, assessment and conversation already inform our plan. Persistent intake and teach-first preference would change the method. |
| Bounded tutoring summaries with archive-id recall, separate from progress; broader cross-surface memory | Implemented; broader subsystem partially inspected. DT `capabilities/mastery/memory.py:23-36,130-260`, `history.py:52-120`; `services/memory/`. | **Absent.** Durable conversation storage alone is not active tutoring memory. |
| Generated books with typed text/quiz/figure/interactive/etc. blocks | Implemented block registry. DT `book/blocks/base.py:205-241`; `book/blocks/quiz.py:14-121`. | **Absent.** Declared “guided learning” block types without a generator are not counted. |
| Immersive PDF/EPUB/web/media reading, selection/viewport grounding, annotations and reading actions | Implemented/optional formats/services. DT `capabilities/reading/capability.py`; `capabilities/reading/tools.py:178-530`; `reading/{quiz,study_guidance,translation,read_aloud}.py`. | **Absent as a reader product.** We have tutor PDF reading, not a reading workspace with page/selection-aware tutoring. |
| **Indexed multi-document KBs**, incremental ingestion, linked folders/GitHub/web sources, inventory | Implemented/optional connectors. DT `knowledge/add_documents.py:109-131,253-270`; `knowledge/manager.py:1955-2430`; `tools/builtin/__init__.py:501-596`. | **Absent library layer.** Our cache is per-PDF, not a searchable maintained corpus. |
| Office/EPUB formats and parser choices; OCR/structured figure/table extraction where configured | Optional parser modules. DT `utils/document_validator.py:16-45`; `services/parsing/engines/factory.py:1-150`; `services/rag/pipelines/llamaindex/document_loader.py:77-180,344-520`. | **Absent for non-text/PDF formats and OCR.** Parser capability lists are broader than the KB upload allowlist. |
| Hybrid BM25/vector retrieval, optional reranking, document filtering, structural exercise lookup, alternative graph/page-index engines | Implemented/optional engines. DT `services/rag/pipelines/llamaindex/retrievers.py:195-330`; `rerank.py:88-130`; `services/rag/factory.py`. | **Additional retrieval mechanisms**, not demonstrated better results. Our exact + semantic PDF search is already calibrated on our books. |
| Page/figure/crop source reopening with document hash, page label, parser/bbox/asset metadata | Implemented, vision-dependent. DT `services/rag/pipelines/llamaindex/pipeline.py:440-530`; `tools/builtin/__init__.py:167-500`. | We already have canonical PDF hashes, actual-page provenance, labels and checked text quotes. **Stored figure/crop assets** are the gap. |
| **Generic KB eval/eval-diff commands**, saved rankings and multiple retrieval metrics | Implemented. DT `services/rag/eval/metrics.py:1-213`; `deeptutor_cli/kb.py:473-565`. | **More general product tooling**, not “we have no eval harness.” Our manual calibration script already evaluates retrieval reproducibly. |
| **Deep research** with confirmable outline, selectable depth/output mode, subtopic loops and cited/partial reports | Implemented, provider-dependent. DT `agents/research/request_config.py`; `capability.py:25-70`; `pipeline.py:527-740,1286-1420`. | **Absent.** Web research is intentionally deferred. Independent report-file persistence was not established. |
| Paper/library research tools; paper-vs-pinned-code audit; guarded web search/fetch | Implemented/optional services. DT `tools/research_tools.py:100-400`; `tools/web_fetch.py`; `tools/zotero_search.py`. | **Absent.** Paper audits explicitly do not execute/reproduce experiments. |
| Deterministic reading locate pre-pass; separate bounded attached-context exploration | Implemented. DT `capabilities/reading/capability.py`; `capabilities/explore_context/explorer.py:1-70`. | **Absent as automatic retrieval.** Our diagnostic gate forces accepted preparation, but does not guarantee a deterministic search or evidence for every teacher turn. |
| Validated SVG/Mermaid/Chart.js/interactive HTML, optional GeoGebra, Manim, narrated video/audio | Implemented/optional renderers/services. DT `visualizers/builtin.py:1-369`; `modules/manifests/{renderer-manim,video-lesson,audio-overview}.json`. | Mermaid already exists here. **Interactive/media artifact generation and validation** do not. Renderer validators are not semantic correctness checks. |
| Notebook/favorite/workspace reuse, stable attachment ids, one-time authorized export | Implemented. DT `tools/builtin/__init__.py:1095-1195,1668-1700`; `tools/workspace.py:156-330`. | **Absent.** Reusing prior research/notes as explicit sources is distinct from silently trusting prior learner assessments. |
| Sandboxed code execution with isolation tiers, limits, quotas and generated artifacts | Optional, backend-gated. DT `services/sandbox/config.py:1-90`; `tools/exec_tool.py`. | **Absent by decision.** On a stock Mac without an external runner, exec is not a default usable capability. |
| Broad provider/local-server support, deferred MCP/CLI integrations and subagent backends | Optional. DT `services/provider_registry.py`; `services/subagent/registry.py`; `services/mcp/manager.py:1-40`. | **Broader integrations**, with material maintenance/security costs. ChatGPT OAuth is already shared; do not count it as missing. |
| Plugin extension machinery | Implemented host; **empty catalog**. DT `plugins/catalog.json:1-10`. | Not a demonstrated third-party plugin ecosystem. |

### What DeepTutor does particularly well

1. **It closes the loop after an answer.** A structured assessment can feed durable evidence, progress, error records, due reviews and a reusable question. Our current lifecycle is largely inside one conversation.
2. **It distinguishes different kinds of “move on.”** Assessed success, learner override, deferral, skip and ungraded are separate. That is a useful honesty property even if its mastery thresholds are not suitable for us.
3. **Source grounding extends into teaching and assessment.** Prepared lesson packets, exact-key binding and conservative ungraded handling address more than finding a plausible citation. These are costly model judgments plus structural checks, not proof of truth.
4. **Sources and outputs can be reused deliberately.** Indexed libraries, notebook saves and explicit attachments support a cumulative study workflow. The valuable distinction is durable material versus a claim about what the learner knows.
5. **Retrieval is independently inspectable.** A generic eval/report-diff workflow and source-page/figure metadata are engineering strengths. No head-to-head retrieval benchmark was performed, and hybrid search is not automatically an improvement.
6. **The research scope is learner-controllable.** Outline confirmation and explicit partial-run labels are useful accountability mechanisms before and after expensive research.

## 5. Highest-value opportunities to investigate

This is a ranking of **questions worth investigating**, not approved work order.

| Opportunity | Best reference | Why it is a real gap | Main trade-off / condition |
|---|---|---|---|
| **Finish the practice lifecycle** | LearnHarness live practice | Learn to retrieve and apply ideas when the target is not freshly named; currently we only have within-lesson checks. | New session/record/UI workflow. Copy upstream doctrine; our planned blind fairness checker is a local deviation, not upstream behavior. |
| **Carry material and evidence across sessions without pretending coverage is mastery** | LearnHarness coverage graph; DeepTutor's separation of memory/progress/artifacts | Less repeated setup and material selection; durable basis for future practice. | Privacy, stale judgments, extraction cost and identity/merge semantics. Prior answer keys must remain private. |
| **Add a deliberate retention/review loop** | DeepTutor schedules and queues; LearnHarness optional FSRS flashcards | Neither scheduled review nor drill exists locally. | Decide the reviewed object and grading contract first: self-rated fact flashcards, live practice and blind-graded drills are different products. Avoid copying DeepTutor's multiple independent scheduling systems. |
| **Support long sessions and slow auxiliary work** | LearnHarness compaction and jobs | No compaction; current PDF work blocks a turn; research/artifact jobs do not exist. | Summary fidelity, exact delivery/restart behavior, abort/usage accounting and cost. Jobs are a separate substrate, not a small prompt change. |
| **Improve assessment recovery and teaching-source support** | DeepTutor ungraded/challenge/repair and source-bound mastery checks | Our source checker is diagnostic-only; no structured challenge/repair of a bad key. | Extra latency/model cost and downstream record semantics. Widening the method gate requires an explicit decision. |
| **Broaden sources and reusable artifacts only when material demands it** | DeepTutor library/reader; LearnHarness demos/images | No maintained multi-document corpus, reader workspace or interactive artifact tool. | Prove value on our books/labs first. Retain our checked text quotes, explicit grants and calibrated PDF retrieval; do not replace them because another project has more engines. |

Smaller convenience opportunities include dictation, transcript search/export, passage-anchored side questions, learner-visible cost/context and model selection. Their local UI absence was not exhaustively verified, so they need a focused native capability inventory before being treated as implementation tickets.

## 6. Local strengths and decisions to preserve

- **Adaptive bracketing rather than a fixed quiz.** DeepTutor's per-objective assessment path is not LearnHarness's floor/ceiling diagnostic method.
- **Code-controlled diagnostic admission:** accepted preparation, source identities and an exact unused receipt before a new-policy diagnostic card.
- **Explicit uncovered-scope consent:** no silently relabelled general-knowledge question as researched support.
- **Allowed folders start empty**, with protected locations and canonical containment. LearnHarness's default home access is not a default to import.
- **Learner-facing starting point is separate from tutor notes.**
- **Strong book tooling already exists:** printed page labels, semantic/exact search and code-checked quotations. A larger RAG registry does not negate that.
- **Hands-on measured-run direction:** optional lab, learner prediction/confidence/because, external experiment, evidence interpretation and transfer check. This is doctrine over existing code, not a completed automated lab engine.
- **Current read-only/no-execution boundary:** additional write/exec/plugin capabilities are security and product decisions, not parity fixes.

The copy rule in `docs/spec.md` §2, existing deviations in §11, current milestone boundaries and `docs/decisions.md` remain unchanged. No feature in this report is an authorization to reopen them.

## 7. Corrections and things not to count

1. **Our “LearnHarness has no spaced repetition” blanket note is stale/incomplete.** Optional Flashcards source implements FSRS-6. Its built plugin was absent here, and it is self-rated review, not core live practice or our planned blind-graded drill. This review records the correction; it does not silently rewrite the historical spec/notes.
2. **Our runnable PDF calibration was initially under-credited.** The actual difference is generic user-facing KB evaluation/report diff versus our frozen two-book calibration, not evaluation versus no evaluation.
3. **We already support ordinary Mermaid lesson diagrams.** Missing interactive/media builders must not become “no diagrams.”
4. **DeepTutor source binding is not universal:** questions with no prepared source evidence do not get the same source contract. Its semantic confidence thresholds and mastery/retention numbers are policy choices, not calibrated probabilities.
5. **DeepTutor has multiple review mechanisms.** Mastery retention and practice scheduling are separate; notebook flashcards also have a simpler review path. Breadth here creates consistency/maintenance costs.
6. **DeepTutor's legacy learning prompts/stage enum and ungenerated book block types are not current product modes.** `mastery_assess.passed` is ignored; the service judges the actual learner answer.
7. **Plugin code is not enabled-product evidence.** LearnHarness's built plugin directory was absent; DeepTutor's third-party catalog was empty. No plugin was built or loaded.
8. **Source gates/render tests are not outcome evidence.** No claim that any tutor's questions, hints, graphics, grades or intervals actually teach better was established.
9. **No source-only “sandbox” assurance.** DeepTutor's backend gate is a meaningful design; its actual containment was not tested. LearnHarness's coding plugin explicitly lacks that boundary.
10. **Some local spec paragraphs describe future scope as if current.** Research jobs and compaction are deferred in spec §12 and absent from runtime despite earlier design paragraphs; current tool composition wins.

## 8. Detailed worker reports

These ignored scratch reports retain the larger row-by-row evidence inventories and explicit unverified areas:

- `.scratch/feature-inventory/learnharness.md`
- `.scratch/feature-inventory/deeptutor-learning.md`
- `.scratch/feature-inventory/deeptutor-knowledge.md` — coordinator correction block supersedes its provisional local overclaims.
- `.scratch/feature-inventory/local-baseline.md`

This repository report is the consolidated deliverable; it has not been committed. No source code, teaching prompt, phase, question tool, provider setting or roadmap approval was changed by the inventory.
