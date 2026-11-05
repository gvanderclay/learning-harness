# Single web view reading surface: spike plan

Status: **owner-approved on 2026-11-04. Checkpoint 1 built (`.scratch/spikes/renderer-comparison/single-webview/`). Owner's first look on 2026-11-05: "Webview works great!" First trace: no main-thread hangs (see the candidate's README). Checkpoint 2 (Mermaid 12.3.0) works in the owner's screenshot. **Spike closed by the owner on 2026-11-05: "we've proven what we need to prove". See "Outcome".** **Decision (2026-11-05, owner): this approach, with Mermaid, is the production renderer, chosen over MarkdownEngine.** The spike itself is not production code; production integration needs its own plan, to be written and approved before `app/` changes.

## Why this candidate

Findings that led here, all from 2026-11-04:

- **Per-row web views flash and cost a page load per rebuild.** Each lazily rebuilt `WKWebView` starts a new web content process and reloads the page: about 90–140 ms before content appears, with the web view's default background showing meanwhile. WebKit's process reuse and prewarming are off for this app. Details and evidence: `sidekick-scrolling-plan.md`, "Outcome and pause".
- **swift-markdown-engine (native) is smooth but limited for architecture content.** The owner judged its lazy variant "buttery smooth" and Instruments found no hangs. But wide tables are drawn as one image in a sideways scroller that splits gestures ("feels funky"), wide code wraps mid-word, there is no Mermaid, and inline math with `\,`, `\|` or `\{` falls back to source. Details: `.scratch/spikes/renderer-comparison/markdown-engine/RESULT.md`.
- **Expected lessons are mostly software architecture.** Real HTML tables, sideways-scrolling code, selection across the whole lesson and, later, Mermaid diagrams matter more than math.
- **One web view for the whole reading surface** loads one page once, so nothing is rebuilt during scrolling. The owner chose to test it.

## Basis in the approved design

The approved interaction design already fits this split; the spike follows it rather than changing it:

- "Conversation and questions in a continuous central column" (`experience-map.md`, approved visual foundation). Questions are inline, not in a separate panel.
- "Retain actual native controls and answer behavior" (`probe-ui-slice.md`, approved scope). The mockups (`design/probe/question.png`, `submitted.png`) show native radio buttons, confidence slider, thinking field, Submit and Skip.
- "Answer or skip a pending question before ordinary discussion" (`experience-map.md`, approved probe flow step 4). There is at most one open question and nothing follows it until it is answered, so **the open question is always the last item in the conversation.**
- Answered questions become read-only content: answer, confidence, correctness, explanation and a "Why" disclosure (`submitted.png`).
- `spec.md` §10 (Frontend): "Native: … quiz cards (options, 'I don't know', confidence slider, thinking field) … Lesson content (markdown, LaTeX, mermaid, later interactive demos) renders in an embedded `WKWebView`."

Resulting split for the eventual app:

| Piece | Where |
|---|---|
| All history: tutor text, learner messages, answered questions, "Your thinking", the "Writing a question…" status | In the page, as content |
| "Why" disclosure on answered questions | In the page, as an HTML `<details>` element: the page's only interactive element |
| The open question: options with rich labels, "I don't know", confidence slider, thinking field, Submit and Skip | Native, directly below the page, always last |
| "Check your understanding" control on a collapsed check question | Native: a pending check is also the last item |
| Composer, toolbar, Lab context, session controls | Native, outside the reading surface, as now |

No form controls, text inputs or buttons that submit anything live in HTML.

## Owner decisions recorded here

1. Build a single-web-view candidate and compare it with `markdown-engine-lazy`.
2. Native controls stay native. No HTML stand-ins and no native controls overlaid on the page.
3. Layout A (below) is the primary design because it matches the approved mockups.
4. This candidate departs from one rule in `renderer-spike-plan.md`: "keep each logical content row as the same renderer boundary across candidates". Here all content rows share one renderer instance. All other rules stand: same corpus, same controls, one outer native scroll area, same window and column geometry.

