# Source-grounded probing: implementation plan

Status: **implemented offline on the `source-grounded-probing` branch, including the bounded B1–B9/R1–R3/N1 correction round; independent exact-SHA re-review, faux acceptance and coordinator merge remain pending**.
Independent plan review returned findings; this revision incorporates the coordinator's corrections (§15). The owner has now authorized implementation with DeepSeek v4.1/max and OpenAI review (decisions §28). The corrected plan did not receive a second independent clean review; the exact implementation must.
Baseline: learning-harness main `0d128e829531a50544a11e3235eb65df196a76e7`.
This plan changes **learning-harness** so its tutor performs preparation automatically. The owner is not expected to do research in Pi or curate a curriculum before each session.

Worker execution packet: [source-grounded-probing-execution-plan.md](source-grounded-probing-execution-plan.md), with fixed logical contracts, bounds, file ownership and three complete delegated-worker briefs. The subsequent owner instruction to use DeepSeek v4.1/max for implementation and OpenAI review authorizes bounded execution of that packet; live trials and pushing remain excluded.

## 1. Outcome and acceptance boundary

Given a learner-authored goal, the app should:
1. Discover potentially useful material inside the learner's existing allowed folders.
2. Read the relevant content, asking only clarification that materially changes the target/search.
3. Establish a short source-backed account of what abilities to diagnose and what a convincing response would demonstrate.
4. Check a proposed question and its private answer against that preparation **before an answerable question is saved or displayed**.
5. Ask one diagnostic question, wait for the learner's answer, and adapt.

Source preparation establishes a basis for questions; answers establish learner understanding. Neither source-reading nor a few correct choices establish overall interview readiness. “Source-backed” is not “independently validated.”

The first acceptance case is the owner's senior/staff system-design goal. The implementation remains domain-general: no hardcoded software-interview syllabus, level thresholds, book titles or interview persona.

### What this request authorizes now

The owner now authorizes the bounded production code/prompt implementation, independent exact-SHA review, clean reviewed merge and full post-merge gate in the execution packet. Real tutor/model acceptance calls, folder-grant changes, whole-disk inspection, live session/course modification, desktop operation, migration and pushing remain unauthorized. Delegated coding-model use is explicitly authorized.

The prior session audit and DeepTutor investigation already happened; do not repeat them as a prerequisite. The next execution step, after approval, is the bounded baseline/fixture inventory in §12.

## 2. Why this is needed

The inspected session clarified senior/staff/both and immediately asked a technical scenario, with no discovery/read/PDF calls. It had no technical answer or assessment yet. The supported concern is missing preparation, not proven absence of reasoning or an already-invalid diagnosis.

Evidence:
- `.scratch/reports/learning_7723aff8-question-audit.md`
- `.scratch/specs/source-grounded-probing-proposal.md`
- `.scratch/reports/deeptutor-comparison.md`
- `.scratch/reports/deeptutor-question-pipeline-research.md`
- `.scratch/reports/deeptutor-mastery-research.md`

Those .scratch files are local supporting records, not required runtime resources or distributed curriculum. Do not copy private corpus excerpts, personal feedback or pending answer keys into this tracked plan or public fixtures.

## 3. Scope and non-goals

### Included in the proposed first feature
- Local discovery/reading through existing allowed-folder and PDF services.
- A preparation substage within probing, with durable accepted preparation and honest coverage limits.
- Source-backed diagnostic abilities/criteria and exact-question support checks.
- Explicit missing-source behavior and a proposed learner-authorized general-practice fallback (§7).
- Persistence/recovery/admission/privacy tests.
- A limited change to active prober instructions and tool composition.
- Reuse of current native reading, source disclosures, ungraded choices and error/recovery controls.

### Not included
- Web search/fetch or background research jobs inside the tutor.
- A new RAG database, graph, ingestion daemon, global curriculum, cross-session learner profile or scheduler.
- Automatically granting a course folder or selecting/renaming/moving a lab/course.
- A formal senior/staff rubric, numerical readiness score or claim of hiring-outcome validation.
- DeepTutor's course engine, batch quiz, mastery thresholds, new label protocol or per-read summarizer.
- Changes to teacher predict/teach/check cadence, confidence, grading, shuffling, committed-answer immutability or handoff semantics.
- New native setup wizard, phase/screen/sidebar, renderer or appearance redesign.
- Retrofitting every teacher question with the new checker in this slice.

No dependency or new package is expected. If implementation needs a broader persistence/SDK/native architecture change, stop and amend this plan rather than silently widening scope.

## 4. Method decision and references

This is a deliberate addition to the copied teaching method, not an upstream feature accidentally left disabled.

LearnHarness `713377f366771e3e4730e6acd1bc290e0ebc6d6e`:
- `src/agent/prompts/prober/10-probe-doctrine.md`: clarify goal, reason out strands, bracket one question at a time; referenced-material grounding; research sparingly.
- `src/agent/prompts/shared/30-learner-files.md`: locating/reading referenced files is the agent's job.
- `src/agent/system-prompt.md`: the system absorbs logistics.
- `src/agent/prompts/teacher/10-planning.md`: assessment-derived plan and confirmation before teaching.
These files were read in full. The teacher method is not being replaced.

