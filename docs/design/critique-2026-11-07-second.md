Method: design review only (detector not applicable, native macOS platform).

# Second native-app critique — 2026-11-07

Reviewed `9f9478b` in the assigned worktree. Findings only: no repository edits, staging, commits or git-state changes; final `git status --short` was empty. Five ranked findings follow: two friction items and three nits. No confirmed blocking product bug emerged from the inspected states.

The merged app feels calmer. Quoted recall answers, the thinking rail and path chips make ownership easier to read; the check invitation has a visible play disc and nearby Open; returning to learning starts with Resume. The remaining opportunity is to make interruption and longer written answers as self-explanatory as the ordinary reading flow.

## Runtime findings

### 1. The stopped-reply composer still invites “Message the tutor” while disabled

- **Severity:** friction.
- **Where:** stopped-reply recovery; `app/Package/Sources/Session/SessionView.swift:106`, `:120`, `:154`.
- **Evidence:** `/tmp/lh-specs/shots2/stopped-state.png`; its JSON confirms a disabled field with placeholder “Message the tutor”, below Continue stopped reply. Abort stopped the actual faux teacher turn, and Continue subsequently resumed it.
- **Why:** the field looks like the normal next place to write but cannot accept input. The recovery button is visible, yet the disabled field does not explain its gate.
- **Suggested fix:** use a recovery-specific placeholder such as “Continue the stopped reply before sending a message”, preserving existing submission/recovery gates.
- **Kind:** DESIGN.md conformance — Composer, “The placeholder says why sending is unavailable.”

### 3. An abort before any prose leaves a permanent empty “Tutor / Incomplete reply” paragraph

- **Severity:** nit.
- **Where:** saved conversation after Abort; `app/Package/Sources/Session/SessionReadingContent.swift:33`–38.
- **Evidence:** `/tmp/lh-specs/shots2/stopped-state.png` and `/tmp/lh-specs/shots2/map-state.png`. The empty interrupted reply remains between the assessment and successful map after Continue.
- **Why:** the learner deliberately stopped the reply, but the lasting generic “Incomplete reply” reads like an unresolved failure after recovery succeeds and adds an empty turn to the study document.
- **Suggested fix:** present an empty interrupted reply as one compact “Reply stopped” history marker; retain the saved record and retain partial text when present.
- **Kind:** new design change — presentation only; no persistence/retry change.

### 4. Free-recall and explain answer fields lose their ownership label when typing starts

- **Severity:** nit.
- **Where:** pending recall/explain; `app/Package/Sources/Questions/QuestionCardView.swift:169`–178.
- **Evidence:** `/tmp/lh-specs/shots2/recall-filled-narrow.png` (560 pt window) and `/tmp/lh-specs/shots2/explain-prediction.png`. “Your answer” is only the field placeholder; “Your thinking” remains a persistent label.
- **Why:** on returning to an unfinished explanation, one written channel has a clear name while the main response field has none.
- **Suggested fix:** add a quiet persistent “Your answer” label above recall/explain input, using the same field-label treatment as Your thinking.
- **Kind:** new design change — leaves question wording, grading and submission intact.

## Static findings

### 2. The lab chooser has no bounded scrolling region for a larger catalog

- **Severity:** friction (static overflow risk, not a reproduced runtime failure).
- **Where:** Use a lab popover; `app/Package/Sources/Session/LabChooserView.swift:13`–37.
- **Evidence:** static. The whole catalog is a `ForEach` inside one `VStack`, with vertically fixed-size Goal paragraphs, a fixed width and no `ScrollView` or maximum height. `/tmp/lh-specs/shots2/lab-chooser.png` verifies the one-lab appearance only.
- **Why:** more labs or long Goal paragraphs grow the popover without providing a browsing mechanism beyond its visible height. This fixture does not establish how AppKit constrains the oversized result.
- **Suggested fix:** bound the catalog area and make it scroll, retaining the explanation and explicit Use this lab actions; verify with a longer catalog before shipping.
- **Kind:** new design change — adaptation of the existing secondary chooser, not a dashboard redesign.

### 5. Native thinking labels omit the documented 14 pt label style

- **Severity:** nit.
- **Where:** Thinking while reading and Your thinking; `app/Package/Sources/Questions/QuestionCardView.swift:39`, `:198`.
- **Evidence:** static; both labels set only `.foregroundStyle(.secondary)` and inherit native default typography, with no 14 pt font in their parent chain (`SessionReadingView` / `SessionView` / app scene). Visible in `/tmp/lh-specs/shots2/check-current.png`; compare the explicit 14 pt check invitation.
- **Why:** these labels do not share the documented label rung with the invitation and embedded history labels: a small native/web typography seam.
- **Suggested fix:** apply the documented 14 pt label font to these labels only, preserving native field/button styling.
- **Kind:** DESIGN.md conformance — Typography, Label (14 px/pt); Open question, Your thinking uses the label style.

## Merged-polish inspection

