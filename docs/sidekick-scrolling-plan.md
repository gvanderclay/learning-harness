# Sidekick-inspired WKWebView scrolling plan

Status: **paused by the owner after checkpoint 1.** The height cache is implemented in the spike and kept; checkpoints 2–3 will not be started. See "Outcome and pause" at the end. The owner approved writing this plan, not production integration.

## Goal and scope

Reduce redundant rendering/layout work and preserve row geometry across lazy-row recreation in the existing `.scratch/spikes/renderer-comparison/wkwebview/` spike. This is **not a promised flicker fix**: the last owner-run diagnostic showed stable heights while visible flicker remained.

Keep the existing LazyVStack, working ScrollForwardingWebView, Marked/KaTeX pipeline, corpus, layout and native controls. Use the same architecture in Short and Long. No production changes until the spike has been reviewed and adoption separately approved.

Read `docs/spec.md`, `docs/renderer-spike-plan.md` and the relevant project/SwiftUI guidance before implementation. This is a bounded follow-up to the original spike: the small geometry cache below is explicitly proposed here, but page retention, pooling and framework construction remain out of scope.

## Source basis and limits

Inspected checkout: `../Sidekick/`, commit `83b3e6e0d8d6831a890e4df73435a3987b086e20`.

Relevant files, read in full during the analysis:

- `../Sidekick/Sidekick/Views/Chat/Conversation/Messages/MessagesView.swift`: native ScrollView/LazyVStack, message identities, active-scroll detection and delayed offset restoration.
- `../Sidekick/Sidekick/Views/Chat/Conversation/Messages/Message/MessageTextContentView.swift`: cached initial height and content wrapper.
- `../Sidekick/Sidekick/Views/Chat/Markdown/ChatMarkdownWebView.swift`: bounded numeric height cache, update comparisons, ready buffering, scroll forwarding and per-host page lifecycle.
- `../Sidekick/Sidekick/Resources/ChatMarkdownWebView/chat.js`: animation-frame coalescing, unchanged-content suppression, incremental streaming and height reporting.
- `../Sidekick/Sidekick/Resources/ChatMarkdownWebView/chat.css` and `chat.html`: document sizing and background setup.

This was source inspection, not a Sidekick build, runtime test or benchmark. Sidekick creates fresh WebViews when representables are recreated; its cache stores heights, not pages. Its implementation is not evidence of flash-free scrolling. Preserve applicable license notices if substantial source is copied.

Known limitations not to reproduce:

- Height keys omit width, typography and content revision.
- Empty-root reports are not gated on content being applied.
- Script-ready does not mean content/fonts have painted.
- Background transparency uses undocumented `drawsBackground` KVC.
- The active-scrolling deprioritization parameter is unused by its current renderer.
- Streaming-to-persisted handoff restores an offset after an arbitrary 50 ms delay.

## 1. Preserve measured heights outside disposable rows

Add one small bounded height cache owned by the reading surface, not individual rows. It stores numbers only, never WKWebViews, HTML or snapshots.

- Give each fragment a stable identity, including rich radio and checkbox labels.
- Keep SwiftUI row identity stable across content replacement; do not use `.id(markdown)`.
- Associate cached measurements with content revision, available rendering width and typography. A mismatched entry is not a current measurement.
- Seed recreated rows from matching entries rather than always starting at 40 points.
- Store only valid content measurements, never empty-shell reports or error-fallback heights.
- Bound entries and release them with the reading surface. Do not build a general caching subsystem.

Expected files under the spike:

- `App/ComparisonView.swift`
- `App/SampleContent.swift`
- `App/LessonWebView.swift`
- `App/LessonCoordinator.swift`
- One small height-cache file.

Reference: Sidekick's ChatMarkdownHeightCache and MessageTextContentView. Width/content/typography validity is a deliberate correction to that reference, not something Sidekick already implements.

Checkpoint: repeated scrolling reuses valid geometry; Replace and resizing invalidate stale entries correctly. Record remaining flashes separately. If correct initial width cannot be obtained without a substantial layout subsystem, stop and report the blocker rather than treating an old-width height as exact.

## 2. Coalesce height notifications

Adapt the small update-suppression mechanism from Sidekick's chat.js:

- Schedule ResizeObserver reports through at most one pending requestAnimationFrame.
- Send only changed measurements.
- Suppress native assignments when the rounded height is unchanged.
- Preserve the existing contentApplied guard.
- Include width and content revision in measurement identity so deduplication cannot hide invalidation.
- Keep the explicit post-font measurement used during initial rendering.

Expected files: `Resources/renderer.js`, `App/LessonCoordinator.swift`.

Checkpoint: fewer redundant reports without clipping, missed resize updates or height collapses. Reduced report counts alone are not evidence of smoother visible scrolling.

## 3. Make render updates revision-safe

