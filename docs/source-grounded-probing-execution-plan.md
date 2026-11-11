# Source-grounded probing — delegated execution plan

Status: **implemented offline on the `source-grounded-probing` branch; independent OpenAI code review, independent faux acceptance and the coordinator merge/post-merge gate remain outstanding**.
Code baseline checked: `0d128e829531a50544a11e3235eb65df196a76e7`.
Behavior proposal: [source-grounded-probing-plan.md](source-grounded-probing-plan.md).

## 1. Goal and authority

Make the learning-harness tutor inspect permitted material, save diagnostic criteria/evidence, and check the exact proposed diagnostic question plus private answer before saving its card. Keep adaptive one-question-at-a-time probing and the existing teacher flow. Source provenance is deterministic; relevance, entailment and question quality remain model judgments. No validated interview-level rubric is claimed.

Owner approval (2026-11-10): “Ok use deepseek v4.1 workers on max for implementation and review with openai agents.” This authorizes the recommended bounded offline packet and its stated defaults; it does not authorize live app/provider/course work or pushing.

Approved defaults:
- the full checker (at least three model requests per accepted diagnostic after preparation, plus discovery/preparation overhead);
- scope-specific learner consent for explicitly unsourced practice;
- preserving unstamped v2 sessions with baseline prompts/tools: a narrow dual-policy exception to decisions §21;
- the non-lab evidence waiver required by spec §2, based on the actual session audit and owner request;
- snapshot receipts surviving later grant removal, with access checks at preparation, auxiliary verification and new IO.

Approval permits the bounded offline implementation/review/merge sequence below. It does not permit live providers, real course/session/settings/credential access, an owner-desktop trial, course edits or a push. If an approval changes one of these defaults, amend the affected contract and worker packet before dispatch.

## 2. Worker topology and dependency gates

| ID | Role | Starts after | Output |
| --- | --- | --- | --- |
| SGP-I | DeepSeek v4.1 Flash, max; one implementation owner for the coupled record/source/session feature | G0 | Complete feature branch, terminal checks, exact SHA and implementation report |
| SGP-R | OpenAI independent code/security/recovery reviewer; not SGP-I | Frozen SGP-I SHA | CLEAN or actionable FINDINGS against that exact SHA |
| SGP-A | OpenAI independent faux acceptance/regression auditor; not SGP-I | Same frozen SHA | PASS or actionable FINDINGS with independent behavioral evidence |
| Coordinator | Approval, dispatch, integration and final gate | Both independent verdicts clean/pass | Reviewed merge, terminal main check, handoff and honest acceptance limits |

SGP-R and SGP-A may run in parallel after implementation is frozen. They do not run overlapping Swift/Xcode/full checks in the same worktree; SGP-I owns the initial full gate, the coordinator owns the post-merge full gate. Do not parallelize source/record/questions/session implementation across writers: they share normalization, receipt and repair contracts.

Dispatchable packets:
- [implementation.md](workers/source-grounded-probing/implementation.md)
- [review.md](workers/source-grounded-probing/review.md)
- [acceptance.md](workers/source-grounded-probing/acceptance.md)

Each includes the complete owner worker brief with an explicit .scratch report-path override. The coordinator supplies actual absolute worktree paths and exact SHAs in the dispatch, so no worker needs chat history.

Use `opencode-go/deepseek-v4.1-flash` with explicit `thinking: max` for SGP-I; OpenAI agents review independently. The installed DeepSeek preset was opened and already specifies max with no public-data restriction; the delegate roster description is stale. Do not read real user study data regardless of model. Orca CLI/tools are unavailable in this session; use the available Pi delegation runner with the same one-coordinator/worktree/review gates. Return via normal delegate final messages rather than inventing Orca Task/Dispatch IDs.

## 3. G0 — coordinator launch checklist

1. Record the owner's execution approval and the selected defaults. Do not claim approval from the earlier “I like that” alone.
2. Ensure this plan, the behavior proposal, and all three worker packets are tracked in a documentation-only planning commit before creating the implementation worktree. Do not add the owner's pre-existing `.impeccable/` material or private .scratch reports.
3. Record `CODE_BASE_SHA` above and the new `BASE_SHA` of that planning commit. Create one clean implementation branch/worktree from BASE_SHA; dispatch SGP-I with that SHA and absolute path.
4. Include these paths and expected report path in dispatch. Pin the upstream reference checkouts from behavior-plan §4; do not launch another DeepTutor research task or inspect owner material.
5. If tools/dependencies are missing, use `just tools-preflight`, mise and the frozen lockfile. No dependency upgrades or manifest changes are expected.