- **Quotes:** verified in actual recall and explain-prediction reviews (`ask-current.png`, `collapsed-check.png`); no client grade appeared on recall.
- **Your thinking:** persistent label verified; teaching fields start taller (`explain-prediction.png`, `check-current.png`).
- **Inline Other:** visible in its radio row (`ask-current.png`, `other-tab.png`). Background coordinate clicks selected the radio but did not establish a focused editor; the accessibility tree exposes the radio without an editable child. Your thinking did focus and type with the same tooling. I did not type into an unverified receiver or use foreground input. This is an agent-operability limitation needing a targeted real-click check, not a proven physical-input product bug. `ReadingFieldKeyTests.swift:172`–177 checks hit testing and then directly calls `makeFirstResponder`; it does not reproduce this background-click path. Other submission/Return was not reverified.
- **Headings and spacing:** the disclosed Cache stampede spec stays within the app heading scale (`spec-bottom.png`). Ordinary paragraphs, cards and map sections read with regular rhythm. The wide-table/sequence-diagram block pair was not re-exercised.
- **Diagrams:** the actual teaching map uses a system-looking face, modest current-node outline and no visible shadow (`explain-prediction.png`). Sequence-diagram styling was not reverified.
- **Collapsed check:** play disc, adjacent Open, teaser and successful opening verified (`collapsed-check.png`, `check-current.png`). It remains monochrome; LearnHarness primary is not treated as a hue. The window was inactive, so de-emphasized native buttons/radios are not treated as bugs.
- **Resume-first / disclosure / icon Send:** verified (`entry-saved-final.png`, `entry-details.png`). The new-goal field is empty on return, but this does not independently test durable-start clearing: the recall session was prepared through the faux API.
- **Path chips / italic thinking:** verified together in saved history (`stopped-state.png`, `map-state.png`); chips fit the text line and the thinking rail has no top rule.
- **Settings:** inspected one available and two unavailable paths, including a long truncated path (`settings-folders.png`). Readable notes, no new finding. Populated through this faux server’s in-memory settings API; no real Open panel or persistent owner settings.
- **Abort / Continue:** native Abort and Continue stopped reply exercised successfully. Saved answers survived; inspecting the stopped state did not restart the tutor.
- **Skip:** the explain check became a saved Skipped exchange without committed-answer disclosure (`spec-bottom.png`).

## Coverage and limitations

### Launch focus — evidence requested by the coordinator

1. Before ordinary `just app`, `lsappinfo front` was Orca, ASN `0x0-0xe4083fa`. After launch it was Learning Harness, ASN `0x0-0xf3b63a7`, PID 62139. I stopped that app immediately and asked the coordinator; no input was sent in that instance. Its only capture was `entry-dark.png`.
2. The coordinator allowed one background-only relaunch. A `/tmp` Node preload reused the unchanged faux launcher/backend, replacing its app spawn with `open -W -g -n`, explicit app environment and `--args -AppleInterfaceStyle Light`. Orca stayed frontmost before/after launch and subsequent background interaction (`0x0-0xe4083fa`). All later runtime work targeted only PID 63531. No headed/restore-window flags, AeroSpace commands or foreground input.
3. **I could not establish whether the first focus change was a newly built bundle-path effect or macOS launch behavior.** Full inspection of `dde2edc`’s two entry-view changes found no focus state, `.focused`, activation or make-key call. `app/App/LearningHarnessApp.swift`, `app/App/SessionWindow.swift` and `scripts/faux-app.ts` have no diff from `b2071bd` to `9f9478b`; Wave 2 did not change the scene or launcher. This weighs against an explicit new focus handler; it does not prove view composition cannot influence initial native focus. No controlled old/new direct-spawn comparison was run. The app-notes observation remains historical and did not predict this worktree’s direct launch.

### Appearance and width

- `-AppleInterfaceStyle Light` did **not** produce a light app (`entry-light-attempt.png`). No further relaunch after the coordinator’s one-relaunch limit, so `-NSRequiresAquaSystemAppearance YES` was not attempted. **Light appearance was not checked.** No system appearance change.
- AX resize initially produced actual 560 × 800 pt captures: `narrow-attempt.png`, `narrow-later.png`, `recall-filled-narrow.png` (1120 × 1600 pixels, scale 2). Entry and recall were readable there.
- The window manager reverted to 1776 × 1114 pt during later interaction. `collapsed-check-narrow.png` is actually wide and **not** narrow evidence. No AeroSpace commands or repeated fight with the manager. Narrow teaching-check, chooser and Settings remain unverified.

### Missing runtime fixtures / other unchecked states

- `faux-app.ts`, `faux-preview.ts`, `faux-teaching.ts` and the faux-script search showed **no learner-file read/ls/find/grep fixture**. Lab-spec reads are separate and were checked. Learner-file disclosures/grouped steps/Show all/Show less were inspected statically in `SessionReadingContent.swift`; no runtime claim.
- **Retry reply / Retry the same command / uncertain Start:** not inspected in pixels. The failure hook in `faux-app.ts` is restricted to `--test`; RECOVERY FIXTURE input cannot trigger it in interactive app mode. Model/integration tests are not native visual evidence.
- **Writing a question…:** source places it once in the composer (`SessionView.swift:95`); the faux script does not sustain argument streaming long enough to capture it. Runtime appearance unverified.
- No real inference, credentials, course edits, real Open panel, menus, trackpad/momentum, key-window styling, VoiceOver or broad accessibility audit.
- Upstream files were not reread for new parity proposals; **none of the five findings claims upstream parity**. References already in project docs were treated as recorded history.
- No code changes, so no `just fmt` / `just check`. `just app` built the actual app successfully. Both owned app instances and faux launchers were stopped; final process search found none and Orca remained frontmost. The private temporary bearer-control file was removed.

Questions skipped: the assignment requests findings only; prioritization and changes remain with the coordinator/owner. No repository critique persistence, browser detector/overlay or trend workflow: this is native read-only review with an explicit `/tmp` destination. Impeccable context ran once and returned TARGET_SELECTION_REQUIRED without recognizing the assigned native app.
