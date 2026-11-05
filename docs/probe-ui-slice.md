# Probe UI: first implementation slice

## Status and entry point

Renderer decision (2026-11-05, owner): production moves to **one web view for the whole reading surface, with Mermaid, and native question controls below it**. Evidence and spike outcome: [single-webview-plan.md](single-webview-plan.md); comparison history: [renderer-spike-plan.md](renderer-spike-plan.md). The renderer pause is lifted. The owner approved the bounded integration plan below, including a **980-point maximum reading-column width**. It authorizes implementation within that scope and supplies the explicit exception to the original slice's renderer/dependency exclusions. The spikes remain barebones evidence, not production implementations.

Implementation resumed with explicit owner approval on 2026-11-04. The code pass and single read-only review are complete. The bounded correction restored explicit option accessibility labels; no behavioral changes were requested by review. Focused package tests, app builds and the full `just check` gate passed, including a fresh full-gate run after the final label correction. Hands-on visual acceptance is outstanding. The earlier documentation pause is over. This remains a faux presentation slice, not the real-provider milestone.

Read `../PRODUCT.md` for product boundaries, `experience-map.md` for the approved interaction flow, and [the visual references](design/probe/README.md) for the three approved states. Read `spec.md` before changing code. This plan concerns the current `app/`, not `spike/app`.

## Developer preview exception — approved

The owner approved a bounded exception to the fixture-launch-mode exclusion:
`just app-preview question` may prepare the existing faux choice question through
normal session APIs and auto-open its saved session in the Debug app. It exists
to bypass the development popover for background visual checks. No alternate
renderer, shipping UI, backend semantics, new framework or AeroSpace configuration
is authorized by this exception. The owner subsequently approved a long `scroll` variant with numbered passages, controlled reply appends through the ordinary composer, and a large saved Why disclosure for height-change checks. This does not establish visual acceptance.

## Renderer integration — approved

This section resumes the UI work interrupted by the renderer spike. The owner approved this implementation plan after reviewing the draft, with a **980-point maximum width**. Step 1 is implemented; the read-only review, bounded correction and post-correction full check gate passed. Hands-on acceptance remains outstanding. Bottom-following/anchoring and Mermaid remain later checkpoints; the minimum bounded-update and revision safeguards are included with the persistent page. Earlier exclusions and appearance guidance describe the original slice; the explicit scope below supersedes them for this integration.

### Approved presentation decisions

- One long-lived WKWebView holds conversation history, completed answers and the read-only “Your starting point” assessment.
- The open question's prompt/details appear immediately above its native answer controls, below the conversation page, in the same native scrolling column. No pinned question panel, HTML form controls or native overlays on the page.
- Reading surface, open-question block and aligned composer use a **980-point maximum width**, shrinking to available space in narrow windows. Retain existing horizontal padding and compact controls; the confidence slider does not stretch to 980 points. No separate prose/wide-block width scheme.
- Keep preparation status in the composer, once, as today. Do not move “Writing a question…” into HTML.
- Follow new content while the reader is already at the bottom. Scrolling up suspends following; returning to the bottom resumes it. Do not pull the reader away from earlier content.
- Keep current toolbar, development controls, errors, recovery actions and system appearance. No width picker, scroll shadows, dedicated accessibility work or unrelated redesign.

### Implementation scope and boundaries

| Area | Proposed files and responsibility |
|---|---|
| Session presentation | `app/Package/Sources/Session/SessionView.swift`, `AssessmentView.swift`, and small presentation helpers: map existing entries/progress into document sections, extract the pending question, own the reading scroll behavior and 980-point layout |
| Questions and saved results | `app/Package/Sources/Questions/QuestionCardView.swift`, `CardResultView.swift`, and small presentation helpers: preserve native inputs and produce complete read-only result content |
| Renderer | `LessonContent.swift`, `LessonWebView.swift`, `LessonCoordinator.swift`, their resources and small helpers under Questions: persistent document lifecycle, stable section updates, measurements, disclosures, Mermaid and scroll forwarding |
| Bundled assets | `scripts/app-resources.ts`, root package manifest/lockfile if needed: reproducibly pin and copy Mermaid 12.3.0 plus its licence using the existing asset pipeline; retain Marked 18.1.3 and KaTeX 0.19.1 |
| Verification/documentation | Existing QuestionsTests/SessionTests, `app/README.md`, this section; narrowly extend existing check paths if new authored renderer assets need coverage |

