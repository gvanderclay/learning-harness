# Barebones macOS renderer comparison — implementation handoff

## Status and authorization

**Current status (2026-11-04).** Later work added candidates and evidence beyond the
original three; the paragraph after this one describes the original dispatch only.

- `wkwebview/` gained lazy rows, scroll forwarding and a height cache; its per-row flash
  work is paused (`sidekick-scrolling-plan.md`, "Outcome and pause").
- `markdown-engine/` and `markdown-engine-lazy/` (swift-markdown-engine 0.15.0) were added
  at the owner's request. The owner rated the lazy variant "buttery smooth"; Instruments
  found no hangs. Findings and limits: `markdown-engine/RESULT.md`.
- A fifth candidate, one web view for the whole reading surface, is described in
  `single-webview-plan.md`. It is an owner-approved exception to the per-row renderer
  boundary below.
- 2026-11-05: the owner closed the single web view spike as proven ("Webview works great!", no
  main-thread hangs, Mermaid draws). See "Outcome" in `single-webview-plan.md`.
- **Decision (2026-11-05, owner): the Single WebView approach, with Mermaid, is the production
  renderer, chosen over MarkdownEngine.** The comparison is closed. Production work follows its
  own plan, still to be written and approved.

The owner approved the scaffold after hands-on inspection and explicitly authorized
copying it into three apps and dispatching workers. **All three implementation workers finished and report successful Release builds**,
restricted to their candidate directories. Parent verified all three shell/corpus
copies are unchanged and both web resource trees are identical. GUI behavior and
resource usage remain unverified; no renderer choice has been made. Textual dependency
resolution is authorized inside its copy; no global tool installation, desktop
control or profiling has started. Further production renderer changes remain paused.

This document supersedes earlier spike descriptions in the conversation and
research reports. In particular: streaming is excluded, accessibility work is
excluded, and preserving all existing math delimiters is not required.

## Goal and end result

Create **the same tiny macOS application three times, with different renderer
implementations**. The owner must be able to open all three side by side and
compare the same content and interactions. Do not produce three independently
designed demos or only reports/screenshots.

The decision is which approach provides satisfactory Markdown/math, native UI
behavior and resource usage with the least integration work. A useful failure or
limitation is a valid spike outcome. These are disposable experiments, not
production components, and do not need to be perfect.

### Three renderer implementations

| Candidate | Implementation | What it establishes |
|---|---|---|
| WKWebView | Existing local Marked/KaTeX approach, corrected exact-document navigation policy, minimal initial-display handling | Lowest-cost baseline with deliberate loading behavior |
| SwiftUI WebView | Apple's WebView/WebPage, using the **same Marked/KaTeX assets and content pipeline** | Whether public modern background/sizing/lifecycle APIs improve integration |
| Textual | Native SwiftUI Textual with its built-in math enabled | Native rendering quality, interaction, resource usage and actual integration cost |
| swift-markdown-engine | Added later at the owner's request: nodes-app/swift-markdown-engine 0.15.0, read-only TextKit 2 view with its bundled SwiftMath and highlight.js bridges, in `markdown-engine/` and `markdown-engine-lazy/` | A second native renderer, with no web content process; see its RESULT.md |
| Single WebView | **Chosen for production.** One `WKWebView` for all content rows, sized to the document inside the native scroll view, native controls below; same Marked/KaTeX assets. See `single-webview-plan.md` | Whether loading one page once avoids the per-row flash while keeping native controls and smooth scrolling |

The two web variants must not switch Markdown/math engines, as that would confound
the host-API comparison. Textual should initially use upstream, not a fork.

Only if a concrete math blocker emerges may the parent approve **one minimal
SwaTex attachment experiment**. It is not a mandatory fourth spike and does not
authorize a custom math parser or compatibility layer. Report the blocker first.

## Non-negotiable scope

- One small window per candidate; hard-coded sample data is fine.
- No streaming or simulated streaming button.
- No backend, tutor/model calls, sign-in, credentials, course files, persistence,
  grading, answer submission or production session machinery.