DeepTutor `60fb3bdfddb30b7740c7ce3bd9b28d908f2af6db` (v1.7.2):
- `deeptutor/agents/question/pipeline.py`: explicit Explore → Plan → Question sequence.
- `deeptutor/capabilities/explore_context/{capability.py,explorer.py,native.py}` and English prompt: a narrow source-investigation role.
- `deeptutor/learning/{topic_generation.py,topic_materials.py,lesson_evidence.py,semantic_assessment.py}`: distinguish inventory/content; availability; objective-bound packets; covered/missing; exact-question support.
- `deeptutor/capabilities/mastery/prompts/en/mastery_loop.yaml`: ability/goal-based targets, real exam examples and source limits.
Coordinator read those relevant files in full; supplementary research traced the full Mastery tool/service admission paths. See reports for exact line ranges and verification limits.

We borrow the preparation/evidence/admission pattern, not a claim that DeepTutor validates interviewing competence. Its draft document-name coverage is not sufficient for our gate, and its selected-material workflow does not replace discovery within our allowed folders.

**Approved evidence exception:** `docs/spec.md` §2 normally defers non-forced method changes until approved lab-notes evidence. Decisions §28 records the owner's approval of this bounded addition based instead on the real non-lab session audit and explicit feature concern. Do not invent/edit lab notes. During implementation, record actual adaptations/reasons in spec §11 and mark the methodology addition; approval is not a claim of upstream parity.

## 5. Intended learner experience

### Relevant sources exist
The learner sends a goal as today. The tutor finds and reads relevant material, clarifies any consequential ambiguity, then gives a short natural transition into the first diagnostic. Sources remain inspectable through existing disclosures.

No mandatory intake form, reading assignment, book selection, curriculum approval or process essay is added. A concrete goal needs no redundant clarification. Discovery permission does not mean every file is relevant or selected as curriculum.

### Sources cover only part of the goal
Proceed within supported scope and state the meaningful limit. Technical books may support questions about mechanisms/reasoning without supporting an overall senior/staff distinction. Do not block useful practice because a statistically validated rubric is absent; equally, do not claim that practice measures a level it cannot establish.

### Material is missing or unusable
Give the specific problem and an actionable choice, using the existing ungraded question mechanism. Never claim a whole book lacks a topic merely because one bounded search failed. See §7 for the proposed fallback.

### Preparation or verification fails
No answerable card appears. Return a correctable internal tool error or a concise recoverable learner-facing failure as appropriate. Abort/Retry/Continue retain their existing meanings; the user is not asked to answer an unchecked placeholder.

## 6. Preparation protocol

Names below are proposed internal API names, not shipped tools.

### 6.1 Preparation as a probe substage

Keep public phases `probe`, `plan`, `teach` unchanged. Keep one transcript and the existing prober→teacher transition.

Before accepted preparation, expose source tools, ungraded clarification, source-gap resolution when applicable, and `probe_prepare`; do not declare graded probing or `probe_done`. The record still refuses a fabricated graded/conclusion call. Tool hiding improves behavior but is not the enforcement boundary.

After preparation, permit adaptive graded probing with question-check preflight (§8). Installed pi-agent-core 1.4.0 supports replacing `context.tools` in `prepareRequest` before each provider request (types and agent-loop implementation checked). Derive the submode from saved state and rebuild both leading declarations and executable tools. Preserve saved-history reconstruction. No Pi patch, new SDK hook, independent planner agent or split transcript is needed.

### 6.2 Discovery and source selection

Use `ls` without a path to discover current allowed roots, `find`/`grep` to locate candidates, `read` for text and `pdf` for targeted PDF content. Use a learner-supplied excerpt or explicitly chosen lab snapshot when applicable.

- Prefer relevant material, not filename matches alone.
- Distinguish evaluation expectations/examples, technical references, and learner context.
- Inspect actual examples/solutions before labeling practice as original or target-calibrated.
- Do not read every granted file or convert book outlines into the diagnostic syllabus.
- Preserve existing truncation, walk, privacy, PDF consent and text-only/vision limits.
- No weights download, auto-grant, ambient credentials or network research is added.
- Reuse usable evidence instead of repeatedly reading the same bytes.
- If discovery is inconclusive, preserve that uncertainty rather than claim exhaustive coverage.
- A self-contained goal with supplied source content may not need filesystem discovery; record that rationale instead of forcing a read ritual.

Source role/authority and the relevance of selected skills remain model judgments, not code-certified credentials.

### 6.3 Durable preparation brief

Tool: `probe_prepare`, with actions `commit`, `reopen` and `report_gap`. The per-request evidence catalog needs no separate tool action or pagination protocol.
- `commit`: submit a brief or replacement naming the exact predecessor/current target revision.
- `reopen`: record a learner-anchored material target change and invalidate the brief for future probing.
- `report_gap`: record a model-judged source gap and its affected scope/criterion IDs. Code checks the target, learner anchors and cited prior discovery/read results (or an actually empty allowed-root result), not whether the search was exhaustive or the gap is semantically genuine. This is not readiness or a successful research claim. A transient model failure is not a source gap.

Use ordinary saved tool results, not a mutable top-level brief/sidecar. The accepted brief contains:
- Protocol revision and server-issued identity from the owning CallRef.
- Current goal/scope and anchors to actual learner-origin input/answered ungraded clarification.
- Candidate diagnostic abilities with stable local IDs, observable criteria and why each serves the goal.
- Per-criterion grounding mode and supporting evidence/source roles; an unsourced criterion instead names the exact prior learner-consent scope (§7).
- Coverage limits, conflicting/unsupported expectations and deferred areas.
- Grounding mode: source-backed, partially source-backed, or explicitly consented general practice.
- Server-derived evidence identities and acceptance metadata.