Keep package dependencies in their existing direction: Session may map its data into renderer presentation values, but Questions must not import Session or Connection. Do not change the backend, contract, teaching method, card state semantics, SessionModel command handling, persistence or reconciliation. If a required presentation value is unavailable without crossing those boundaries, report it before broadening scope.

### Step 1: one persistent history document

- Project existing SessionModel entries into ordered, stable-ID sections, using entry IDs rather than the spike's positional indices. Use a distinct identity for transient progress. Preserve authorship and interrupted-reply/tool markers.
- Render submitted question prompts/details and every result field currently shown by CardResultView: selected answers, confidence, thinking, correctness, correct answers/explanation, recall answer/committed answer, ungraded text/Other, and skipped state. Do not fabricate grades or expose unrevealed answers.
- Use HTML disclosures for “Why” and “Tutor's committed answer”. Preserve expansion through ordinary updates/reconnect for the same card, consistent with existing card state; any bridge is presentation-only, not a submission channel.
- Render the assessment's existing strand names, assessment text and optional summary; do not change its schema or invent missing findings.
- Keep the conversation page mounted across ordinary updates, answer completion and same-session reconnect. Clear obsolete content on session switch and reject old-session completions. Removing the entire reading surface on close may destroy its page.
- Keep the open QuestionCard instance and its drafts. Move it into saved HTML only when the authoritative result arrives, not on Submit or HTTP acceptance.
- The backend can save multiple sibling questions in one turn. Owner-approved clarification: show only the first unanswered question in saved order; after its authoritative answer/skip, show the next without a new tutor turn. Keep queued card identities/drafts and restored results; do not discard siblings. The existing backend decides when to resume, including its current Skip behavior. LearnHarness uses the same one-visible-question sequence (`src/core/native-messages.ts`, `src/server/chat-handler.ts`, `tests/chat-flow.test.ts` at `713377f`); its silent-dismissal policy is not adopted here.
- Proposed rich-label implementation: retain small, non-lazy WebViews only for the current question's prompt/details and rich option labels/descriptions, using the existing Marked/KaTeX path without loading Mermaid. Combine adjacent fragments where straightforward. “One WebView” refers to conversation history, not a prohibition on these bounded current-question renderers. Verify native label clicks and sizing rather than assuming the spike proves them.

Checkpoint: existing faux probe and restored history display all saved content, with one persistent history page and working native question controls. No per-row height cache or page pool.

### Step 2: bounded updates and scroll continuity

- Keep only the latest pending document snapshot while an update is in flight. Do not copy the spike's unbounded queue of full snapshots.
- Tag render requests, completion and height messages with document/session generation and revision. Ignore stale results; cancelling a Swift Task alone does not cancel JavaScript already submitted.
- Update changed sections in place, insert/remove by stable identity, and leave unchanged DOM intact. This preserves selection and disclosures where content did not change; do not promise selection preservation inside replaced text.
- Keep the empty-shell guard, finite height validation, animation-frame-coalesced observer reports and duplicate-height suppression. Re-measure after asynchronous fonts and diagrams settle.
- Track bottom-following intent from the native scroll position before content growth. While following, keep the end of the entire reading column visible, including native controls. Otherwise preserve the reading position, including when asynchronous content above it changes height. Choose the smallest supported native/DOM anchoring mechanism during implementation; no arbitrary restoration delay or custom scrolling framework.
- Retain gesture-latched vertical scroll forwarding to the outer native scroll view. Horizontal scrolling belongs only to wide blocks, not to the root page.
- Show render/load failures with readable content or an explicit error/retry path rather than a blank successful-looking surface. Retrying rendering must not submit a session command.