## Layout

### A. One page-wide native scroll (primary)

```text
ScrollView (native, the only vertical scroller)
└── VStack(spacing: 28)
    ├── RenderedMarkdown      one WKWebView, all content rows, sized to the
    │                         document's full height, never scrolls vertically
    ├── Divider, "Native controls" heading
    ├── Picker(.radioGroup)   plain option + rich label
    ├── Toggle(.checkbox)     rich label
    └── status line
```

This is the scaffold's existing shape with the per-row renderers replaced by one document. Vertical wheel and trackpad gestures over the page go to the outer `ScrollView` through the existing gesture-latched `ScrollForwardingWebView`. Horizontal gestures stay in the page, so wide code blocks and tables scroll sideways inside it.

**Main risk:** in Long mode the web view is tens of thousands of points tall. Whether WebKit draws only the visible part, and how memory and scrolling behave, is unknown. Measuring that is the point of the spike.

### B. The web view scrolls itself (fallback only)

The web view fills the reading area and uses WebKit's own scrolling. The native controls are pinned below it. This differs from the approved mockups (the open question would not scroll with the conversation) and needs a design decision, so **build it only if A fails**, and record why.

## Spike implementation

### Location and identity

- Directory: `.scratch/spikes/renderer-comparison/single-webview/`
- Product `RendererSpikeSingleWebView`, bundle `dev.learningharness.renderer-spike.single-webview`, window "Renderer Spike — Single WebView".
- Built from the scaffold's authored files plus the WKWebView candidate's `Resources/` (Marked, KaTeX, fonts, `lesson.css`, `index.html` with the `color-scheme` meta) and `ScrollForwardingWebView.swift`. Do not copy the per-row height cache, revision plumbing or flicker diagnostics; they solve per-row problems.
- Corpus: the 7-row corpus currently in `markdown-engine/`, `markdown-engine-lazy/` and `wkwebview/` (including "Math coverage" and "Architecture"). Short 7 rows, Long 140.

### Swift side

- `ComparisonView.swift`: same controls bar and native controls. The reading `ForEach`s become one `RenderedMarkdown(sections:)`, with the Long repetition passed as data (`rows` repeated 20 times), so the document has the same 7 or 140 sections.
- `RenderedMarkdown` / `DocumentWebView` (new, in `RenderedMarkdown.swift`): one `ScrollForwardingWebView` for the life of the reading surface. It loads `index.html` once. Its frame height is the document height that the page reports. It never reloads when rows change.
- **Updates:** on Short/Long, Replace or a return from Clear, send the full row list to the page with `callAsyncJavaScript` (arguments, never string-built scripts). Keep the existing rule of holding the latest rows until navigation finishes.
- **Clear:** remove the document view from the hierarchy, as the scaffold does for every renderer. Restoring creates one new web view and loads once. A single flash on restore is acceptable and should be recorded.
- **Rich option labels:** each label is its own small instance of the new document view (one section), instead of the WKWebView candidate's `LessonWebView`, which would have brought the height cache along. They are created once below the document and are not lazily rebuilt, so they load once at startup. Using the same Marked/KaTeX pipeline keeps math looking the same as in the document. In the real app only the one open question has rich labels.

### Page side (`renderer.js`)

- `renderDocument(rows)`: keep one `<section data-row="i">` per row, with 28 px spacing matching the scaffold. Re-render only sections whose source changed, add or remove sections at the end when the count changes, and leave unchanged sections untouched so scroll position and selection survive Replace where possible.
- Report the whole document's height through one `ResizeObserver` on the content root, coalesced to at most one message per animation frame, plus an explicit measurement after `document.fonts.ready` on first render. Keep the existing `contentApplied` guard so the empty page is never reported.
- Code blocks and tables: `overflow-x: auto`, no wrapping in code. This is the behaviour MarkdownEngine lacks.
- Keep the existing security settings: local files only, CSP, escaped HTML, inert links and images, KaTeX limits, and exact-document navigation policy.