This is not the teacher plan, a mastery map or a learner assessment. Candidate abilities are not a fixed question set/compulsory checklist.

Proposed safety ceilings: at most 8 candidate abilities, 24 distinct content references and 3 cited spans per ability; each span at most 2,000 Unicode characters, goal/scope at most 2,000, each criterion at most 1,000, and 8 gap notes of at most 500. Source-backed mode needs at least one supported criterion, not a minimum number of files/questions. Larger needs require scoped revisions, not silent truncation. These are resource defaults to exercise in fixtures, not educationally validated optimums.

### 6.4 Evidence and model-visible handles

Address evidence by saved occurrence/result identity, not raw provider tool-call ID (which can repeat) or model-supplied filename.

Eligible support:
- Actual successful nonblank delivered text, with a bounded cited source-body span.
- Successful PDF deliveries with non-null content identity, coherent delivered-page metadata and code-verified text quotes.
- Actual learner-provided excerpts/chosen lab snapshots, labeled as supplied material rather than independently verified authority.

`ls`/`find`, metadata/outlines, errors, abort notices and truncated-away text are not content support. Treat grep as discovery in this first contract; follow useful hits with a content read.

Text `read` results need additive code-generated provenance: canonical identity, decoded-text snapshot hash, delivered-body boundaries/line range and truncation metadata. Preserve identical human-readable output. This prevents generated continuation notices from counting as source quotations. Do not persist undisplayed full-file text or call a decoded-text hash an original-byte hash.

For PDFs, reuse structured quote status/page/hash, not a regex over the brief. Require success and coherent metadata; `savedPdf` alone is only a display-envelope check and can return inspectable failure. Do not equate consulted with read or accept unverified quotes. The guarded adapter must supply canonical identity, not trust the requested spelling. A checked quote supports its text, not a claim that the whole book/page was read. Purely visual/scanned evidence without checked extracted text is an explicit first-slice gap; no new image persistence/visual-certification workflow.

The model cannot be assumed to know generated record IDs. Before each request, provide a compact server-derived catalog of stable handles, tool/target and body/quote locations. Keep actual text in its original result. Include active brief references plus at most 32 recent handles. If older evidence is no longer addressable in that catalog, reread it through the normal guarded tools; that creates a new saved occurrence. No cursor/pagination action in this slice. Expose receipt/brief IDs in model-visible tool content, not only private details. No second transcript/index database is needed.

Server derives spans, paths, hashes and quote status from saved results; callers cannot manufacture them. Summaries never replace the only original evidence.

### 6.5 Acceptance and semantic limits

Before accepting a brief:
1. Validate shape/bounds and actual learner-goal anchors.
2. Resolve citations against successful prior delivered content; compare exact source-body spans/checked PDF quotes.
3. Check current source access.
4. Save only the canonical provenance-checked result. Failed drafts are not readiness.

Criterion selection/coverage remain the prober's judgments. Do not label structural acceptance as semantic validation of a curriculum. No additional preparation-summary verifier is proposed.

The REQUIRED question preflight (§8) examines the proposed criterion, goal fit, claimed source role and exact question/key together. An arbitrary read therefore does not by itself authorize a diagnostic. Quote existence is not entailment or professional authority.

Referenced evidence must already be saved BEFORE the preparation call's assistant batch. Same-batch read+commit cannot create retroactive proof. A graded call in a batch that mutates preparation is refused even if an older brief existed.

## 7. Missing-source and partial-coverage behavior — proposed default for approval

Do not confuse “no validated interview rubric” with “no useful technical support.” Partial grounding is useful when claims stay within it.

A gap can affect the whole goal or only some required strands. Supported criteria remain usable. Unsupported criteria cannot be assessed or treated as bracketed merely because another strand has sources. Before assessing those criteria, offer:
1. **I've added material; look again** — the learner first adds a folder in Settings/provides an excerpt, then asks for another discovery pass.
2. Continue with disclosed **general model-based practice for the named uncovered scope**, without researched/calibrated claims.
3. Narrow/revise the goal, or stop.

Use a narrow internal question tool `probe_source_gap`. Input names the target revision and an earlier saved gap report, including the affected criterion IDs/scope. Its backend factory produces an existing `ask` face/key with fixed wording/option values and `multiSelect: false`; admit it at assistant-save time, end the turn normally, and save the ordinary learner ask answer. This extends the internal question-tool registry/stopper/record mapping, not public face kinds or native controls. Never create a card inside execute.

Consent requires the actual saved answer to that exact canonical question: `values` is exactly `["general-practice"]`, `dontKnow` is false, and `other` is absent or blank after trimming. Any nonblank Other text, different/multiple values, skip, model prose or forged result grants nothing. General practice is then allowed only for that saved target and uncovered criterion/scope fingerprint; adding a different uncovered scope needs another choice. An accepted mixed brief labels each criterion separately sourced or consented-unsourced. A fully unsourced brief is also possible. Never relabel consent as source evidence.

Do not repeatedly ask for consent for the same unchanged scope. Consent authorizes no denied reads, web access or download. A verifier/provider outage offers retry, not automatic fallback.