Checkpoint: streaming/progress-to-saved transitions, rapid updates, reconnect, answer completion and session switching cannot display stale content or force a reader back to the bottom. Restoring long history does not create a page per entry.

### Step 3: Mermaid and verified spike fixes

- Bundle Mermaid locally with its licence; use `securityLevel: "strict"` and `startOnLoad: false`. “Strict” is a configuration choice, not a claim that it is Mermaid's strictest mode.
- Render diagrams after text, with source-code fallback on failure. Protect asynchronous diagram completion against removed/replaced sections and session changes. Do not accumulate obsolete diagram renders during streaming.
- Match system appearance, including same-window changes. Load Mermaid only for the conversation document, not every rich option label.
- Preserve exact-document navigation, argument-based JavaScript calls, escaped raw HTML, inert links/images, KaTeX limits and local-only CSP. No CSP relaxation to make a diagram type work.
- Carry over the spike's whole-word table cells, sideways-scrolling wide blocks, inline-dollar currency guard, blockquote marker and root horizontal-bounce suppression. Test the actual math tokenizer, not merely its regex; malformed math must remain readable.

Checkpoint: diagrams and ordinary Markdown/math render under unchanged security boundaries in both appearances. A failing diagram remains readable.

### Integration verification and completion

Add focused regression coverage in existing suites for document projection/result completeness, stable identities and disclosure state, rapid/stale updates, generation-tagged sizing, pending-card preservation, and renderer security. Retain the exact-URL navigation regression. Add Mermaid success/fallback and currency/math cases to the real WebKit renderer tests where practical. No new UI-test target or capture framework.

Run focused package tests/builds while implementing and `just check` before declaring code complete. Then use `just app` for owner-driven acceptance:

- All existing question types, Other, I don't know, thinking, skip, submitted results and assessment; saved history after reopen.
- 980-point layout and narrower windows; native radio/checkbox glyph and label clicks, selection/copy across history and tables.
- New content follows only at the bottom; reading earlier content remains stable during streaming, question arrival and diagram/font resizing.
- Light/dark and an appearance change while open; wide tables/code/math/diagrams scroll sideways without moving the whole page.
- Reconnect, Continue, Abort and uncertain-command recovery remain available under their existing gates.

Use one read-only review and one bounded correction pass for the integration. Further scope changes return to the owner. No automated GUI exercise or profiling unless separately authorized.

The spike's 11.6-second trace covered only the app process and predates Mermaid; memory, WebKit frame timing and several individual interactions were unmeasured. Do not claim these as production guarantees or claim the production flash cured before hands-on verification.

Done means the renderer is integrated, all saved content/command behavior is preserved, `just check` passes, and the owner accepts the real app in both appearances. The selected-lab/real-ChatGPT probe milestone, new start/context flows and later teaching remain separate.

### Step 2 implementation evidence — code gate passed

- Added a native reading-scroll presentation helper using public ScrollPosition,
  scroll geometry and phase callbacks. Following applies to the whole reading column;
  content growth alone does not revoke intent. Active gestures suppress corrections.
- The existing page reports finite block/section anchor rectangles with stable DOM-node
  identities and monotonically ordered measurements. The coordinator rejects stale
  generation/revision/measurement reports and malformed geometry before publishing height.
- Earlier reading uses an unchanged block anchor, falling back to a surviving section
  for replaced content. It does not promise word-level anchoring inside rewritten text.
  Native controls below the page are compensated for document-height changes.
- Session switching recreates the reading state; same-session reconnect does not.
  No change to backend/answer semantics, native gesture forwarding, appearance or width.