- No unit tests, UI-test targets, snapshots, CI, benchmark framework or in-app
  performance dashboard.
- No custom accessibility work, VoiceOver audit or accessibility acceptance gate.
  Keep the library/platform defaults.
- No reusable architecture, plugin system, protocol hierarchy, dependency
  injection, custom parser, pooling/prewarming or broad hardening/polish.
- Configure existing library features first. Unwanted network image loading and
  link actions are configuration tasks, not reasons to reject a library.
- Production `app/`, existing `spike/`, root configuration/dependencies and the
  user's current app session remain untouched.
- No automatic migration after the comparison. Stop for the owner's decision.

Normal native keyboard/focus and text selection are part of the usable UI
comparison; they do not imply a broader accessibility project.

## Parent-owned scaffold, created once

Before dispatching implementers, the parent creates the smallest runnable
scaffold and a common sample corpus under:

```text
.scratch/spikes/renderer-comparison/
  scaffold/       # tiny starting app; copied, not a shared runtime package
  wkwebview/      # worker A owns this copy
  webview/        # worker B owns this copy
  textual/        # worker C owns this copy
  evidence/       # parent-owned captures/profiles/comparison
```

These are planned paths; do not assume they already exist.

The scaffold supplies:
- Application entry point, one resizable window and the common layout.
- Fixed sample data and simple Short/Long, Replace content and Clear state.
- Identical native radio-group and checkbox examples.
- One obvious renderer entry point, such as `SampleContent(markdown:)`, initially
  showing plain text. This is a concrete view, not a generic renderer protocol.
- Minimal build/launch setup and launch instructions.

Use existing project tools where suitable (XcodeGen/xcodebuild or a minimal Swift
package plus app packaging). Pick one packaging approach once in the scaffold;
do not have each worker invent one. Match the project's actual macOS target and
toolchain; no deployment upgrade.

Copy the scaffold into the three directories. Small duplication is desirable
here; do not extract a shared package/framework. Each worker adds only renderer
integration, local resources and necessary candidate-specific dependencies.

Give each copy a distinct executable/app name, bundle identity and visible title,
for example “Renderer Spike — WKWebView”, “Renderer Spike — WebView” and
“Renderer Spike — Textual”. They must coexist without one launch replacing another.

### Common visual contract

The parent fixes these values before workers start; sensible starting defaults
are the existing app's 900×800 window and 680-point reading column.

- Same window size, reading-column width, font-size target, margins and row spacing.
- Same order and grouping of content, same native controls, same initial state.
- One outer native scrolling reading area; no redesign or custom window chrome.
- Follow system light/dark appearance; no custom theme picker.
- No styling changes that conceal a candidate's missing content or layout failures.

Keep each logical content row as the same renderer boundary across candidates
(owner-approved exception: the Single WebView candidate, `single-webview-plan.md`);
do not compare one giant web document against hundreds of native message rows.
Render an option's label through the candidate as well, so the comparison covers
rich labels next to actual native controls. If a candidate cannot support this
shape without substantial work, report that instead of changing only its layout.

## Features and exact control semantics

| Feature | Minimum behavior |
|---|---|
| Short / Long selector | Load the selected fixed dataset immediately; same data and row counts in every app |
| Replace content | Swap between two predetermined completed-content variants, retaining logical row identities to exercise updates rather than forced recreation |
| Clear | Remove all rendered sample/label content from the view hierarchy, leaving the control bar and a plain empty-state label |
| Native radio group | One plain option and one wrapping rich option; selection changes locally only |
| Native checkbox | A wrapping rich label; checked state changes locally only |
| Text selection/copy | Enable normal selection for reading content; inspect what actually copies around formulas |
| Resize and scroll | Standard window resizing/scrolling; observe width, height and clipping |
| System appearance | Inspect initial light/dark display and a same-window appearance change |