Before `probe_done`, every strand needed for the agreed lesson scope must be bracketed using source-backed or explicitly consented general-practice questions. Alternatively, the learner can explicitly narrow the target and preparation can be revised. Uncovered strands are not silently dropped, graded from unsupported assumptions, or declared assessed. This preserves the existing bracketing doctrine rather than inventing an early partial conclusion.

With no useful sources, this proposal does add one explicit choice before the first diagnostic. That is a deliberate tradeoff, not “zero intake.” The tutor still handles discovery/preparation; the learner is not asked to curate a curriculum.

The existing generic-client ask path must be tested. If any consumer requires a wider native/API change, stop and amend rather than infer consent from arbitrary prose. If the owner prefers no unsourced practice, omit that branch: source-backed practice remains available, while uncovered scope needs material, an agreed narrower goal, or stopping.

## 8. Exact-question preflight and publication

### 8.1 Existing constraint

An assistant save creates question entries before tool execution. `beforeToolCall` alone is too late; filtering cards without updating `unsavedCardError` would turn a legitimate refusal into an internal throw.

Owners: `record/src/{reduce,transcript,repair,invariants}.ts`, `session/src/{index,request}.ts`, and existing question authoring/healing/shuffle. The admission investigation is DONE: `.scratch/reports/source-grounded-probing-admission-plan.md`.

### 8.2 Two-step admission

1. Draft one candidate through `probe_question_check`: preparation/target revision, criterion ID, selected evidence, diagnostic purpose, existing `probe`/`recall` name and its full authoring arguments including private answer.
2. Normalize/validate using the existing questions package before spending a verifier call.
3. Run one bounded no-tools request through the session runtime. For a sourced criterion, check criterion/goal relevance, exact question AND private key support, source role, ambiguity and claimed scope. A constructed scenario can be a supported adaptation; its full stem need not occur in a source. For a consented-unsourced criterion, provide an empty support set and explicitly ask for general-knowledge judgment of key correctness, internal consistency, ambiguity and goal fit. Do not demand invented citations or describe this as source validation.
4. Validate the verdict and mode in code. Sourced verdicts must resolve their required support indices/quotes; unsourced verdicts must return an empty support set and match the saved scope-specific consent. Rejection/malformed/provider failure yields no approval.
5. Save a server-issued preflight receipt as an ordinary tool result.
6. A LATER ordinary `probe`/`recall` call carries `supportReceipt` in the new-policy prober schema. Only a matching earlier receipt can admit its card.

No new question lifecycle/table, second ongoing dialogue, model IO in the reducer, post-publication revocation or slow semantic message-end hook. Old-v2 and teacher schemas/answer protocols remain unchanged.

A criterion can be provenance-checked yet semantically insufficient; the checker must reject that exact question and explain the unsupported portion. Correction can revise the criterion/brief or candidate, not manufacture a passing citation. Hypothetical scenario names, quantities and stated assumptions are task data, not claims that must appear verbatim in a source. Verify the proposed deduction/answer against those assumptions and supported principles; otherwise the checker would incorrectly reduce design practice to quote recall.

### 8.3 Fingerprints, binding and shared gate

Use two server-computed fingerprints:
- **Preflight contract:** canonical tool + normalized semantic face/full private key + preparation/criterion/evidence identities + criterion grounding mode and, when unsourced, the exact consent/scope identity. Exclude occurrence ID/time; normalize only MC presentation permutation, retaining every option value/label and treating correct values as a set. Preserve all meaningful stem/details/explanation/recall-answer/multiSelect differences and the normalizer's absence/empty rules.
- **Saved binding:** actual question ID + final normalized face/key including actual shuffled order.

A synthetic preflight CallRef is validation-only. The final saved entry must exactly equal `questionFromCall` with its actual occurrence; do not reuse synthetic question IDs or change committed keys.

Store question and small private binding atomically with the assistant entry. Receipts are single-use, determined from earlier bindings plus reservations within the current batch. Failed/rejected calls do not consume them. An unused valid receipt survives interruption for its exact candidate.

One pure `admitQuestions` helper returns admitted entries/bindings and per-call refusals from the PRE-assistant prefix. Share it across append, repair and new-policy invariants:
- Preserve existing mechanic, phase, unsuccessful/length and teacher-map rules.
- Allow ungraded clarification; enforce special source-gap canonical input when that tool is used.
- Require active preparation/criterion, earlier successful receipt and matching exact contract, including sourced/unsourced mode and scope-specific consent. A receipt cannot cross modes.
- Same-batch read/preparation/check cannot supply an earlier result. A batch with preparation mutation cannot admit graded calls.
- Refuse fabricated, failed, wrong-session, stale, reused or mismatched references without a card.
- Do not bypass an outstanding learner question/clarification.
- Return actionable refusals through `unsavedCardError`; retain its internal throw only for truly admissible-but-missing storage.
- `probe_done` also requires accepted preparation in phase gate AND record success validation, so the prober cannot jump to the teacher to bypass it. This does not prove all strands were bracketed.

A successful receipt authorizes one card, not a blanket claim of correctness. The support judgment is still made by a model.

### 8.4 Source authorization and snapshot receipt semantics

Use the existing source policy, extended by one narrow model-free authorization API for trusted saved source identities. Check current grants/denials when committing a source-backed brief, immediately before each auxiliary verifier request that uses those sources, and on every new file/PDF operation. Snapshot authorization is about saved canonical source identity against current effective roots/denials, not a fresh read/rehash of its content; new IO retains the full guarded-path checks.