A coordinator may fill paths/SHAs and select worker models without changing this design. New production files outside the allowlist, API/native changes or changed guarantees require an amendment.

## 4. Fixed logical protocol

These are private record/tool contracts, not additions to the public HTTP/QuestionFace protocol. SGP-I chooses TypeScript identifiers/helper layout, but not different semantics.

| Contract | Required content and behavior |
| --- | --- |
| Creation policy | New learning records get immutable `probePolicy: {kind: "source-grounded", version: 1}`. Missing policy means historical v2; never infer/migrate it on open. Idempotent create replay preserves an existing record and policy. V1 stays unsupported. |
| Evidence identity | Stable owning CallRef (assistant ID + ordinal), not raw provider call ID. A model handle resolves only to an earlier saved successful source result or actual learner-supplied material. Canonical source identity comes from the guarded adapter. |
| Text provenance | Decoded-text snapshot SHA-256, canonical identity, delivered source-body boundaries and truncation/line metadata. Span offsets are JS UTF-16 code-unit offsets in the saved delivery; content-size limits count Unicode code points. Generated notices/headings outside actual body cannot support a criterion. Preserve existing visible read output. Do not save hidden full-file contents. |
| PDF provenance | Successful matching saved envelope, canonical source identity, content hash, delivered page/read metadata, and an existing code-verified quote. Unverified/visual-only material is a gap, not certified support. Reader/search/cache/acquisition behavior stays unchanged. |
| Target revision | Initial revision is anchored to the learner's saved opening goal. `reopen` names the expected revision and an actual learner-origin material change; success advances revision and invalidates future use of old criteria/consent/receipts, not past questions. Semantic change detection remains doctrine. |
| `probe_prepare.commit` | Expected target revision and predecessor brief identity; goal anchors; criteria with stable local IDs, observable expectations, grounding mode and evidence references or exact consent scope; coverage/gaps. Server resolves references/derives spans and identities, authorizes sourced evidence, and saves canonical acceptance as an ordinary tool result. Invalid input/readiness is recoverable, never accepted. |
| `probe_prepare.report_gap` | Target, affected criteria/scope, learner anchors and actual prior search/read anchors or empty-root result. Code checks anchors/shape, not truth or exhaustiveness of the gap. It grants no readiness/consent. |
| `probe_prepare.reopen` | Learner-anchored target change, with expected current revision. No session reset, handoff rewind or historical key rewrite. |
| `probe_source_gap` | Input references the current target and earlier saved gap. Backend creates the fixed single-select ask face; no model-authored question/option wording or card creation inside execute. Choices: material added/look again, general practice for named scope, narrow/stop. An answer authorizes practice only if values exactly equal `["general-practice"]`, dontKnow is false, and Other is absent/trimmed blank. |
| Consent | Derived from the saved learner answer to that exact canonical gap question. Bound to target + uncovered criterion/scope fingerprint. Same scope can reuse it; expanded scope cannot. Source-backed and consented-unsourced criteria may coexist. Consent grants no file/network/download permissions. |
| `probe_question_check` | Current brief/target, criterion, selected evidence and complete existing probe/recall authoring payload including private answer. Normalize before model IO. Sourced mode judges support/relevance/key/ambiguity; unsourced mode judges correctness/relevance/ambiguity from general knowledge with empty support and exact saved consent. No tools or independent conversation. |
| Accepted check result | Server-issued single-use receipt from owning saved occurrence, protocol/model/usage, target/brief/criterion/mode/evidence/consent identities, canonical candidate fingerprint and bounded verdict. No unfinished/failed/malformed/rejected operation issues a receipt. |
| Fingerprints | Shuffle-independent semantic face/full-key contract, preserving all option value/label pairs, correct-value set, stem/details/explanation/multiSelect/recall key. Exclude future occurrence/time. Separately bind actual saved question ID and final seeded face/key. Use current questions normalization, not a second grading implementation. |
| Publication | A later ordinary probe/recall carries `supportReceipt`. One pure admission helper shares append, repair, invariant and refusal logic. Require earlier saved acceptance, exact matching contract and unused receipt; reserve usage within a batch and save binding/card atomically. A same-batch read/prepare/check cannot bootstrap permission. Any preparation mutation in that batch prevents grading. |
| Recoverable rejection | Missing/stale/forged/mismatched/used receipt creates no question entry or question event. Return the admission reason rather than the current valid-but-unsaved internal throw; keep the throw for actual storage inconsistency. No pending-question bypass. |
| Conclusion | New-policy `probe_done` requires accepted preparation in both runtime and durable success validation. Necessary strands must be bracketed using supported or consented practice; otherwise obtain evidence, explicit target narrowing, or stop. Never silently omit unsupported strands or claim senior/staff calibration. |
| Access/recovery | Authorize trusted saved source identities at sourced commit, each sourced auxiliary verifier request, and all new IO. Issued unused receipts remain valid after later grant removal until consumed/superseded. No save-path Settings await/denial witness. Open/list/watch/repair do not run discovery/model work or invent approval. |
| Historical path | Unstamped v2 uses baseline composed prompt and tool-schema bytes, old admission and exact pending ID/order/key. New doctrine is policy-selected; don't edit shared baseline fragments to sneak new instructions into historical sessions. Teacher cadence/schema/answers remain unchanged. |