No editable prompt/composer is needed. No Skip, Submit, grading, confidence slider,
tutor state or saved-answer logic. These would test the product, not the renderer.

The selector or Replace can reload content after Clear. Replacing content should
not clear native selection merely to simplify renderer code. Selection on rich
control labels must not be enabled if it prevents ordinary radio/checkbox use;
record any library limitation rather than replacing native controls with HTML.

## Shared sample corpus

The parent chooses the strings once and includes them in every scaffold copy.
Workers do not invent their own fixtures or trim difficult cases.

Include only enough to exercise:
- Short prose, headings, emphasis, a list, inline code, one code block and a table.
- Ordinary inline and display formulas (powers/subscripts, a fraction or sum).
- One matrix or similarly backslash-heavy formula and one wide expression.
- One malformed formula, to observe visible fallback versus disappearing content.
- A short one-paragraph reply and a longer passage for drag-selection.
- Plain and wrapping rich option labels with inline math/formatting.

**Owner-approved addition (2026-11-04):** a sixth row, "Math coverage", in the
`markdown-engine`, `markdown-engine-lazy` and `wkwebview` copies only (KaTeX as the
reference rendering). It covers common tutor math (algebra, calculus, probability,
`cases`, `pmatrix`, `aligned`, sets/logic), commands that may be missing from SwiftMath
(`\operatorname`, `\boxed`, `\dfrac`, `\pmod`, `\implies`, `\underbrace`), two currency
dollars in one sentence, and informational `\(…\)`/`\[…\]` delimiters. Short is now 6
rows and Long 120 in those copies; the Textual and WebView copies keep the original 5.

**Second owner-approved addition (2026-11-04):** a seventh row, "Architecture", in the
same three copies, because expected lessons are mostly software architecture. It covers
long inline-code identifiers, a two-paragraph blockquote, a box-drawing ASCII diagram, a
Swift block with one line wider than the column, a six-column table with long cells, a
three-level nested list and a Mermaid block (expected to show as plain code). Short is
now 7 rows and Long 140 in those copies.

Use supported math notation, preferably dollar inline/display forms. Agents can
be instructed to output the selected renderer's format; support for all four old
delimiters is **not** a requirement. If notation differs, keep mathematical
meaning identical and record the adaptation. Do not implement custom parsing to
make all libraries accept the same spelling.

Long mode can repeat the same small corpus a fixed number of times (e.g. 20);
the parent freezes the count before dispatch and records logical rows/characters.
No fixture generator, fuzzing, exhaustive formula suite or streaming-tail cases.

Use local content/assets only. Configure image/link behavior minimally if the
candidate would otherwise fetch or open content. This is not a security audit.

## Worker assignments and monitoring

Dispatch one implementation worker per candidate **after the scaffold works**.
Each handoff must contain:

1. This plan and the statement “disposable spike, not production implementation.”
2. Exactly one candidate and its exclusive permitted directory.
3. The scaffold copy, frozen content/layout/control semantics and app identity.
4. The expected build/launch route and allowed renderer dependencies.
5. No tests, extra delegates, production edits or broad research.
6. A stop rule and the required result format below.

Workers may compile their copies. Parent coordinates GUI execution and profiling:
workers must not independently seize focus, change system appearance, exercise
unrelated windows or run simultaneous resource measurements.

The parent reads each worker's early session activity and changed-file list—not
only its final report. Redirect abstraction-building, extra features or broad
research immediately. Keep one implementation pass and one comparison; fix simple
build/run blockers, but do not start repeated review/refinement cycles.

### Worker stop rule and deliverable

Stop when the app launches and its assigned renderer is wired to the common
controls/content. If a feature needs a fork, a substantial workaround or a new
subsystem, report the limitation and approximate effort rather than building it.
Do not silently adopt Conduck's Textual fork or add SwaTex.

Each worker returns:
- App location and **one launch command**; build command if separate.
- Exact dependency versions and required local setup.
- Files changed and a brief separation of scaffold vs renderer-specific code.
- What it compiled/exercised, known failures, and unverified behavior.