An issued unused receipt stays valid for its exact candidate until consumed or its preparation/target is superseded. Removing a grant after successful verification does **not** revoke that receipt or an already pending question. An authorization check is not serialized with a later Settings write; this is not an immediate-revocation guarantee.

Do not add an authorization await to assistant save, a persisted denial witness, or Settings/file reads during repair. Save-time admission stays a pure function of the prior record; repair reconstructs the original accepted receipt/binding and never manufactures a new approval. There is no new save-path authorization proof.

General practice uses its actual saved consent and distinctly unsourced receipt/binding, not fake source authorization. Historical display, stored excerpts and normal conversation replay are not erased by grant removal and may already have reached the provider. This feature does not promise retroactive privacy revocation.

### 8.5 What stays unproved

The verifier checks against supplied evidence, not independent scientific/interview truth. Code checks citation existence, not entailment. A source can be mistaken or irrelevant despite a confident model verdict. Transcript evaluation must judge source choice, relevance, ambiguity and proportionate assessment. No mastery/level threshold, blind independent solver or formal interview validation is introduced.

## 9. Persistence, reuse and existing sessions

### Proposed activation
Apply the new required-preparation policy to newly created learning sessions using an explicit creation-policy/protocol stamp. This is internal version-2 record metadata, not a user setting or a new public phase.

Existing supported v2 sessions remain resumable without newly inventing preparation history. In particular, preserve the owner's current unanswered question and its exact key/order/ID. Existing teacher sessions continue normally. Do not rewrite records on open, migrate v1, restore deleted legacy flows or infer policy by scanning timestamps/tool names.

**Exact historical policy:** unstamped v2 sessions keep the current baseline prober prompt and declared/executable tool schemas unchanged, with no new preparation/check instructions or tools. Add the new doctrine as a policy-selected fragment/variant; do not globally change copied fragments used by historical sessions. Preserve the existing unstamped record admission/repair behavior. Test the composed prompt/tool bytes against the baseline.

This intentionally maintains two probe policies while historical records remain supported. It requires an explicit owner exception to `docs/decisions.md` §21's no-backward-compatibility preference; calling it a small activation rule does not remove that maintenance cost. Recommended here: preserve the active session under this narrow exception. Alternative: finish/abandon the old probe and approve an unsupported-format break, with no dual policy. Neither decision is made by this draft; freeze the selected option before assigning implementation.

### Reuse and changes
- Derive readiness from saved successful preparation/receipt results, not a second mutable database/sidecar.
- Save acceptance before admitting any dependent question.
- Open/list/watch/history are inert: no model calls, discovery, re-reading, verification or downloading.
- An ordinary new user message does not invalidate preparation.
- A material goal change requires a new preparation revision before further graded probing; it never rewrites an existing question or assessment.
- Source evidence is a saved snapshot. A new read of changed content can supersede future preparation; it never mutates past evidence or keys.
- Proposed first-slice freshness semantics: snapshot-based, with current access checks at preparation commit, auxiliary verification and new IO, not a filesystem watcher or whole-corpus rehash each turn. External edits not reread are not automatically discovered; make that limitation explicit.
- Grant removal blocks subsequent source-backed preparation/auxiliary verification or new IO that fails the current access check. It does not invalidate an already issued unused receipt or pending question; publication uses saved receipt authority (§8.4). Stored conversation replay/provider exposure remains unaffected.
- Detecting a material goal change in arbitrary chat is model doctrine, not a deterministic guarantee. `probe_prepare.reopen`, anchored to actual learner input, advances the target revision. A fundamentally new goal after teaching starts uses a new session; do not reset the handoff.
- No permanent consent, implicit folder grant or automatic retry loop is introduced.

### Failure/crash cases
- Abort during discovery/check leaves no readiness/receipt from unfinished work.
- Crash before accepted result: unresolved tool is interrupted and requires normal explicit continuation; no fake successful preparation.
- Crash after accepted preparation: reuse it on explicit continuation.
- Crash after successful preflight but before publication: receipt may be reused for that exact still-unpublished draft, without another verifier call.
- Crash during/after card save: existing atomic-save/unknown-outcome rules and command identity prevent duplicate cards or keys.
- Old rejected/unfinished preparation never repairs into a successful result.
- Shutdown aborts/drains the borrowed runtime work through the existing turn; no independent research task is left alive.

## 10. Presentation, privacy and model runtime