- Policy and real-WebKit geometry regressions added. First package run hung on an
  animation-frame wait in an offscreen test page; replaced that test wait with forced
  layout measurement after a microtask. The corrected package run passed.
- Full `just check` passed (exit 0, 67 seconds), including the app build and faux integration journeys. Log: `.scratch/tmp/step2-check.log`. Real scrolling acceptance remains outstanding. No foreground desktop exercise, AeroSpace manipulation or profiling performed.

### Step 2 follow-policy correction and offscreen evidence

- Owner approved real-app source research and an offscreen test in the existing
  SessionTests target after the background semantic-scroll trial jumped to the end.
  Textual IRC (not the Markdown library) supplied the behavioral reference:
  movement versus layout, retained pre-growth intent, cancellation of stale requests.
  Source pins and limits are in `.scratch/research/scroll-apps/findings.md`.
- Added a never-shown NSWindow hosting the production SessionView and real WebView,
  with an in-memory session feed. No desktop input, activation or AeroSpace changes.
  An unattached host rendered but did not execute scrolling; window attachment is required.
- Regression tests first reproduced three policy failures and the actual native
  scroll-away/append jump. The correction no longer requires gesture flags for
  navigation and tracks its own requested destinations separately.
- Bottom geometry uses content height and visibleRect in the same coordinates.
  Explicit offset requests convert to SwiftUI's inset-relative y. The titled hidden
  host reproduced a 52-point inset mismatch; the earlier live window's mismatch was 40.
- Concrete offset requests replace the persistent bottom edge. The policy owns follow
  intent and releases completed/cancelled SwiftUI positions. Short inset content does
  not generate unnecessary bottom requests.
- Focused tests pass: bottom follow, detachment across working-indicator viewport
  changes and append, return-to-bottom resumption, growth above an unchanged passage,
  own acknowledgments, and navigation cancelling pending destinations.
- Full `just check` passed (exit 0, 62 seconds), including the corrected tests,
  app build and faux integration journeys. Log: `.scratch/tmp/scroll-fix-full-check.log`.
  The owner subsequently accepted the final hands-on scrolling check (LGTM).
  Exact compact-toolbar coordinate parity and all asynchronous reflow scenarios
  remain outside the automated evidence.
  No new UI-test framework or renderer architecture was introduced.

### Step 3 implementation — code gate and owner visual check passed

- Added pinned Mermaid 12.3.0 and its licence to the existing local asset pipeline.
  The library loads only for Mermaid fences in the conversation, not rich question fragments.
- Text applies immediately; one diagram renders at a time. Each completion checks
  node attachment and appearance epoch. Pending work is found in the current DOM,
  not retained as an unbounded queue of old snapshots.
- Invalid diagrams keep their source. System appearance changes redraw diagrams
  without rebuilding surrounding prose. Strict mode, inert links/images, local CSP,
  exact-document navigation and argument-based JavaScript calls remain in place.
- Ported the spike's currency guard, whole-word sideways tables and blockquote marker.
  Root horizontal-bounce suppression was already present.
- Real-WebKit tests cover success/fallback in both appearances, current-question
  isolation, local loading, inert links, stale completion across replaced sections
  and session changes, bounded pending work, and the actual math tokenizer.
- The existing scroll preview now includes a Renderer checks section for owner
  inspection without a new preview mode or provider.
- Full `just check` passed (exit 0, 62 seconds), including the same-page appearance-change
  test, app build and faux integration journeys. Log: `.scratch/tmp/step3-check.log`.
  The owner subsequently accepted the requested visual check (LGTM): diagram and
  source fallback, currency/math, sideways table scrolling, light/dark switching
  and narrower-window presentation. The agent used no desktop interaction.

### Step 1 implementation evidence