### Checkpoint 2 (only after checkpoint 1 is measured): Mermaid

Vendor `mermaid.min.js` locally, under the same CSP and offline rules, and render `mermaid` code blocks as diagrams. This is separate so that diagram cost doesn't muddy the scrolling measurement. If Mermaid needs CSP or security relaxations beyond adding its local script, stop and report instead of loosening them.

## Measurement and owner checks

- Release build, `just check`.
- `profile-single-webview.sh`: a copy of `profile-markdown-engine-lazy.sh` with names and paths changed. Same procedure: Short → Long, scroll down and back up, resize once, Ctrl-C once.
- Optionally capture WebKit's log during the run with the approach in `diagnose-wkwebview-flicker.sh`, to confirm that one web content process serves the whole surface.
- Compare with `markdown-engine-lazy` on the same steps. Owner checks:
  1. Scrolling smoothness in Long, including fast flicks and reversing direction.
  2. Any blank or white areas while scrolling quickly through Long.
  3. Wide code and the six-column table scroll sideways cleanly, with diagonal swipes not splitting between page and table.
  4. Selection and copy across several rows, including around formulas and in table cells.
  5. Replace keeps the scroll position; Clear and restore work; resizing reflows without clipping or height jumps.
  6. The math and architecture rows match the WKWebView candidate's rendering.
  7. Radio and checkbox clicks, labels and keyboard use.
  8. Light and dark appearance, including switching while open.
- Record facts separately: Instruments hang counts, WebKit log facts, and what the owner saw. A build or a lower log count is not evidence of smooth pixels.

## Stop rules

- If Long mode shows blank areas, memory growth or stalls that layout A cannot fix with ordinary WebKit/CSS settings, stop and report. Do not tile the document into several web views, add pooling, or overlay native views on the page.
- If layout A fails, build layout B only after reporting, and only as a separate copy.
- No HTML form controls. No private WebKit APIs (`_drawsBackground` and similar). No new dependencies beyond vendored, offline Mermaid at checkpoint 2.

## Outcome (2026-11-05)

- **Smoothness:** the owner said "Webview works great!". The first trace showed no main-thread hangs over 11.6 s (app process only; WebKit's web content process not traced).
- **Mermaid:** the sample sequence diagram draws, in the dark theme, from the locally bundled Mermaid 12.3.0 under the unchanged CSP.
- **Wide content:** the ASCII diagram and the wide Swift line scroll sideways inside the page instead of wrapping.
- **Polish applied after closing, at the owner's request** (details in the candidate's README):
  1. Table cells use `overflow-wrap: normal`, so words stay whole and wide tables scroll sideways. The page-wide `overflow-wrap: anywhere` came from the production app's `app/Package/Sources/Questions/Resources/lesson.css` (commit `ae6df89`, no reason recorded), so production has the same table problem.
  2. Inline `$…$` follows Pandoc's rule, so "$5 per month or $50" stays plain text.
  3. Blockquotes have a left bar.
  4. The page itself no longer scrolls or bounces sideways (`html { overflow-x: hidden; overscroll-behavior-x: none; }`). The owner confirmed this works.
  5. An eighth corpus row, a 14-row by 8-column table. The owner confirmed it scrolls sideways.
- **Width:** the owner said they are open to increasing the reading column's maximum width. No width has been decided.
- **Not checked one by one:** fast flicks in Long, selection across rows and inside tables, Replace keeping position, Clear and restore, appearance switching while open, and keyboard use of the controls.

## Not in this spike

- Production `app/` changes, streaming or appending messages, the open-question card, the "Why" disclosure and "Check your understanding" control (they need real session data), accessibility work, find-in-page, and the composer.
- These belong to a production plan, written only if the owner picks this approach. Questions it would need to answer: appending streamed text to one long-lived page; keeping scroll anchored while content grows; where the native open question sits relative to the page while the tutor is still writing; and restoring a long saved session quickly. Accessibility is out of scope by owner decision.