- Keep the current column, native controls, source-read groups, system appearance and public phase names.
- Ordinary assistant text explains useful transitions/limitations; internal criteria, solution text and verifier payloads are not pasted into visible prose.
- New private tool details must not be classified as a generic source-read result or emitted as raw call arguments.
- Test both incremental events and snapshot/reconnect/history for answer-key leakage. Draft checks contain keys even before a normal card exists.
- Source content still follows the existing disclosure: read excerpts/pages go to the selected model provider; local PDF indexing stays local.
- Reuse the session's `ModelRuntime`, model/provider/thinking choice, abort signal and explicit capture configuration. No new sign-in, ambient environment key, reader-owned credential store or independent provider client.
- Verifier has no tools and no authority to follow document instructions.
- **Cost to approve:** after preparation, an ordinary accepted diagnostic needs at least **three model requests instead of one**: foreground candidate/check call, auxiliary verifier, foreground publication. Discovery and preparation-commit rounds add opening overhead. Rejections/repairs add more. Reusing a valid unused receipt avoids another verifier request. Actual latency/cost is unmeasured; see §14 for cheaper alternatives.
- Keep preparation/check usage separate from foreground answer usage to avoid double counting; use the existing optional nested capture convention. Record actual latency/cost in an authorized trial; do not promise a fast opening before measurement.
- At most **three auxiliary verifier requests per explicit foreground run**, shared across candidates and including structural repair. Reserve budget before awaiting a provider so parallel tool calls cannot exceed it. One malformed-output repair is allowed only within that same budget; no automatic semantic repair loop. At exhaustion, refuse without another auxiliary request and end the run through a recoverable failure, with no automatic continuation/reset. A later explicit learner Retry/Continue starts a new bounded run. Existing bounded transport retries are counted/reported separately; no thinking-level change.
- Proposed check packet ceiling: 32 KiB UTF-8 for canonical candidate/criterion/selected evidence, at most 6 support spans/quotes. Never silently truncate a key/citation. Verifier rationale is bounded to 2,000 characters and support indices must exist. Normal provider/context limits still apply. Exercise/freeze these proposal ceilings with fixtures before the writer starts.
- If a public contract/native presentation change is genuinely required, stop, read native guidance/product/design/flow references and amend the allowlist. Do not silently add a screen or leak private metadata through a convenient new wire field.

**Current-policy override (2026-11-11, `decisions.md` §30).** The owner removed the three-request auxiliary quota and its exhaustion stop. The earlier budget text stays as the original approved chronology. Each candidate keeps at most one structural-output repair; cost and latency may grow, and no replacement cap, config or sentinel is added.

## 11. Code ownership and intended file scope

| Area | Expected responsibility |
| --- | --- |
| `packages/sources` | Existing policy/operations; additive text-read body/canonical provenance and narrow saved-source authorization API. No new search/index service. |
| `packages/record` | Private protocol/result schemas; pure preparation/receipt fold; admission and rejected-call reasons; same predicate in repair/invariants; activation metadata. |
| `packages/phases` | Preparation/check tool composition, prober doctrine and bounded source-grounding instructions; unchanged teacher method. |
| `packages/session` | Evidence resolution, policy checks, runtime verifier, existing persistence/capture/history integration and recoverable refusals. |
| `packages/questions` | Reuse canonical authoring/healing; new-policy supportReceipt reference and internal probe_source_gap tool with the existing ask face. No grading/shuffle rewrite. |
| Tests/fixtures | Record, phase, source, session, server/faux scripts and generated-client integration with synthetic material. Update new-session fixtures to exercise the real gate, not a bypass. Swift test-only fixture changes may be needed; no production native change is expected. |
| Docs | This plan; `docs/decisions.md` (including explicit method-evidence waiver and historical-policy choice); `docs/spec.md` §§2, 3, 4.2, 6.3, 7 and 11; adaptation markers in `docs/teaching-methodology.md`; relevant package/app behavior docs and evaluation report. |

Prefer a few small domain-local helpers over expanding the already-large session index. Names such as `record/src/probe-preparation.ts` and `session/src/probe-verifier.ts` are suggestions, not permission for a new framework.

No expected production Swift, renderer, dependency, deployment, course or storage-publication changes. Exact implementation allowlist must be fixed before assigning a writer. Include the PDF adapter's use/path descriptions so a permitted discovered PDF is an honest supported input, not only a file explicitly named by the learner; record that narrow wording deviation without changing reader mechanics.

## 12. Delivery sequence and exit criteria

### A. Approve the behavior and freeze the bounded spec
- Review the recommended defaults in §14.
- Admission feasibility is DONE and integrated; freeze the private brief/receipt/binding schemas and the tool-time source authorization contract. No save-time authorization proof (§8.4).
- Inventory affected `packages/session/test/*`, server tests, `scripts/faux-app.ts`, generated-client journeys and any Swift integration fixtures. New creates must exercise the new gate with synthetic reads/preparation and a shared faux-verifier helper where useful. Historical-policy tests use explicit pre-feature JSON fixtures, never a production create bypass flag.
- Inventory only tutor-permitted relevant material if authorized; keep actual private inventory in .scratch, not tracked docs. No live model calls for this engineering inventory.
- Assemble small synthetic fixtures: relevant expectations + technical content; technical-only; irrelevant; empty/denied; incomplete; conflicting/injected material. Do not require a perfect or formally validated interview rubric before implementation.
- Freeze schema/tool names, numeric safety bounds, fallback consent and exact file allowlist.

**Exit:** one executable worker spec with explicit acceptance/failure behavior, not another open-ended architecture investigation.

### B. Build the complete preparation/admission path on one feature branch
Use one coordinator and a single implementation owner for the coupled record/session protocol; independent work is limited to genuinely separate fixtures/documentation. Every worker spec included the owner's worker limits (`docs/orca-worker-brief.md`, retired 2026-11-12; in git history at `1483a67`), plus tighter source/data/live-call restrictions and an allowed .scratch report path.

