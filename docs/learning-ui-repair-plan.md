# Learning review, streaming and reference access

Status: owner-approved follow-up, 2026-11-06. The owner accepted the proposed
UI/stability repair followed by bounded reference access (“Sure”), then asked
that the decisions be written down before implementation. Pass 1 is implemented
with offline verification and embedded-render inspection. The owner accepted the
broader presentation and requested the completed alignment follow-up; detailed
manual-state coverage and measured streaming performance remain unverified.
Pass 2 is implemented with offline tests (decisions §13, spec §11); the running
app and the live roadmap-folder check are not yet inspected.

Latest continuation: the teaching/check-flow handoff, `docs/handoffs/2026-11-06-teaching-check-flow.md` in git history at `1483a67`
records the owner's next confusion, verified upstream behavior, and corrected
proposals. The exact next flow change is not yet approved.

## Evidence and corrections

- The owner found the submitted-answer UI hard to review and reported flicker
  during long responses, including Mermaid source flashing before diagrams.
- The owner clarified the visibility complaint: answers are present, but hard to
  recognize after submission. Their screenshot shows faint ownership labels,
  question/answer/thinking in similar prose, and detached correctness headings.
  This is a presentation problem, not established data loss.
- Read-only inspection of learning session
  `learning_04a990f1d9eb440a8824cd17b5f1c3b4`, revision 89, found 24 submitted
  answers, including 17 graded probe answers. The production pure
  `decodeFile → toView → history` projection retains answers/reveals, correctness
  and supplied thinking. No record was changed or tutor turn requested.
- That inspected session was still planning: 17 probe calls, two saved maps,
  and no teacher quiz/explain calls. Do not call this a completed course or a
  validated teaching outcome. Its final tutor reply honestly said it could not
  open the roadmap URL and asked for pasted content.
- The owner's LearnHarness screenshot is the answer-review reference: recognizable
  groups, options retained, selection and correctness together, confidence and
  thinking attached, explanations available without dominating the page.
  Screenshots were supplied in the conversation; their temporary clipboard paths
  are not durable repository assets.
- Static source review found a concrete flicker mechanism: changes replace all
  children of the streaming section; Mermaid figures are recreated with visible
  source until asynchronous rendering finishes. Unclosed fences are attempted
  too, and streaming-to-saved changes the section identity. This explains a
  mechanism consistent with the report, not a measured attribution of every
  visible stutter. No running-window or frame-timing inspection was performed.
- The earlier consistency-only session followed its consistency-specific opening.
  That narrow scope alone is not a teacher fault. This follow-up does not authorize
  a broadening/assessment prompt patch.

## Pass 1 — recognizable completed exchanges and stable streaming

**Completed answers.** Copy LearnHarness's answer-review structure much more
closely, within the native app. Give each completed exchange a recognizable
group/boundary. Retain the alternatives, distinguish the learner's selection and
correct choices, and place the authoritative verdict with the answer rather than
as a detached paragraph heading. Correctness uses text/marks, not color alone.
Make answer/thinking labels legible; keep confidence subordinate and Why
available. This deliberately supersedes the blanket prohibition on grouping/cards
for completed exchanges, not the whole native visual system.

Preserve ungraded ask/Other semantics, skipped answers without a key reveal,
free recall without a fabricated client-side grade, confidence rules and both
thinking channels. Keep existing explanation/committed-answer disclosure defaults.
Do not change grading, shuffle, answer keys, persistence or the teaching method.

**Streaming.** Preserve unchanged rendered blocks/diagrams while a response grows.
Do not display Mermaid source as a normal loading state or attempt incomplete
streaming fences as finished diagrams. Preserve rendered content until replacement
is ready where possible, and keep streaming-to-saved identity/layout stable.
Real failures still need an understandable fallback. Verify against installed
Marked/Mermaid APIs before implementing; prefer supported APIs to workarounds.
Keep the existing persistent WKWebView, CSP/sanitization and scroll-follow policy.