The current coordinator already skips unchanged Markdown and holds the latest source until navigation finishes. Preserve that simple model rather than adding a scheduler framework.

- Carry the content revision through render requests and height reports.
- Reject measurements for superseded content.
- Preserve the cancellation check before JavaScript submission; cancellation alone does not undo DOM work already submitted.
- Ensure rapid Replace/Clear cannot publish obsolete heights.
- Keep content changes as in-place page updates, not navigations.

Expected files: `App/LessonCoordinator.swift`, `Resources/renderer.js`.

Checkpoint: rapid replacements settle on the latest content with its correct height. The revision plumbing introduced for cache validity and notification identity must be shared, not separately reinvented in each step.

## 4. Validate each checkpoint independently

Build the Release spike and run `just check` before handing over each implementation checkpoint. Keep changes separable so a regression can be attributed to one step. No new test or profiling framework is part of this disposable spike.

Use the existing owner-run entry point:

```sh
bash .scratch/spikes/renderer-comparison/diagnose-wkwebview-flicker.sh
```

The owner must quit the prior instance with Command-Q before launching. This diagnostic script replaces the ordinary launch command for these runs. No assistant-started GUI exercise, timed capture or profiling.

Owner checks:

1. Short: bounce repeatedly between top and bottom.
2. Long: initial load, scrolling and reverse scrolling over visited rows.
3. Resize between narrow and wide widths.
4. Replace rapidly, Clear, and restore content with the existing controls.
5. Exercise radio/checkbox glyphs and rich labels.
6. Select and copy text.
7. Check horizontal code/math scrolling and vertical gestures with momentum.

Record separately:

- Geometry jumps, clipping and incorrect heights.
- White flashes or blank intervals while pages load.
- Perceived scrolling responsiveness.
- Lifecycle, cache-hit/miss and accepted/rejected measurement evidence from the existing diagnostic route, adding only narrow logs needed for these changes.

No performance percentages without controlled measurement. No claim that a ready callback, font completion or successful build proves visible paint.

## 5. Stop and assess remaining flicker

If geometry stays stable but flashes persist, stop adding scrolling optimizations. Sidekick provides no verified cure for that symptom.

First-paint/reload presentation then becomes a separate experiment with a new proposal and owner acceptance check. Do not silently add page retention, pooling, snapshots or timed placeholders. Production integration requires a separate decision after spike review.

## Explicit exclusions

- Short/eager versus Long/lazy branching.
- Sidekick's incremental streaming parser or block-diff system.
- Its unused deprioritize-while-scrolling flag.
- Its 50 ms scroll-offset restoration workaround.
- Undocumented background KVC or other private WebKit API.
- New dependencies, custom list containers or WebView pools.
- Corpus changes, unrelated appearance work or production integration.

## Deliverable and order

Implement in order: **height cache → measurement coalescing → revision safety → owner verdict**. Establish the minimum revision identity needed by the first two steps without duplicating it in step three.

Each checkpoint reports changed files, build/check results, the exact owner-run command and what remains unverified. Final evidence distinguishes geometry improvement from unresolved first-paint behavior. Stop after that verdict; do not expand this into a renderer framework.

## Outcome and pause

Checkpoint 1 worked for geometry and did not fix the flash, which is the stop condition in §5.

- **Geometry:** owner runs on 2026-11-04 showed every rebuilt row seeded from a valid cache entry; no stale-revision or width-mismatch stores.
- **Flash:** only rows the lazy stack rebuilds flicker (top and bottom rows in Short). Each rebuild is a new WebKit page: about 90–140 ms from creation to rendered content, with the web view's default background showing until the first frame.
- **Where the time goes** (WebKit unified log, `evidence/wkwebview-short-flicker-20261104-224258.webkit.log`): a new web content process per rebuild; WebKit's process cache and prewarming are off for this app ("disabled by client", "process swap on navigation is disabled"); and a 26 ms installed-font scan on the main thread per web view, because each new `WKWebViewConfiguration` creates its own process pool and the font list is cached per pool (WebKit `WebProcessPoolCocoa.mm` `registerUserInstalledFonts`, `APIPageConfiguration`). Page load is about 35 ms and rendering about 15 ms.
- **Not pursued:** sharing one configuration (would remove the font scan, not the process start or the flash), the private `_drawsBackground` setting, and a single web view for the whole reading surface (conflicts with the row-boundary and native-control rules in `docs/renderer-spike-plan.md`).
- **Why paused:** the owner judged the swift-markdown-engine candidate (`.scratch/spikes/renderer-comparison/markdown-engine/`), a native renderer with no web content process, "a lot better" on first look, and work moved to verifying it.

The `color-scheme` meta tag and the WebKit log capture added to the spike remain; the owner did not report whether the flash colour changed.

Follow-up: the owner then chose to test one web view for the whole reading surface, which avoids per-row rebuilds; see `single-webview-plan.md`.