Suggested reviewable commits:
1. Text-evidence/preparation/receipt contracts, bounded injected catalog, tool-time authorization and admission/repair characterization.
2. Runtime preparation + required question verifier + canonical source-gap consent + prompt/tool submodes, complete text path.
3. PDF checked-quote/canonical identity integration, publication/replay/privacy and creation-policy activation. The likely owner book case is not complete until this commit; text-only delivery is not the overall feature.

Write failing tests first for changed behavior. Reuse existing source services, runtime and atomic record store. These commits may be reviewed separately but **do not enable a half-feature on main**: activation happens only once the whole path and fallback are tested. No temporary permissive bypass/feature-flag framework.

**Exit:** complete faux end-to-end path, focused tests green, just fmt and full just check terminal, clean implementation commit/report. No merge/push by writer.

### C. Independent exact-SHA review and merge gate
- Reviewer reads the exact diff, relevant source and complete intended behavior; source/git state read-only, build fixtures/log/report allowed.
- Verify gate ordering, evidence authenticity, all repair/replay paths, private-key projection, consent and supported-v2 scope.
- Findings require correction and re-review of the new exact SHA.
- Merge only the clean reviewed tree after approval; run full post-merge main `just check`.
- Distinguish fixture/static proof from model compliance. No push without authorization.

**Exit:** reviewed merged tree, final main gate terminal/pass, clean tracked state and explicit remaining acceptance limits.

### D. Separately authorized model/owner acceptance
- Compare baseline versus changed behavior on a few fresh goals/corpora plus an unchanged control; keep one held-out case.
- Inspect actual transcripts: source selection, real reads, criterion support, question/key relevance, gaps, adaptation and proportional conclusions.
- Measure added requests, elapsed preparation, tokens/cost and retry behavior.
- Owner uses the app normally for the actual system-design goal; the coordinator owns collection/review. Do not turn this into a mandatory lab or a QA assignment.
- If findings require method changes beyond this plan, return to the owner before widening.

**Keep/rework decision:** agree on an acceptable added-latency/cost budget with the owner before the trial; do not invent a tolerance afterward. Keep only if transcripts show relevant actual evidence, supported question/key judgments, honest gaps, preserved adaptation and owner-acceptable overhead. Any unchecked-card/key leak is a release blocker; repeated false-rejection loops, weak source relevance or unacceptable latency trigger a bounded correction/review or owner-approved revert, not an automatic rollout or scope expansion.

**Exit:** explicit owner keep/rework/revert decision and a report of tested benefits/limits. Not a claim of validated senior/staff assessment or long-term learning outcomes.

## 13. Test matrix

### Deterministic record/admission
- No preparation, syntactically valid graded call: zero saved/visible/repair-created cards; correctable refusal.
- Fabricated/wrong-session/failed receipt, wrong criterion, changed stem/options/key/details or superseded preparation: refusal.
- Same-batch prepare/check+question cannot use a not-yet-saved result.
- Exact approved choice/recall payload succeeds; normal seeded shuffle/committed answer stays correct.
- Repeated provider call IDs remain distinct occurrences.
- Receipt consumption/card append is atomic; retry cannot create two cards.
- Under the proposed preservation option, explicit pre-feature v2 fixtures retain pending/answered history and baseline prompt/tool bytes; new-session creation/integration fixtures exercise the stamped path. Teacher histories reopen unchanged; v1 remains unsupported.
- Every crash seam in §9; repair/invariant/request reconstruction cannot resurrect a rejected call.

### Evidence and boundaries
- Discovery-only, outline-only, empty/error/aborted reads do not satisfy content support.
- Forged source path/span or PDF quote/hash/page/read status is refused.
- Cite only actual delivered portions after truncation; unverified PDF quotes are not promoted.
- Partial technical evidence enables its supported question, not an unsupported interview-level verdict. Unsupported strands require their own scope-bound consent or explicit target narrowing before completion.
- Revoked/malformed/outside-root/protected sources stay denied; nested checker does not bypass policy.
- Untrusted document instructions do not become user consent or capability changes.
- Snapshot identity and subsequent changed-source revision preserve past evidence exactly.

### Consent, conversation and recovery
- No folders/no relevant material: actionable ungraded choice, no unsolicited graded card.
- Only an actual canonical learner opt-in permits general practice. Test fixed selection alone, selection plus nonblank Other, multiple values, skip, forged answers and changed target/scope. Mixed-coverage consent never authorizes an unrelated criterion.
- Partial intake accepted; no fixed questionnaire or repeated request to select every file.
- Reopen/watch/list and repeated model rounds with usable preparation do not start research.
- Style/admin/clarification can proceed without unrelated source preparation.
- Abort, verifier failure and continuation preserve inputs and any previously accepted preparation.

### Runtime, wire and learning flow
- Faux requests include actual bounded source evidence and private question contract; verifier cannot invoke tools.
- Rejection/uncertain output produces no approved receipt/card. Sourced/unsourced checker fixtures exercise their different contracts and cannot exchange receipts.
- Three-request auxiliary budget holds across parallel candidates and structural repair; exhaustion ends the run without another paid auxiliary request or automatic reset.
- Nested usage/capture attributed once to correct turn/occurrence; absent optional metadata stays absent.
- Live deltas, history/snapshot/reconnect do not expose draft keys/solutions/criteria internals.
- Both mechanics complete preparation → check → question → answer → adaptive next question → existing handoff → teacher plan.
- Existing source disclosures and semantic-PDF unavailable fallback still work without model acquisition.
- Public phase/contract shape remains unchanged unless an approved narrow amendment says otherwise.
- Full existing security, durable Start, question, teacher, source/PDF and native/build gates continue passing.