A blocked candidate is a valid reported result; do not claim it works or conceal
a failed sample. No production-readiness claim is expected.

## Parent-led visual and interaction comparison

Open all three apps side by side for the owner's review. Inspect:
- First display: white flashes, blank frames and height jumps.
- Prose/table/code and ordinary inline/display math.
- Malformed/wide formula behavior.
- Normal and narrow width; scrolling and control visibility.
- Radio glyph clicks **and** label clicks; checkbox, keyboard focus/selection.
- Short and long passage drag-select, copy/paste around math.
- Replace, Clear and reload; same-window appearance change when approved.

Do not equate a successful build, a ready callback or an AX action dispatch with
correct pixels or successful pointer interaction. Page shell ready, content/math
applied, fonts/layout ready and visible paint are different observations.

Use the existing approved capture/control route if one exists. Peekaboo was
researched but **installation and desktop-control approval were not established
in this conversation**. Verify current state rather than assuming it is installed.
Ask for required permissions and an interruption-free foreground-control interval;
system appearance changes need permission and restoration. If blocked, report it
and use owner-assisted inspection by agreement, not a new automation framework.

Capture only identified spike windows, never unrelated desktop content. Use
descriptive filenames (candidate/state/appearance/revision), inspect the images,
and distinguish requested capture/opening from verified visible content.
ImageRenderer is not a full-window WebKit capture substitute.

## Resource measurements — external, one candidate at a time

Side-by-side windows are for human review. Close the other candidate apps for
resource measurement and use the same sequence and conditions for each.

| Measure | Minimal workload |
|---|---|
| CPU | Initial short/long rendering, completed-content replacement, scrolling/resizing, settled idle |
| Memory | Empty-window baseline, short/long loaded content, peak, retained footprint after Clear and after closing content/window |
| GPU | Rendering/compositing during scrolling, resizing and appearance changes, only where attribution is reliable |
| Responsiveness | Time until readable content and settled layout, input responsiveness, visible stutters/flashes |

Use available Instruments/xctrace and process metrics after checking support.
No custom telemetry, sampling service, profiling dependency or dashboard.

Include attributable WebKit helpers, not only app-process CPU/memory. Do not count
all system WebKit processes or blindly sum shared pages. Report app/helper values
separately if a defensible combined value is unavailable. Record actual metric
names (e.g. footprint versus resident memory), intervals and attribution limits.

Use matching build configuration, content, geometry and workloads. Record
machine/OS/SDK, renderer versions, content counts, profiler and run conditions.
Separate cold app launch from warm content replacement; restart does not prove
system caches are cold. Repeat the small workloads a few times (three is a
reasonable starting count), report ranges/run counts and keep profiler overhead
and unrelated desktop activity visible.

Unavailable GPU attribution is **unmeasured**, not zero. System-wide GPU activity
must not be reported as the app's own usage. If obtaining a metric needs
substantial tooling, report the limitation rather than building a benchmark lab.

## Research takeaways to carry forward

Two research rounds covered libraries and 11 full macOS apps. All were source
research: no downloaded app was built/run and no resource numbers were measured.

| Reference | Useful evidence | Do not import |
|---|---|---|
| Conduck | Textual in real chat; stable view identity; fork has a short-reply selection fix | Fork/tests/math-budget machinery before a spike demonstrates need |
| MarkdownReader | Modern WebPage and public background API | Large scheduler, prewarming or its custom math pipeline |
| Glim | Small shell-ready/latest-buffer/in-place-update model | Editor/image/find machinery or undocumented background KVC |
| Sidekick | Per-message WebKit, height reporting/cache, teardown | Streaming framework, private background KVC, assumed anti-flash guarantee |
| MiaoYan | Separate initial navigation from content mutation; critical HTML background | Whole editor framework or readiness assumptions |
| Marklens | Preserve math source before Markdown; wide-formula layout | Replacement renderer or weak readiness logic |