- Production now uses a persistent, stable-section conversation page for history, saved results, progress and the assessment, plus the first unanswered native card below it. The reading surface and composer are capped at 980 points.
- Queued sibling cards remain in SessionModel; presentation advances only after an authoritative result. No backend, grading, retry or Skip/resume behavior changed.
- Rich current-question fragments retain their existing small WebViews, now with vertical gesture forwarding. No height cache, WebView pool or Mermaid asset is introduced at this checkpoint.
- Focused tests and the initial full `just check` passed. The one read-only review found two issues: removing an answered card could cancel its own in-flight command/reconnect, and unrelated snapshots could overwrite a disclosure toggle.
- The bounded correction keeps accepted submissions alive after card removal and preserves local disclosure choices across unrelated revisions. Regression tests exercise unresolved-versus-answered task cancellation, stale-height rejection, older displayed-revision disclosure events and interleaved DOM updates. The post-correction `just check` passed (exit 0), including the new regressions, app build and faux integration journeys. Log: `.scratch/tmp/conversation-step1-reviewed-check.log`. IDE snapshots reported missing-module/cross-file errors during indexing; the actual compiler and test gate passed.
- No GUI inspection or profiling was performed. Step 2 bottom-following/anchoring and Step 3 Mermaid/polish remain pending; this checkpoint is not full slice completion.

### Evidence and source boundaries

Implementation references: `.scratch/spikes/renderer-comparison/single-webview/App/RenderedMarkdown.swift`, `App/ScrollForwardingWebView.swift`, and `Resources/{renderer.js,index.html,lesson.css}`; outcome: [single-webview-plan.md](single-webview-plan.md). Scratch code is local and uncommitted; use it as a reference, not a production-ready transplant.

The history/states to preserve are implemented in `SessionModel.swift`, `SessionView.swift`, `QuestionCardView.swift`, `CardResultView.swift` and `AssessmentView.swift`. The spike did not implement actual question transitions, assessment, streaming or restoration. “Check your understanding” belongs to later teaching behavior and is not added by this renderer integration.

## Visible outcome

`just app` still runs the existing scripted faux probe, but presents it in the approved Notes-like native layout: one compact integrated toolbar, a neutral reading canvas, conversation and questions in one central column, compact native answer controls, readable saved results and a read-only assessment. Both system appearances are acceptance criteria.

This is a presentation slice, not the useful real-ChatGPT probe milestone. No new learning capability is claimed by a successful build or faux journey.

## Approved scope

- Native toolbar and centered reading column; keep standard window controls.
- Show the authoritative lab slug from the saved snapshot, without treating it as a human-authored title. Q12(a) explicitly permits the small client-domain plumbing required to retain this existing wire field.
- Remove enclosing question-card decoration; retain actual native controls and answer behavior.
- Compact confidence and optional thinking controls. Preserve the six confidence stops and 50% default.
- Read-only submitted answers, labeled “Your thinking,” and a Why disclosure. Keep every saved answer/reveal accessible rather than discarding information to simplify the view.
- Read-only conclusion titled “Your starting point,” displaying existing per-strand assessment data and optional summary. The mockup's headings are illustrative, not a schema migration.
- Quiet composer and one preparation indicator. Keep errors and recovery actions visible when applicable.
- Keep create/open controls available as secondary development controls rather than the dominant lesson header.
- Follow system light/dark appearance; no theme picker.

## Allowed files

Paths below are repository-relative. Small view helpers may be added within the same UI targets.

| Area | Allowed files |
|---|---|
| Window | `app/App/SessionWindow.swift`, `app/App/LearningHarnessApp.swift` |
| Session presentation | `app/Package/Sources/Session/SessionView.swift`, `AssessmentView.swift` |
| Questions/results | `app/Package/Sources/Questions/QuestionCardView.swift`, `CardResultView.swift` |
| Lesson appearance | `app/Package/Sources/Questions/Resources/lesson.css`; `LessonContent.swift` and `LessonWebView.swift` only if necessary for presentation integration; `LessonCoordinator.swift` for the owner-reported blank-content navigation fix |
| Lab slug exception | `app/Package/Sources/Connection/WireMapping.swift`, `SessionSnapshot.swift`; `app/Package/Sources/Session/SessionState.swift`, `SessionModel.swift`, limited to carrying snapshot lab identity |
| Verification/docs | Focused existing tests under `app/Package/Tests/`, `app/README.md`, this plan and the design brief |