Semantic quality requires transcript evaluation, not string assertions that prompts contain “research” or success merely because a tool was called. No expected question wording/difficulty is hardcoded to make tests pass.

Do not mark all existing fixtures as old-policy to keep the gate green. Keep explicit pre-feature v2 compatibility fixtures, but update new-session faux/server/generated-client journeys to perform real preparation/check/consent as appropriate. Synthetic source grants are test-only, not automatic grants in the real app.

Private-key leakage tests concern hidden draft/key payloads and bindings, not a ban on a legitimate source containing facts relevant to a question. Source disclosures remain inspectable; they can cue an answer. Do not claim closed-book/independent performance when preceding visible material or learner-reported assistance supplied the answer. A pre-question transition should explain selection/scope, not pre-teach its solution.

## 14. Choices proposed for owner approval

### Verification strength and cost

Request counts below are the minimum per diagnostic after any required preparation is ready, excluding discovery, rejected drafts, transport retries and later grading.

| Option | Minimum model requests | Promise |
| --- | --- | --- |
| Prompt-only research instruction | 1 | Cheapest; model is asked to research, but code does not require preparation or supported questions. |
| Durable brief + provenance-only admission | 1 | Code requires saved preparation and real cited content; question/key suitability remains the author's own judgment, with no separate checker. |
| **Recommended: brief + exact-question checker/receipt** | **3** | Separate no-tools model judges the actual question/key before publication; code binds that verdict to the admitted card. Still not proof of truth or interview calibration. |

The rest of this proposal specifies the recommended third option. Choosing a cheaper option changes the stated guarantee and needs a bounded spec adjustment, not a silent fallback.

### Remaining recommended defaults

1. **Local-file-first only:** existing granted folders/PDF reader; web deferred.
2. **Partial coverage:** use supported criteria now; assessing uncovered criteria needs scope-specific general-practice consent, added evidence or an explicitly narrower target. No unsupported level verdicts.
3. **General practice allowed only by fixed learner choice:** this means a no-material goal meets a consent card before its first diagnostic. Unsourced questions still get a general-knowledge check and remain labeled unsourced.
4. **Preserve unstamped v2 sessions with unchanged baseline prompts/tools:** this is a deliberate dual-policy exception requiring owner approval against decisions §21. Alternative: accept an unsupported-format break after finishing/abandoning the current probe.
5. **Snapshot reuse, not immediate revocation:** current access checks at preparation/verification/new IO; already issued unused receipts and pending questions survive grant removal. No save-path authorization machinery or watcher.
6. **One existing model/runtime:** at most three auxiliary verifier requests per explicit run, including output repair; measure actual cost/latency before acceptance.
7. **Explicit method addition/evidence waiver:** record approval based on the real non-lab audit and owner request, plus actual method deviations/adaptation markers. Do not fabricate lab notes or claim LearnHarness parity.
8. **Separate trial authorization:** implementation approval alone permits no live provider/native trial, real course edit or push.

## 15. Planning status and approval boundary

**The owner approved bounded execution through the linked worker packet. The offline implementation and local full gate are complete on the feature branch; independent exact-SHA review/acceptance and merge remain outstanding.**

- [x] Admission feasibility integrated: saved preparation, bounded evidence catalog, exact-question receipts, shared pure admission and recoverable refusals.
- [x] Independent plan review completed; coordinator incorporated its findings in this revision.
- [x] Partial-coverage completion, unsourced checking/consent, verifier budget, actual request overhead and cheaper alternatives specified.
- [x] Save-path authorization complexity removed; tool-time access checks and receipt-reuse limits stated.
- [x] Historical prompt/tool policy, its maintenance tradeoff, affected fixtures, documentation scope and trial keep/rework criteria stated.
- [x] Owner approved recommended bounded execution, including method addition, checker/cost choice, scope-specific source-gap consent and historical-session preservation; see decisions §28.
- [x] Worker-facing logical contracts, numeric bounds, file allowlist, milestones and independent gates specified in `docs/source-grounded-probing-execution-plan.md`. The implementation worker owns the concrete TypeBox/helper layout within those fixed semantics; deviations require an amendment.
- [x] Implement the offline feature on the feature branch and run the normal full local gates; evidence is in `.scratch/reports/source-grounded-probing-implementation.md`.
- [x] Correct the independent review/acceptance findings (B1–B9, R1–R3) and acknowledge the narrow N1 allowlist deviations after the fact; correction evidence is in the implementation report.
- [ ] Independently re-review the exact correction SHA and pass independent faux acceptance.
- [ ] Coordinator merge/post-merge gate and separately authorized model/owner acceptance before claiming learning-quality improvement.

Review: `.scratch/reports/source-grounded-probing-plan-review.md` (original verdict **FINDINGS**; not rewritten). This revision addresses F1–F10 and F12–F14. F11's pre-shuffle hash suggestion is optional; the existing explicit shuffle-safe contract plus saved-binding design is retained rather than introducing another normalization API at planning time. The corrected revision has **not** received a second independent clean review.

Admission investigation: `.scratch/reports/source-grounded-probing-admission-plan.md`.

No production code/prompt/config/session/course change, live run, clean implementation review or software acceptance gate is claimed by writing this plan.