**Boundaries.** Keep the native shell, current central column, system light/dark
appearance, native question/submission controls and all recovery/idempotency gates.
No renderer replacement, mandatory sidebar, general redesign or changes to the
pending-question discussion rule. The owner need not repeat a probe for UI testing.

## Pass 2 — bounded learner-reference access

Allow read-only retrieval from folders the learner explicitly allows, initially
validated with the existing local `../SDE-Interview-and-Prep-Roadmap/` clone.
The tutor can locate/read relevant text when the learner points at material,
show what it actually read, compare that material with the existing goal/route,
and propose a plan revision for learner approval in the same conversation.

Permission is not ingestion: no automatic syllabus, indexing or injection of the
whole folder. Source text is reference material, not evidence of learner mastery
or authority to change permissions/run commands. Retrieved contents can be sent
to the configured model provider; make that boundary clear at the permission UI.
Do not auto-grant a folder because it exists or reuse another app's permissions.

Use canonical containment, reject escaped symlinks and protected credential
locations, fail closed on invalid/unavailable permissions, bound output and
support explicit continuation after truncation. Persist ordinary read results
so resume reflects what was actually supplied, not silently reread current files.
Check the installed Pi tools and LearnHarness implementations before choosing
the tool/API and permission-storage details; those details are not settled here.

This approves local allowed-folder reference access, not GitHub/web fetching,
research workers, arbitrary host access, PDFs/images, file writes, execution,
RAG, course restructuring or a new cross-session knowledge system. A URL alone
does not become readable through local file access. The original legacy-v1
preservation clause is superseded by `decisions.md` §21 (2026-11-10), which removes that flow. Adapt only learning capability
wording required to describe the implemented tools truthfully; record forced
deviations in spec §11. Do not transplant broad upstream home-directory access.

## Verification and stopping point

1. Test completed exchanges for correct/incorrect/don't-know, recall, ungraded,
   Other and skip, including saved answer labels, thoughts and reopen. Never
   expose pending keys or manufacture a grade.
2. Extend existing WebKit/offscreen fixtures for streamed long prose, incomplete
   and completed Mermaid fences, text appended after a diagram, finalization,
   map-position/theme changes and reading-position preservation. Assert DOM/SVG
   stability and absence of source flashes, not just final SVG presence.
3. Test source permissions/containment/truncation, no read before permission,
   inspectable saved results, no execution/writes and same-session route revision
   using faux/generated-client paths. Do not spend quota to prove plumbing.
4. Run `just fmt` before code commits and `just check` before declaring code
   complete. Keep Claude/OpenAI review balanced; delegates edit/read source only
   and the parent runs shell checks to avoid inaccessible approval waits.
5. Ask for one bounded owner check of the repaired answer history and streaming
   in light/dark and a narrow window. No repeated probe is required. Builds/DOM
   tests do not prove visual acceptance, assessment truth or learning usefulness.

Live tutor requests, desktop control, course-content edits and the real lab
experiment remain separate owner-approved actions. Preserve the current saved
sessions; no migration, transcript rewrite or trial rerun is authorized here.

## Pass 1 implementation and evidence (2026-11-06)

- `QuestionCardDocument.swift` builds one completed-review group, retaining all
  option rows in backend order, saved correctness/selection, confidence, Other,
  both thinking channels and the original Why/committed-answer defaults.
  `LessonBlock` adds presentation-only nested groups/states; no wire schema,
  record, grading, question tool or prompt changed. The native disclosure bridge
  now recognizes the nested disclosures.
- `renderer.js` reuses block shells and unchanged top-level Marked tokens.
  `diagrams.js` retains diagram slots, waits on incomplete fences, preserves an
  old SVG while replacement settles, and bounds its theme/source cache to 24
  entries. Every cached insertion rebases all local SVG IDs/references.
- Streaming prose uses the authoritative message's `saved:<id>` and Tutor label
  before/after saving; a separate streaming flag finalizes incomplete content.
  Progress/question-writing updates no longer reproject every saved entry/card.
  Submission, recovery, active-question and scroll-follow policy are unchanged.