These are reference patterns, not proof of performance or flawless code. In
particular, don't copy `drawsBackground` KVC as a public macOS API recipe. Retain
our Marked/KaTeX pipeline for the two web candidates. Simple buffering and public
background handling are experiments, not established flash fixes.

Research versions: Textual 0.5.0, optional SwaTex 0.5.0, Marked 18.1.3 and KaTeX
0.19.1. Record actual trial pins; do not silently upgrade or adopt a fork.
Apple WebView/WebPage is available on the project's macOS target.

Useful upstream entry points:
- [Textual](https://github.com/gonzalezreal/textual)
- [Apple WebView](https://developer.apple.com/documentation/webkit/webview-swift.struct)
- [Conduck](https://github.com/GigaDuckAI/conduck)
- [MarkdownReader](https://github.com/davidhoo/MarkdownReader)
- [Glim](https://github.com/yeduk3/Glim)
- [Sidekick](https://github.com/johnbean393/Sidekick)

Detailed reports and exact pinned file citations, when these scratch files exist:
- `.scratch/research/renderer-options/{native-markdown,native-math,webkit-baseline}.md`
- `.scratch/research/macos-app-survey/shortlist.md`
- `.scratch/research/macos-app-survey/conclusions.md`
- `.scratch/research/macos-app-survey/evaluation-{chat,readers,editors}.md`
- `.scratch/research/macos-visual-control.md`

Read relevant source files in full before adapting outside implementation code;
keep license notices for copied substantial code. If scratch research is missing,
this handoff preserves the decision; retrieve only the specific evidence needed,
not the entire survey again.

## Existing project state and first steps after compaction

The production UI slice already exists in the working tree; do not rebuild it.
The owner confirmed Return sends and the content became readable after the
navigation-policy fix, then observed a first-display flash. Its cause remains
untraced. Earlier opaque CSS tests did not establish first-paint correctness.
The fixed guard compares exact absolute URL serialization because direct URL
equality rejected the bundled page. Preserve that boundary/regression if reusing
the existing renderer.

Research is finished. The owner authorized scaffold construction; the shared scaffold now exists at `.scratch/spikes/renderer-comparison/scaffold/` and its Release build passed. Its README records the frozen geometry, sample counts, files and launch commands. It uses a literal-text placeholder, not a Markdown/math renderer. The owner inspected the scaffold using the supplied checklist and accepted it (“LGTM”). This is owner acceptance of the shared shell, not verification of any Markdown/math renderer. Candidate copies now exist and three workers were dispatched: WKWebView (`dd6d3a6e-bc49-49f5-88b4-ae5ba14e85ac`), SwiftUI WebView (`ee2883d9-0b75-4fa6-89e7-c22e5246b2db`), and Textual (`9c607ed7-51e2-4f26-a135-196d116f3349`). Workers compile only; parent coordinates later GUI review and profiling. All were asked for an early implementation outline and a local RESULT.md.
Recheck git status and other active sessions before edits: unrelated tooling and
UI changes may be present. Do not revert, commit or mix them into the spikes.
Production checks passed after the earlier renderer fix, but that is not evidence
for these not-yet-built spikes. Existing project checks still apply if repository
code is later changed; this task adds no new tests/check infrastructure.

On explicit resume:
1. Read this plan; confirm allowed dependency/setup and capture/control steps.
2. Create/build the tiny scaffold and freeze samples/layout/identities.
3. Copy it into three directories and dispatch bounded implementation workers.
4. Monitor early activity; collect runnable outputs and limitations.
5. Compare visually side by side, then profile individually.
6. Write the short comparison and stop for the owner's decision.

Final deliverable: three comparable runnable apps (or honest blocked-candidate
results), minimal launch instructions, and a compact comparison of observed UI,
CPU/GPU/memory, custom code/dependencies, limitations and recommendation.
No automatic adoption, perfection requirement or additional research phase.