Changes to other renderer files or appearance-bridge machinery require an explicit scope adjustment if rendered evidence shows they are necessary. The lab-slug exception is not permission to refactor session state or command handling.

## Exclusions

- Backend, wire schemas, prompts, phases, grading, persistence, retries, reconciliation, command IDs and session architecture.
- Real-provider calls, OAuth/sign-in work, course-repo access or writes, tool execution/research capability, spike removal.
- Lab chooser, automatic resume, new introduction/Start probe flow. These remain product goals, not this slice.
- Lab context button/view: the current client contract has no title, goal or supplied spec. Do not show an inert button or reconstruct context from the editable creation form.
- New dependencies, renderer replacement, custom theme picker or UI framework.
- Fixture launch modes, UI-test target, screenshot harness, readiness instrumentation or baseline-diff infrastructure. Q13(a) chose the existing faux journey and hands-on inspection.
- Broad accessibility/hardening audits or unrelated modernization. Preserve normal native behavior and existing access labels.

## Invariants to preserve

### Questions and saved content

- Backend option order remains authoritative; selected values submit in content order. Preserve single-select replacement and multi-select toggling.
- I don't know clears selected options and omits confidence; choosing an option clears I don't know and retains the prior confidence position. Confidence stops: 0/30/50/70/90/100; default 50, no mandatory slider interaction.
- Recall requires nonempty trimmed text, submits no confidence, and has no client-generated grade.
- Ungraded questions retain free-text, single/multi-select and Other semantics, including preservation of deselected Other text.
- Optional thinking submits with the answer; it is not a parallel clarification channel.
- Skip requires no answer, resolves the question and does not expose a key. Submitted cards remain locked.
- Display results only from authoritative saved answers/reveals. Retain probe selections, correctness, correct options, explanation, confidence and thinking; recall answer/committed answer; ungraded text/selections/Other/thinking.
- Reuse existing card identity across snapshots so drafts survive. Preserve renderer security, local-only assets/navigation, CSP, HTML escaping, inert links/images, KaTeX limits and argument-based JavaScript invocation.

### Session and recovery

- Keep current enablement gates for Send, Answer, Continue and submission locking. Only lifecycle events establish running/idle; do not infer idle from HTTP acceptance or question arrival.
- Keep creation/open errors, Retry creation, open-by-ID, copyable session ID, Reconnect, Abort while running, explicit Continue and uncertain-command recovery reachable.
- Preserve creation retry IDs/payloads and uncertain command IDs/exact payloads. Existing retry reloads replacement state before replaying the identical command against saved receipts. No discard/new-ID substitute or new automatic retry layer.
- Known acceptance followed by reconnect failure remains accepted, not an invitation to submit again. Definite rejection preserves input and adds no phantom history.
- Opening/reconnecting does not automatically continue an interrupted turn. Abort must not delete an idle pending question.
- Keep saved interruption markers, streamed text and one question-preparation indicator.
- Probe completion remains terminal in this slice, with history readable and no teacher execution.

Product intent includes Retry reply and carefully established submission acceptance. The current code does not fully implement every intended recovery affordance; this slice preserves existing machinery, not a claim of full product conformance or authorization to redesign it.

## Appearance strategy and research conclusions

Use the platform rather than a theme framework:

1. Keep `WindowGroup`, standard window controls and a real SwiftUI toolbar. Use compact unified toolbar presentation rather than a toolbar-shaped content HStack.
2. Inherit system appearance; do not force `preferredColorScheme` or `NSAppearance`. Use semantic/default foregrounds and backgrounds, secondary text and native input/button styles. Use materials only where layering calls for them.
3. Retain the existing WebKit `color-scheme: light dark` declaration. The renderer already has an adaptive foundation; refine custom code fills/table borders through CSS variables/media queries as needed.
4. Inspect native/web backgrounds before adding synchronization. Native semantic and WebKit default colors are not proved identical. `underPageBackgroundColor` changes backing behind the page, not the CSS document background.
5. Preserve KaTeX inherited/currentColor behavior. Verify ordinary and malformed math; do not replace the renderer or loosen security to fix appearance.
6. Test a system appearance switch with the same session open. Dark rendering, first-paint seams and focus behavior remain unverified.

No new shipping library is justified. Keep Swift Testing, the existing faux integration workflow, Lens and SwiftFormat. `#Preview` may help authoring but is not a CLI acceptance gate. SwiftUI ImageRenderer does not reliably cover this mixed SwiftUI/WKWebView surface.

Later only: Point-Free SnapshotTesting for test-only baseline/diff automation, if repeated visual regressions justify it. Its direct SwiftUI image strategy is iOS/tvOS-only in the inspected release; macOS needs AppKit hosting or captured images and renderer readiness. Skip SwiftUI Introspect (no demonstrated API gap) and ViewInspector (does not verify rendered composition/native interaction) for this slice. No external candidate was installed or compiled against this project.

### Sources and evidence limits

Research delegates read primary sources and relevant code; parent read their reports. These are documentation/static findings, not live verification:

- [Apple ColorScheme](https://developer.apple.com/documentation/swiftui/colorscheme), [Material](https://developer.apple.com/documentation/swiftui/material), [WindowToolbarStyle](https://developer.apple.com/documentation/swiftui/windowtoolbarstyle).
- [Apple web-content Dark Mode session](https://developer.apple.com/videos/play/wwdc2019/511/), [WebKit Dark Mode support](https://webkit.org/blog/8840/dark-mode-support-in-webkit/), [WKWebView underPageBackgroundColor](https://developer.apple.com/documentation/webkit/wkwebview/underpagebackgroundcolor).
- [Apple ImageRenderer](https://developer.apple.com/documentation/swiftui/imagerenderer), [XCUIAutomation](https://developer.apple.com/documentation/xcuiautomation). A native screenshot runner is a credible later experiment, not established infrastructure here.
- Inspected library releases: [SnapshotTesting 1.19.7](https://github.com/pointfreeco/swift-snapshot-testing/tree/1.19.7), [Introspect 27.1.0](https://github.com/siteline/swiftui-introspect/tree/27.1.0), [ViewInspector 0.10.5](https://github.com/nalexn/ViewInspector/tree/0.10.5). Recheck versions/compatibility before future adoption.

Detailed local reports remain in `.scratch/research/ui-preflight/appearance.md` and `tools.md`; this plan preserves their actionable conclusions without depending on those ignored files. The constraints delegate supplied its findings in the conversation rather than a report file.

## Verification and completion

Run focused checks while working, then `just check` before declaring code completion:

- `just app-test`: Swift package tests and renderer tests.
- `just app-build`: actual app-target compilation.
- `just app-integration`: faux HTTP/SSE choice and recall journeys.
- `just check`: authoritative combined gate; Lens diagnostics do not replace it.
- Use current `just fmt`/SwiftFormat tooling, not the retired formatter. Tooling session integrated mise/Lens/SwiftFormat separately; recheck current git status before editing and preserve unrelated changes.

Hands-on checks use `just app`, not a live provider. Inspect:

- Unanswered, selected, submitting, submitted and completed states; recall, ungraded/Other and skipped answers.
- Light and dark appearance, including switching system appearance while open.
- Normal window and narrower resizing; long prose/options, inline/display math, code and tables.
- Native/web seams, secondary/error/disabled text and ordinary focus visibility.
- Saved answers/history after reopening; Reconnect, Abort, uncertain-command and Continue controls remain reachable when their existing states occur. Do not claim a recovery scenario was exercised if it was only checked statically.

Prior `just app` launched the process, but on-screen window enumeration found no matching window; the capture script used a case-sensitive owner-name filter. This was inconclusive, not proof of a missing window or successful visual verification. Do not build a capture framework to solve it in this slice. Ask the owner for hands-on inspection/screenshots when needed. Builds/tests are not visual evidence.

Done: the existing faux probe is usable in the approved layout; both appearances have been inspected; tests/build gate pass; all persisted content and command behavior are preserved; remaining limitations are reported plainly. If human visual checks are outstanding, report that as an open acceptance item rather than declare full completion.

## Implementation evidence (2026-11-04)

- Added the native compact toolbar, authoritative snapshot lab identity, secondary development popover, centered reading column, compact answer controls, saved-answer disclosures and per-strand starting-point presentation.
- Kept the command/recovery code unchanged apart from lab identity exposure. Added focused wire/state/model tests for the lab value.
- Review's remaining runtime question: native radio Picker labels contain the existing rich WebKit renderer. Verify the initially unselected state, long labels/descriptions/math, label and radio clicks, keyboard selection and VoiceOver names/states in the real app. Compilation is not evidence that this composition renders correctly.
- Owner testing subsequently showed white WebKit rows in the dark window and requested Return-to-send/Shift-Return-for-newline. The composer now shares one guarded Send action for button/Return; Shift-Return is left to native multiline editing. A local WebKit probe confirmed loaded content resolving white text over a transparent root. CSS now explicitly pairs Canvas/CanvasText, with semantic `textBackgroundColor` behind the web page. Light/dark renderer tests check opacity and contrast. Final rendered appearance, same-window appearance switching, key behavior, narrow resizing and recovery-control visibility remain hands-on checks.
- Follow-up owner testing confirmed Return-to-send works, but the white rows persisted. The cause was not established by the earlier color probe: the production async navigation guard rejected the bundled page because URL equality differed despite identical absolute serializations. App logs and an async-policy reproduction confirmed cancellation. `LessonCoordinator` now compares exact absolute URL serialization, retaining `.other` navigation and exact-document restrictions. A real-coordinator regression failed before the fix and now verifies rendered content and height updates; tests also reject external/sibling/query/fragment navigation. `just check` passed after this fix, including the app rebuild and faux integration journeys; rendered confirmation remains outstanding.
- Lens reported false-positive app-target context errors and one stale cross-file signature error; successful Xcode builds/package tests established those were not compiler failures. CSS/Markdown Lens analysis was unavailable despite successful preflight. Impeccable's renderer-CSS check returned no findings; it did not verify native UI.
- `just fmt` unexpectedly scanned and formatted vendored Impeccable/config files before failing. Those incidental changes were reverted; Swift formatting was run directly on authored app paths. Narrowing the fmt recipe is a separate tooling follow-up. `just check` already uses bounded paths.
- Xcode emitted an outdated CoreSimulator warning; macOS builds succeeded. No simulator changes were made.

## Execution limits and next steps

The primary agent implements directly. One read-only delegate reviews the diff against scope, native UI practice and behavioral invariants, followed by one bounded correction pass. Bring unrelated findings, additional rounds or scope blockers back to the owner.

Next: obtain hands-on acceptance in both appearances; the bounded review, correction and check gate are complete. Do not start a broad ticket/delegate train. A final DESIGN.md should describe the inspected native result later; do not create it from generated mockups alone.

Older `docs/spec.md` starting-point-write wording conflicts with the approved probe-only behavior. This presentation slice does not add writes; explicitly align the method/spec before the later behavioral implementation rather than silently following the older requirement.