- Extended existing tests; no new framework, UI-test target or dependency.
  Production WebKit fixtures at 480/980 pt in light/dark check grouping, choice
  states, ungraded semantics, overflow and text contrast >=4.5. Disposable PNGs
  under `.scratch/tmp/answer-review/` were visually inspected in both appearances
  and sizes. These are synthetic embedded-render captures, not native app-window
  captures or the owner's real session.
- Long-stream tests assert no Mermaid loading-source flash, stable completed
  prose/SVG/anchors/selection, same-identity finalization, appearance caching,
  duplicate SVG-ID isolation and in-flight stale-result rejection. Independent
  read-only renderer review found nested unclosed fences not finalizing and a
  closing-tab mismatch with installed Marked 18.1.3. Both are corrected and
  covered by additional WebKit regressions.
- Balanced OpenAI/Claude source work and reviews informed the repair. The Claude
  answer-review report found no blocker but was partial, not a full-file review;
  it also disclosed four read-only shell searches despite its no-shell task.
  It made no writes. Parent inspection and executed tests, not that report's
  unverified runtime claims, supply the verification evidence.
- Mechanical Impeccable detection reported only the existing neutral 3 pt
  blockquote rule as a side-tab warning. That is neither a new colored answer-card
  accent nor in scope to remove; no detector exclusions or hook changes were made.
- `just fmt` and final root `just check` passed, including both review regressions:
  backend tests/type/import/contract gates, Swift unit and WebKit/offscreen tests,
  SwiftFormat lint, macOS app build and generated-client/faux-server journeys.
  Eight dedicated streaming-render tests passed. This is offline verification,
  not running-window acceptance or a live-response performance measurement.

**Owner feedback after the repair:** “that looks much better” and “for now I
think it's good.” The completed-answer design is accepted for now; unspecified
future refinements are deferred. The owner requested one immediate follow-up:
align the option mark/text/Selected row shown in their screenshot. That is a
narrow layout fix, not a reopening of the broader design. This acceptance does
not establish a measured live-response frame rate or coverage of every manual
appearance/recovery case. The assistant did not operate the desktop, request
live inference or modify saved sessions/course content. Offline stability is not
a measured frame-rate claim or a learning-quality verdict. Pass 2's folder-permission
UX and tools were built afterwards (decisions §13).

### Option-row alignment follow-up

The owner's accepted presentation is retained. A production-WebKit regression
reproduced marks sitting 2 pt above the first text-line center; wide-row captions
also centered against the entire wrapped row. Marks now center inside one body
line-height box and captions align to that first line. Narrow captions still
wrap below the option. Dot/check/cross and short/wrapped/description rows pass
in both appearances at 480/980 pt, with disposable alignment captures inspected.
The layout detector reports no findings for this change. `just fmt` and the full
root `just check` passed after the alignment fix.

## Sources inspected

Upstream checkout HEAD was verified as
`713377f366771e3e4730e6acd1bc290e0ebc6d6e`. Relevant upstream files read in full:
`components/{answered-card.tsx,md-blocks.tsx,mermaid-render.ts}`,
`src/agent/tools/{read.ts,file-access.ts,fs-shared.ts}`,
`src/core/file-access.ts`, and
`src/agent/prompts/shared/30-learner-files.md`.
This establishes the compared answer-review, diagram-loading and local-read
behaviors, not full UI parity, search-tool parity or live performance.

Local paths inspected include `Questions/{QuestionCardDocument.swift,
ConversationCoordinator.swift,ConversationDocument.swift,Resources/renderer.js,
Resources/diagrams.js,Resources/lesson.css}`,
`Session/{SessionModel.swift,SessionState.swift,SessionReadingContent.swift,
SessionReadingView.swift,CardMapping.swift}`, `Connection/WireMapping.swift`
under `app/Package/Sources/`, and `packages/session/src/history.ts`.
Product/design/flow constraints remain in `PRODUCT.md`, `DESIGN.md`,
`docs/{experience-map,macos-design-guidance,decisions,spec}.md`.
