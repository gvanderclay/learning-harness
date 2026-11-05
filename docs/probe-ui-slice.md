# Probe UI: first implementation slice

## Status and entry point

Renderer decision (2026-11-05, owner): production moves to **one web view for the whole reading surface, with Mermaid, and native question controls below it**. Evidence and spike outcome: [single-webview-plan.md](single-webview-plan.md); comparison history: [renderer-spike-plan.md](renderer-spike-plan.md). The renderer pause is lifted. Replacing the renderer is separate work with its own production plan, still to be written and approved; this slice's exclusion of "renderer replacement" and new dependencies still applies to this slice. The spikes are explicitly barebones, with no unit tests or production integration.

Implementation resumed with explicit owner approval on 2026-11-04. The code pass and single read-only review are complete. The bounded correction restored explicit option accessibility labels; no behavioral changes were requested by review. Focused package tests, app builds and the full `just check` gate passed, including a fresh full-gate run after the final label correction. Hands-on visual acceptance is outstanding. The earlier documentation pause is over. This remains a faux presentation slice, not the real-provider milestone.

Read `../PRODUCT.md` for product boundaries, `experience-map.md` for the approved interaction flow, and [the visual references](design/probe/README.md) for the three approved states. Read `spec.md` before changing code. This plan concerns the current `app/`, not `spike/app`.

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