Resource ceilings (one set of constants shared by validation/descriptions):
- Brief: 8 criteria, 24 distinct evidence references, 3 spans per criterion; each span 2,000 Unicode code points; goal/scope 2,000, each criterion 1,000, 8 gap notes of 500.
- Catalog: active brief references + at most 32 recent evidence handles per request. No pagination action; reread older unaddressable material normally.
- Check packet: 32 KiB UTF-8 total and at most 6 support spans/quotes; rationale 2,000 characters. Oversize fails before spending a verifier call; never truncate a key.
- Three auxiliary verifier requests per explicit foreground run, including at most one structural-output repair. Reserve budget before awaits so parallel candidates share it. Exhaustion refuses further auxiliary IO and ends recoverably without automatic continuation/reset. Count existing bounded transport retries separately.

**Current-policy override (2026-11-11, `decisions.md` §30).** The owner removed this per-run auxiliary quota and its exhaustion stop; the line above stays as the original approved chronology. The at-most-one structural-output repair per candidate remains, no replacement cap or sentinel is added, and cost/latency may grow.

## 5. Implementation scope

SGP-I may change only:
- Sources: `packages/sources/src/{index,access,tools,text}.ts`; new `provenance.ts` if needed; source tests/helpers. Read `paths.ts` fully, reuse denials, do not loosen them.
- Questions: `packages/questions/src/{index,authoring,descriptions}.ts`; new `probe-support.ts`/`probe-source-gap.ts`; question tests/fixtures. No grading/shuffle/healing policy rewrite.
- Record: `packages/record/src/{index,schema,reduce,transcript,repair,invariants,store}.ts`; new `probe-preparation.ts`/`probe-admission.ts`; record tests/fixtures. Store changes only for creation-policy plumbing, not file publication/lease/durability.
  - **Approved amendment (2026-11-10, coordinator):** `packages/record/src/file.ts` may carry only the
    optional `probePolicy` interface field (4 added lines). No decoder or storage-behavior change is
    authorized by this amendment.
- Phases: `packages/phases/src/index.ts`; new `probe-preparation.ts`; new policy-only `prompts/source-grounded-prober/*.md`; phase README/prompts README/tests/fixtures. Baseline prompt files and teacher core remain unchanged.
- Session: `packages/session/src/{index,request,history,pdf,decide}.ts`; new `probe-tools.ts`, `probe-evidence.ts`, `probe-verifier.ts`; session tests/fixtures/helpers. PDF changes limited to trusted provenance and honest discovered-path wording, not reader mechanics.
- Integration: `packages/server/test/**`; `scripts/faux-app.ts`, `scripts/faux-app.test.ts`, `scripts/faux-teaching.ts`, `scripts/faux-teaching.test.ts`, `scripts/faux-preview.ts`, `scripts/faux-preview.test.ts`, `scripts/faux-scroll.ts`, `scripts/faux-scroll.test.ts`; a shared test-only faux helper under `packages/session/test/helpers/`; and only `app/Package/Tests/ConnectionTests/{GoalLearningLiveBackendTests,LiveBackendTests,PdfLiveBackendTests,TeachingLiveBackendTests}.swift`, `app/Package/Tests/SessionTests/LabEntryLiveBackendTests.swift` if needed for scripted faux compatibility.
- Docs: domain package READMEs that already exist; `app/README.md`; this execution plan/worker packets only to record an approved amendment; `docs/spec.md` §§2/3/4.2/6.3/7/11, `docs/teaching-methodology.md` marked adaptation, `docs/decisions.md` a dated approved decision; behavior-plan status.
- Reports/logs under assigned `.scratch/` paths.

