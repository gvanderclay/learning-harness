# Learning review, streaming and reference access

Status: owner-approved follow-up, 2026-11-06. The owner accepted the proposed
UI/stability repair followed by bounded reference access (“Sure”), then asked
that the decisions be written down before implementation. This document records
scope and evidence, not completed fixes. See decisions §13.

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
does not become readable through local file access. Legacy v1 probe prompts and
assessment-only behavior remain unchanged. Adapt only new-learning capability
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
