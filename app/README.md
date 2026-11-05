# Run the macOS tracer

Install the pinned dependencies, then launch the faux backend and app.

```sh
mise exec -- pnpm install --frozen-lockfile
just app
```

The launcher creates a lab under `.scratch/tmp/swift-faux-*`, binds the backend to loopback, and passes a fresh bearer token to the app without logging it. Quitting the app stops the backend. The launcher does not contact a provider or modify the course repo.

To reopen records across launches, create a directory inside this checkout's `.scratch/tmp` and set `LH_FAUX_LABS` to its absolute path. The launcher refuses paths outside that directory.

```sh
mkdir -p .scratch/tmp/manual-labs
LH_FAUX_LABS="$PWD/.scratch/tmp/manual-labs" just app
```

Open **Development controls** (the sliders button in the toolbar), choose **Create session**, dismiss the popover, enter a message, and select **Send**. Creation and opening do not start a turn. The same popover holds open-by-ID and the copyable current session ID. The window title uses the lab slug from the saved snapshot, not the editable creation field. **Free recall** selects the recall mechanic at creation. The faux script asks one graded question, asks a preference question, then saves the teacher handoff. Interactive responses wait 1.5 seconds so Abort can be exercised. It does not evaluate the teaching method.

## Probe reading surface

The presentation uses a compact native toolbar and a centered reading column, with no enclosing question card. In the message composer, Return sends when sending is enabled and the text is nonempty; Shift-Return inserts a newline. Answer and thinking fields retain their separate input behavior. Single-choice answers use native radio controls; multiple-choice answers use checkboxes. Confidence retains the six existing stops and 50% default. Submitted reasoning is labeled **Your thinking**; **Why** reveals the saved probe key and explanation, and recall exposes the tutor's committed answer separately. The read-only conclusion is **Your starting point**, using the existing per-strand data.

The app follows system appearance. Light/dark rendering, native/WebKit seams, radio labels with long Markdown, normal/narrow windows, and the development popover still need hands-on acceptance; successful tests/builds do not verify those visuals. See [the slice plan](../docs/probe-ui-slice.md).

## Checks

- `just app-test` prepares local web assets and runs Swift Testing.
- `just app-integration` starts the actual v1 server with Pi's faux provider and runs generated-client choice and recall journeys through HTTP and SSE.
- `just app-build` prepares assets, generates the Xcode project, and builds the macOS app.
- `just check` runs all existing backend and spike gates, plus these checks and strict authored Swift formatting.

Direct `swift test --package-path app/Package` works after `just app-resources`. The package manifest fails with that instruction when its generated web assets are absent. Generated Swift and copied web assets are not committed.

## Target ownership

`API` is generated from the symlink to `contract/openapi.json`. `Connection` maps generated values into domain IDs, events, actions, and failures. It owns authentication, readiness, and OpenAPIRuntime's SSE decoder.

`Questions` owns card presentation and per-window drafts. It preserves backend option order and never computes a grade or answer key. `Session` imports Connection and Questions, not API. Its reducer replaces history on snapshots and upserts stable IDs. Only lifecycle events establish whether a turn is running. The app target owns the window and connection setup.

The approved sketch gained `retryPending()`, derived readiness and command properties, domain initializers, and the shared `LessonContent` view. There is no discard operation for an uncertain command. Retry reads a replacement snapshot before submitting the original command ID and payload. A rejected send adds no local history. Known acceptance followed by a failed reconnect is reported as accepted, not as a new command to send.

Unsent drafts and uncertain command IDs survive reconnects and session switches within a window. They are not persisted across app termination. Saved answers, reveals, and history come from the backend after restart.

## Local content renderer

Native SwiftUI controls own selection and submission. WKWebView renders markdown and LaTeX only. Marked 18.1.3 and KaTeX 0.19.1 are exact development dependencies. `scripts/app-resources.ts` copies their browser files, fonts, and licenses into ignored SwiftPM resources. The copied resources occupy about 1.5 MB on this checkout.

Model text reaches JavaScript through `callAsyncJavaScript` arguments, not source interpolation. Raw HTML is escaped. Markdown links render as text and images render as alt text. CSP blocks network requests, frames, images, and form submission. Navigation is restricted to the bundled document. KaTeX runs with `trust: false`, bounded macro expansion, and bounded sizes. A ResizeObserver updates native row heights as content wraps.

The renderer supports inline dollar and parenthesis math, display dollar and bracket math, and ordinary markdown. Mermaid and interactive content are outside this tracer. External links and images are deliberately inactive.

API evidence read for this implementation:

- Marked 18.1.3 `README.md` and `lib/marked.d.ts`.
- KaTeX 0.19.1 `README.md`, `katex.ts`, and `src/Settings.ts`.
- Pi 1.4.0 `dist/providers/faux.d.ts` and `faux.js`.
- LearnHarness `src/core/question-core.ts`, read in full for the confidence stops, single-select and multi-select Other rules, recall input, and skipped-answer behavior. Backend grading replaces LearnHarness client grading as required by spec §11.

## Ticket09 manual UI checks

Native macOS control automation was unavailable during ticket08. App builds and WebKit DOM tests are automated evidence, not visual or keyboard verification.

1. Run `just app`. Create a session and send a message. Confirm that the question arrives open and no explanation or commitment appears before submission.
2. Select an option. Check all six confidence stops, the optional thinking field, and **I don't know**. Confirm that the confidence slider disappears for that choice.
3. Submit an answer. Confirm the saved selection, confidence, explanation, and tutor continuation. Open the same session ID in another window and confirm the saved result.
4. On the preference card, select **Other…**, type text, select another option, then select Other again. Confirm that the typed text survives. Repeat with free recall and with **Skip question**.
5. Type an unsent answer and select **Reconnect**. Confirm that the draft survives and no extra turn starts.
6. Finish the preference question. Confirm that the assessment and teacher-ready state appear, and that no teacher turn starts.
7. With a turn active, select **Abort**. Reopen the session. If the backend offers **Continue interrupted turn**, verify that it starts only after a click. Aborting an idle pending question must leave it pending.
8. Resize the window narrowly and widely. Inspect markdown, inline and display math, option labels, and long answers for clipping. Check light and dark appearances.
9. Use Tab, Shift-Tab, Space, and Return to navigate without a mouse. Check VoiceOver labels and focus after submission and reconnect.
10. Quit and relaunch with the same `LH_FAUX_LABS`. Open the copied session ID. Confirm restored authoritative history and reveals. Unsent drafts do not survive process exit in this slice.

Live-provider, sign-in, bundled backend startup, and teacher execution remain unverified and out of scope.