**Correction-round scope acknowledgements (2026-11-11, after the fact).** The
original implementation also adapted two existing script tests and two spec
sections that §5 does not name: `scripts/debug-session.test.ts` uses an explicit
historical v2 fixture so the diagnostics CLI keeps its baseline two-request
transcript, and `scripts/preview-append.test.ts` uses the shared grounded
journey and a synthetic source folder so the real-gate preview/HTTP retry path
still runs. `docs/spec.md` §8 records the creation stamp and §12 updates
delivery status. These were narrow fixture/documentation adaptations, but they
were **not pre-approved** in the original allowlist; the coordinator
acknowledges them only now, as exact deviations, not as retroactive permission
or as cover for another behavior change. Separately, the pre-approved
`packages/record/src/file.ts` optional `probePolicy` mirror remains as stated
above; the correction round's pre-approved narrow
`packages/session/src/debug-timeline.ts` foreground-correlation amendment is
recorded in the correction report. The optional
`scripts/faux-dispatch.ts` helper was used: it holds only the scroll-preview
grounded/ordinary responder choice shared by the launcher and its B5 regression,
with no router, framework, user setting or native/production behavior.

Everything else is read-only. In particular no production Swift/renderer/contract changes, models/auth/provider changes, dependency/lockfile changes, source settings redesign, new package/index/research service, real corpus fixtures or course edits. If the existing capture API's context type blocks checker attribution, report it before changing models/debug-capture types. Do not label checker requests as PDF-reader to bypass the boundary.

## 6. SGP-I milestones — one branch, no half-feature on main

1. **Contracts and negative tests.** Characterize historical v2 prompts/tools/cards first. Add new-policy contract/admission/evidence tests, show meaningful behavioral failures, then implement pure fold/shared admission and narrow source provenance/authorization. Record schema mapping against §4. A missing-export/compiler failure is not behavioral RED evidence.
2. **Complete text path.** Implement preparation, scope-specific gap consent, bounded no-tools checker, prior receipt publication, dynamic prompt/tool composition and recoverable refusals. Rebuild leading declarations and executable tools from the same saved-state plan in prepareRequest. Existing prepared-batch/history/placeholder behavior must survive.
3. **PDF, activation and integrations.** Add verified PDF evidence, new-record stamping, faux/new-create/client journeys, leakage/crash/budget cases and method documentation. All three commits remain on the feature branch until the complete path passes.

Each milestone is a reviewable commit after applicable tests and formatting; the final SHA gets full checks. If a milestone cannot preserve normal behavior at an intermediate commit, keep it uncommitted until that coherent boundary instead of committing a broken build.

## 7. Acceptance matrix and evidence

| ID | Test obligation |
| --- | --- |
| A1 | New session: raw graded call before preparation produces no pending card in file/snapshot/history/SSE or after two repairs; ungraded clarification still works; premature conclusion cannot hand off. |
| A2 | Same-batch read+commit, commit+grade, check+grade, reopen+grade, repeated provider IDs and receipt double-use cannot bootstrap a card. |
| A3 | Actual delivered text spans succeed; filenames/list/find/grep-only/errors/generated notices/truncated-away text, forged hash/path/span fail. |
| A4 | Valid synthetic PDF checked quote succeeds; failed delivery, inconsistent metadata, unverified/missing quotes and visual-only material fail without disabling PDF reading itself. |
| A5 | Exact accepted MC/recall candidate succeeds under seeded shuffle; changed stem/details/options/labels/key/explanation/multiSelect/mode/consent scope fails. |
| A6 | Mixed coverage admits sourced criteria; unsupported scope needs exact consent or learner narrowing. Other/nonblank Other+selection/skip/multiple values/forged answer cannot consent. |
| A7 | Verifier accept/reject/uncertain/malformed/failure/abort/oversize; no-tools context; three-request limit includes repairs and concurrent candidates; exhaustion stops without paid auxiliary retries. |
| A8 | Abort/crash before and after brief/check/card saves, unchanged/unknown file outcomes, duplicate commands and second-open idempotence preserve exact accepted authority and immutable keys; no auto-model work on open/list/watch. |
| A9 | Grant removal blocks new sourced preparation/checks/reads; already issued exact unused receipt and pending card remain usable. Changed reread snapshots never mutate earlier evidence. |
| A10 | Historical v2 MC/recall/teacher and create-ID replay remain exact; v1 unsupported; new-create fixtures genuinely exercise the new policy, not a historical bypass. |
| A11 | Stream deltas, source-read projection, snapshots/reconnect/history and errors do not expose draft keys/private criteria/checker packets. Legitimate visible source facts are not falsely classified as leaks. |
| A12 | Both mechanics: discover → prepare → check → publish → answer → adaptive next diagnostic → conclude → existing teacher plan. Semantic search unavailable still permits lexical PDF reading, no automatic download. |
| A13 | Non-interview goal, irrelevant/conflicting/injected source and explicit goal change exercise scope limits without a hardcoded interview syllabus or expected question wording. |

Commands verified in the current justfile:
- `just tools-preflight`; if needed `mise exec -- pnpm install --frozen-lockfile`.
- Focused tests: `mise exec -- node --test <explicit test paths>` (no new test runner).
- `just fmt` before committing; final `just check`; `git diff --check`.
- `just check` already includes Node, import/type/contract checks, Swift tests, format lint, app build and faux integrations. Do not substitute check-fast.
- No `just check-live`, login or app-live. No visible app launch is needed outside the existing controlled gate.

Reports map A1–A13 to exact tests/commands/logs and distinguish NOT CHECKED from passing. Existing source tests, save-failure hooks and faux runtime are the first seams; don't add timer frameworks, sleeps or production test bypasses.

## 8. Independent review, correction and merge

Freeze `IMPLEMENTATION_SHA` with a clean tracked tree and report. SGP-R verifies the exact SHA, diff allowlist, approval record, source/repair/security behavior and test evidence. SGP-A independently exercises observable faux boundaries, checks at least the unprepared-card regression against the code baseline where runnable, and audits key-free outputs/unchanged historical control.

A FINDINGS verdict is a successful review task, not permission to merge. Corrections return to SGP-I. Any new implementation SHA needs exact-SHA re-review; earlier verdicts do not certify it. Re-run affected acceptance cases and final full checks.

Only the coordinator merges, and only after CLEAN/PASS on the same final SHA. Verify the merged tree equals the reviewed implementation tree, then run terminal post-merge `just check`. Preserve the owner's unrelated files. Do not push. Update the handoff with approval, SHAs, report/log paths, gate exits and remaining trial boundary.

## 9. Separate product acceptance

After separate owner authorization, compare actual transcripts on a few corpora/goals including a held-out case and historical control. Agree acceptable cost/latency before running. Keep only if actual source choice/question support/adaptation improve with acceptable overhead. Leaks/unchecked cards block release; repeated false rejects or poor relevance/latency require a bounded correction or owner-approved revert. Offline passes establish mechanics, not interview calibration or learning outcomes.

## 9a. Delivery status (2026-11-11)

The SGP-I feature branch implements the fixed contracts in §4 within §5's
allowlist: the creation stamp and historical dual policy; saved brief/receipt/
consent/target records; shared pure admission in append, repair and invariants;
canonical text/PDF provenance; bounded escaped request catalog; no-tools checker
and single-use receipts; dynamic prober tool composition; source-gap consent;
normal private teacher transcript; and full text/PDF faux integration (server/SSE/reconnect,
scripted app/client, generated-client Swift). The shared synthetic faux fixture
performs real discovery, preparation, check, publication, two diagnostics,
conclusion and the existing teacher plan in choice and recall.

Independent review of the first frozen SHA found the B1–B9/R1–R3
defects and N1 scope nit; the bounded correction round is implemented on the
same branch and is described in `docs/spec.md` §11 and `docs/decisions.md`
§28. It preserves the original public privacy boundary, historical prompt/tool/
card bytes, grant/snapshot semantics, deterministic recoverable budget stop,
actual auxiliary usage/capture and complete verdict checks. The B5 launcher
correction is exercised through the shared headless mode-dispatch seam rather
than a direct journey injection. Verification and the exact correction SHA are
in `.scratch/reports/source-grounded-probing-implementation.md`; it
distinguishes genuine behavioral RED from inherited/fixture defects and lists
NOT CHECKED acceptance. Independent exact-SHA re-review and acceptance are
pending and are not self-approved by this branch. Offline tests do not establish
semantic relevance, interview calibration, live cost/latency, real
vision-render PDF behavior or native visual acceptance. The owner-approved
live/trial boundary in §1 and §9 is unchanged.

## 10. Evidence and checked limits

Planning sources opened: the behavior plan and admission investigation; spec/methodology/decision §21/owner brief; current justfile/package manifest; source exports and relevant source-tool symbols; current question registry; ModelRuntime; complete session PDF adapter and request reconstruction. File inventory includes server/faux/Swift client fixtures. No real user corpus/settings/session/credentials, live providers or native app were inspected.

The admission investigation records fuller baseline source reads; its stronger save-time revocation option is superseded by §4's simpler tool-time policy. Optional pre-shuffle-hash simplification is not a reason to reopen the fixed semantic contract. The precise internal helper layout, all server/native consumers, installed SDK details at execution time, and actual cost/quality remain implementation/review/trial checks, not newly verified claims here.
