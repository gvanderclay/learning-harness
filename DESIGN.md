---
name: LearningHarness
description: A quiet native macOS reading surface for a tutor-led lesson, its questions and the learner's answers.
colors:
  canvas: "Canvas"
  ink: "CanvasText"
  quiet-label: "GrayText"
  accent: "AccentColor"
  code-surface: "#f2f2f2"
  code-surface-dark: "#292929"
  rule: "#b8b8b8"
  rule-dark: "#707070"
  review-rule: "color-mix(in srgb, CanvasText 24%, Canvas)"
  review-secondary: "#565656"
  review-secondary-dark: "#c0c0c0"
  answer-correct: "#216e3a"
  answer-correct-dark: "#8dda9b"
  answer-incorrect: "#ad292f"
  answer-incorrect-dark: "#ff9b96"
typography:
  body:
    fontFamily: "ui-serif, Georgia, Times New Roman, serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  learner-text:
    fontFamily: "system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  headline:
    fontFamily: "system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 500
  title:
    fontFamily: "system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 500
  label:
    fontFamily: "system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
rounded:
  field: "6px"
  composer: "14px"
  review: "6px"
  answer-row: "4px"
spacing:
  disclosure: "8px"
  field-inset: "10px"
  block: "12px"
  question: "16px"
  composer-bottom: "20px"
  gutter: "28px"
  section: "28px"
  reading-edge: "32px"
components:
  composer-field:
    rounded: "{rounded.composer}"
    padding: "8px 8px 8px 16px"
  code-block:
    backgroundColor: "{colors.code-surface}"
    padding: "8px"
  learner-message:
    rounded: "10px"
    padding: "10px 14px"
    typography: "{typography.learner-text}"
    backgroundColor: "color-mix(in srgb, CanvasText 4%, Canvas)"
    border: "1px solid color-mix(in srgb, CanvasText 12%, Canvas)"
---

# Design System: LearningHarness

## Overview

**Creative North Star: "The Quiet Notebook"**

Calm, plain and studious: the lesson is the only thing with a voice. The app
is a native macOS window built like Apple Notes: one compact toolbar, a
neutral canvas, and the conversation, questions and answers in one
continuous central column. The tutor's text, saved answers and the starting
point read as one document, and the open question sits directly below it
with native fields/actions and the open-choice fragment described below.

Values here come from the code the owner accepted in light and dark
appearance on 2026-11-05 (`docs/decisions.md` §3). Pixel units are points:
CSS pixels in the embedded lesson page equal native points.

Rejected looks: chat bubbles, a card around each native unanswered question,
a tint across the whole window, a required sidebar, and the earlier blue,
purple and sage palettes. Completed exchanges have an approved exception below.

**Key Characteristics:**
- System colours only, following the system appearance, apart from the code
  surface and rules.
- One 980 pt column for history, the open question and the composer.
- Flat lesson prose: no shadows or overflow fades. Completed exchanges may use
  the explicit grouping/boundary exception below.
- Quiet arrival motion only, and none under Reduce Motion (see Motion).
- Native AppKit/SwiftUI controls, with the owner-approved rounded session
  composer and neutral circular Send/Stop described below.

## Completed-answer repair (2026-11-06)

The owner found the existing history hard to recognize after submission and
preferred the supplied LearnHarness sample. This is an approved change to the
earlier blanket no-card/flat-answer direction. The embedded renderer is now
implemented and inspected with synthetic production-WebKit captures in both
appearances at 480/980 pt. The owner subsequently accepted the broader
presentation (“for now I think it's good”), requesting only the option-row
alignment follow-up. Further unspecified visual refinements are deferred.
See [the repair plan](docs/learning-ui-repair-plan.md) and decisions §13.

- Treat each completed question/answer as a recognizable group, with modest
  boundaries permitted. Keep lesson prose and native unanswered controls quiet.
- Show the retained alternatives, selection and authoritative correctness
  together. A text/mark verdict must work without color; any status color must
  also work in both system appearances.
- Make answer and thinking ownership legible rather than disabled-looking.
  Confidence remains subordinate; explanations remain behind Why.
- Preserve ungraded/Other, skipped, recall and both thinking-channel semantics.
  No fabricated grade, key reveal on skip or premature pending-answer disclosure.
- Keep the current native shell, reading width, typography scale and recovery
  behavior. This does not authorize copying the entire dark web UI or introducing
  a sidebar, chat bubbles, shadows or a second renderer.

The component/tokens below include that inspected repair. This is a native
adaptation of the reference structure, not a claim of pixel fidelity to
LearnHarness or acceptance of the rebuilt app window.

## Colors

The palette is the system's, so light and dark come free and match native
controls.

### Primary
- **System accent** (AccentColor): retained for the native prominent Retry
  start recovery action. Open-question Submit and entry Send use neutral ink,
  following the owner-approved round-2 brief (2026-11-12). Native radio,
  slider controls receive an ink tint. Open-choice real inputs use the explicit
  ink glyph styling below so selected states stay visible in inactive windows.

### Neutral
- **Canvas** (Canvas; natively the text background colour): the whole
  window and the lesson page.
- **Ink** (CanvasText; natively the primary label colour): all reading text.
- **Quiet label** (GrayText; natively `.secondary`): toolbar phase and composer
  status. Ordinary message authorship is conveyed accessibly, not with repeated
  visible "You"/"Tutor" labels.
- **Review labels** (#565656 / #c0c0c0): saved question kind, confidence
  and option-state captions; deliberately legible rather than disabled-looking.
  Thinking labels use CanvasText and medium weight.
- **Review rule** (24% CanvasText mixed into Canvas): completed-exchange
  boundaries, neutral option rows and thinking rails.
- **Answer status** (green #216e3a / #8dda9b, red #ad292f / #ff9b96):
  correct/incorrect chips, option marks and borders; selected graded rows use
  an 8% status-color mix into Canvas. Always pair color with text and an inert
  SVG check/cross. Ungraded selections use a neutral border, dot and Selected.
  Never infer an overall grade from option position or row color.
- **Code surface**: background of code blocks; the dark value applies under
  `prefers-color-scheme: dark`.
- **Rule**: table borders and the blockquote marker; dark value likewise.
- **Quiet fill** (SwiftUI `.quaternary`): the collapsed check's hover fill.
  The session composer instead uses canvas / a 5% ink dark mix, as specified below.
- **Error** (system red): native error labels with a warning symbol. Saved
  incorrect answers use the separate answer-status tokens above.

**The No Forced Appearance Rule.** Never set `preferredColorScheme` or
`NSAppearance`. The page declares `color-scheme: light dark` before any
stylesheet and pairs `Canvas` with `CanvasText`; every new colour needs a
dark value.

## Typography

**Body Font:** New York (`ui-serif`) for tutor-authored lesson text, with
Georgia, Times New Roman and generic serif fallbacks. This is the owner's
font B choice (`docs/decisions.md` §14); the approved sizes and spacing stay
unchanged. Native SwiftUI controls keep the default system font.

**Character:** serif reading text with system sans headings and interface
labels; hierarchy still comes from size and medium weight. Key idea text,
question stems, details, explanations and table cells use the reading serif
(including rich fragments inside native cards). What the learner answers with
is system sans: tutor-authored options and their descriptions, live and in
the answered card, like the native "I don't know", Other, buttons and fields
(owner, 2026-11-08, `docs/decisions.md` §16). Repeated correct-answer option
labels in Why keep that same sans; the explanation prose stays serif. Code and
maths inside an option keep their own faces. Tables keep one
face across header and body cells, with the existing header weight and tabular
numerals for comparing numeric values.

Learner messages, typed answers, Other and saved thinking use the `learner-text`
token (system sans, `system-ui, sans-serif`). It matches the native typing fields
and distinguishes the learner's voice from the tutor's lesson. “Renders as typed” still means
literal text, with the existing path-chip exception and italic saved thinking.
All headings, the Key idea label, authorship/review/thinking labels, file-read
labels, disclosure controls and path chips remain system sans. Code stays
monospace; KaTeX and diagrams retain their own fonts. The reading face uses
installed fonts, with no added font files.

### Hierarchy
- **Headline** (system sans, 500, 22px): section headings in the page, such as "Your
  starting point".
- **Title** (500, 16px): system sans for "Your answer" and assessment
  strand names; serif for saved question stems. Correctness is a 14 px chip
  attached to the answer heading, not a detached title.
- **Body** (400, 16px, 1.5 / 24px): serif lesson prose and question stems;
  system sans for tutor-authored options, typed learner answers and the
  "I don't know" row (16 pt), so every row in a choice list shares one
  face. Answered-card option descriptions keep their 14 px label size.
- **Label** (400, 14px, review-secondary colour): disclosures, process rows and
  field labels. Review later is a subordinate 13px neutral text button.
  Natively, slider stop numbers use `.caption`.
- **Key idea** (serif, 500, 18px, 1.45): a tutor's `> [!IMPORTANT]` callout, under a
  14 px medium "Key idea" label in the review-label colour with a 32 px rule.
  No box, fill or colour; size and weight carry the emphasis.

**The Reading Size Rule.** Lesson prose stays at 16 pt. Don't drop it to
the 13 pt macOS control size.

## Layout

One centred column, at most 980 pt wide, shrinking with the window. The
reading surface, the open question block and the composer share that width
and the 28 pt side gutter. There is no second, narrower width for prose.

- The reading surface has 32 pt above and below its content.
- Sections in the page are 28 pt apart; blocks inside a section are 12 pt
  apart; disclosure content sits 8 pt below its summary.
- The open question is 28 pt below the page, with 16 pt between its parts.
- The composer is pinned below the scroll view: 12 pt above, 20 pt below.
  Its card contains the field and action with a 10 pt gap, 16 pt leading inset,
  8 pt trailing/vertical insets. Jump to latest floats 4 pt above the reader's
  bottom edge, above the status/queue/composer stack, without changing layout.
- Wide tables, code, display maths and diagrams scroll sideways inside
  their own block; the page never scrolls sideways.

## Elevation & Depth

Ordinary lesson prose stays flat: no shadows, materials or overflow fades.
Completed exchanges have the approved grouping/boundary exception above.
Elsewhere, separation comes from spacing, the quiet label colour and the toolbar.
The owner-approved composer and Jump to latest capsule are the only new shell
elevation exception: a 1 pt border with two soft black shadows (light: 6%,
radius 1/y 1 and 7%, radius 10/y 6; dark: 30%, radius 1/y 1 and 35%,
radius 12/y 8). Lesson prose still has no shadow.

**The Flat Page Rule.** For ordinary lesson prose, add space or a quiet label
before any border or fill. Completed exchanges use the approved grouping
exception above; do not keep their ownership/result cues faint merely for flatness.

## Motion

Content motion says only "this just arrived". It never decorates, bounces or
choreographs, and it never moves what the reader is already reading (decisions §14).

- **Keyboard page navigation:** ⌘↑ and ⌘↓ ease out to the corresponding page
  edge in 240 ms regardless of distance. A trackpad or wheel scroll interrupts
  the glide. Reduce Motion jumps immediately. This is an explicit navigation
  gesture, not an animation for streaming content or a replacement for text editing.

- **Native parts** (`Motion.swift`, `.quietArrival()`): the open question,
  the revealed check, a new composer status ("Writing a question…"), an error
  and the returning message field fade in with a 4 pt rise on the system's
  `.smooth` curve, 200 ms. The animation rides the insertion alone, so no
  surrounding layout animates. The open/revealed question stays mounted at
  zero opacity until its stem, details and whole-choice fragment finish rendering
  and measuring; then the whole question arrives together. A one-second fallback
  releases it even if a fragment fails. Waiting does not change layout or scroll
  following; Reduce Motion reveals ready content instantly. During this bounded
  hold the card is disabled, not hit-testable and hidden from accessibility;
  keystrokes typed before it appears are not captured.
- **Parts leave at once.** A removal transition would keep the leaving view in
  the layout while it fades, so the column would shrink later than the scroll
  follow policy expects (decisions §2). After an authoritative answer or skip,
  keep the submitted native question, disabled with its pending spinner, at its
  existing size until the review has rendered, loaded its fonts and measured.
  Publish the replacement page height and remove the native question in the same
  layout update; only then start the review's existing 200 ms page fade. This is
  a readiness handoff, not an exit animation or cross-fade. A two-second fallback
  releases the native card if page rendering fails. Reduce Motion swaps instantly;
  the next question still uses its own fragment-readiness arrival gate.
- **Lesson page:** a section appended to a page already showing this
  conversation (a new reply, your message, an answer review) fades in over
  200 ms with a decelerating curve. Opacity only: no height, layout or
  transform, because the follow policy measures section and anchor geometry.
  Saved history, a reopened session and a section that replaces removed
  content (a streamed reply saved under a new identity) appear without
  motion. Streaming growth never fades or moves individual words.
- **Steady tutor streaming** (Paseo `cc16ac6`, `packages/app/src/agent-stream/text-reveal.ts`
  19–63, 73–167, 174–239): only appended growth of an in-flight reply is paced,
  with a 150 ms backlog horizon, at most 60 Hz and a 250 ms elapsed clamp;
  each step is `ceil(backlog × elapsed / 150)`, minimum one UTF-16 position.
  Painted cuts are grapheme-safe; incomplete surrogate/joiner/flag tails wait.
  First sight, saved/reopened history, replacements and completed replies render
  whole immediately. Reduce Motion and hidden pages use plain append. Each
  height-changing reveal frame reports current geometry to native; ResizeObserver
  remains for asynchronous reflow. Native alone owns follow intent.
- **Process rows** (Hermes `273fb85`, `apps/desktop/src/lib/use-enter-animation.ts`
  60–109): one transform-only 6 pt → 0 rise, 180 ms,
  `cubic-bezier(0.16,1,0.3,1)`, on arrival only. It runs on the inner row,
  not the measured summary/section, and does not add the section opacity fade.
  Count updates and saved history never replay it.
- **Disclosure chevrons:** 90° rotation, 160 ms on that same decelerating curve.
  The content opens/closes at once without height animation; the clicked summary
  is the explicit native hold anchor on both open and close.
- **Reduce Motion** turns all of it off: native transitions become identity
  under `accessibilityReduceMotion`; in the page, the only animation rule sits
  inside `@media (prefers-reduced-motion: no-preference)`, and a section is
  marked to fade only while motion is allowed and the page is visible. A
  preference or visibility change, or a fallback just past the fade, ends every
  pending mark, so text already read never fades in later.
- **Working line:** a 6 pt secondary dot beats opacity 1 → .35 → 1 over
  400 ms once every 5 s (ease-in-out), beside the most specific known status.
  Its 14 pt text has a restrained 1.8 s linear shimmer; no invented progress.
  Reduce Motion uses plain static text and dot, with no animation timeline.
- **Jump to latest:** insertion is opacity + 5 pt rise + scale 1.06 → 1,
  200 ms cubic-bezier(.22,1,.36,1); removal is opacity only, 180 ms ease-in.
  Both are identity under Reduce Motion. The overlay never changes scroll geometry.
- **Composer focus:** only the border darkens, over 200 ms ease-in-out;
  instantaneous under Reduce Motion.
- No scroll animation: follow corrections and explicit Jump stay immediate and unanimated.

## Shapes

Square lesson blocks by default. Completed review groups and ordinary fields
use 6 pt corners; learner message strips use 10 pt; the session composer uses
14 pt and Jump to latest a capsule. Open-question fields use 10 pt corners,
choice outlines 8 pt, and Submit/Skip use capsules. Static answered option rows
and verdict chips use 4 pt. Other native controls keep their system shapes. Blockquotes use a 3 pt
left rule with 12 pt indent; tables use 1 pt rules. No full-window tint;
shadows are limited to the shell exception above.

## Components

### Settings
- Standard native **Models** (`cpu`), **Files** (`folder`) and **Shortcuts** (`keyboard`) tabs. Files retains the existing allowed-folders and PDF-model content and sizing. Shortcuts can be used without a backend.
- **Shortcuts** follows the [accepted second mockup](docs/design/keyboard-shortcuts/v2/README.md): Toggle Sidebar first, current key equivalents aligned to the right, field scope below lesson commands. One expanded row previews the proposed keys while keeping the existing binding visible. **Use Shortcut** confirms; a named conflict blocks assignment. Clear and Restore Default affect only the selected binding. No pane-wide Save, global hotkeys, search, or editor for standard macOS navigation.
- Models uses the native grouped Form at 420–520 pt wide with a 620 pt scrolling viewport; task sections come first, then Show all models, then Providers. Tutor and Question checker fit on the first screen. Native light/dark colours and controls need no new tokens or custom spacing.
- Each task has model and thinking pickers; inherited auxiliary thinking is disabled and says Same as tutor. Provider groups keep unavailable choices disabled and current choices visible. Billing is subordinate footer text; errors pair system red with a warning symbol.
- Mistral uses a compact SecureField with hidden visible label (accessible name Mistral API key), Paste API key prompt and adjacent Save; confirmed storage becomes Key saved + Remove. Keys are never displayed again.
- Native inspection on 2026-11-14 found the initial fixed-height-to-content pane grew to 982 pt and exceeded the display. The coordinator revised the brief to native scrolling; the inspected bounded window is 520 × 708 pt including its toolbar, with the 620 pt viewport. See [the brief](docs/design/model-settings.md) and decision §46. This records implementer inspection, not a separate owner visual-acceptance claim.

### Toolbar
- One compact unified native toolbar (`.unifiedCompact`) shows the saved goal
  as title (one line, at most 80 characters) and a quiet phase · current-position
  subtitle, omitting the position when unknown. The reader has a hard top edge
  and clips to its bounds; the toolbar has an opaque system-canvas background.
  A one-physical-pixel system-separator-colour line spans the top of the detail
  reading area in both appearances. It overlays the safe-area top edge without
  changing the scroll view’s native toolbar inset. It does not cross the sidebar: a window-wide
  `titlebarSeparatorStyle` would put the edge in the wrong place. The hard
  scroll-edge effect alone is an opaque boundary, not a persistent hairline.
- Review and available Practice actions show names and symbols. The chooser
  shows **Lab**, with **Use a lab** as help and accessible name; an associated
  lab still shows **Lab: name** (Live practice in practice).
  The named More ("…") menu hides its dropdown indicator and contains Reconnect
  and Development controls, which opens the existing popover. Abort is not a toolbar item: Stop lives in the
  composer and retains the existing ⌘. command and running gate.
- The start-screen window title is **Learning Harness**. New windows default
  to 1036 × 800 pt, fitting the 980 pt column and 28 pt gutters; the existing
  480 × 420 pt minimum preserves narrow-window reading. The WindowGroup keeps
  SwiftUI's defaults: automatic scene restoration owns size and position across
  launches, and automatic resizing uses the content minimum. These behaviours
  predate the premium pass; the wider default size is new.
- The premium pass (decisions §14) adds only standard shortcuts: **New Learning**
  (⌘N) opens another learning window; **Stop** (⌘.) calls Abort while running;
  **Settings** keeps ⌘,. **Continue Stopped Reply** has no shortcut and shares
  the existing Continue gate. Session commands follow the focused scene, publishing
  enablement values when state changes and using the buttons' tracked task owner.
- Help offers **How the tutor works** in a separate native window, using the
  entry disclosure's exact text. A reusable, nonmodal help window keeps the
  lesson available while explaining it; no empty Help Book command is shown.

### Conversation page
- One persistent web page holding all history. Tutor prose stays unboxed,
  without repeated visible authorship labels. Learner messages use a full-width
  strip: 1 pt 12%-ink hairline, 4%-ink fill light / 6% dark, 10 pt radius and
  10/14 pt padding; literal 16 pt system sans as typed. Message groups have
  accessible "Your message"/"Tutor message" authorship. Streaming and saved tutor
  prose share their message identity; unchanged Markdown blocks/diagrams keep
  their DOM nodes.
- Empty/whitespace-only successful tutor prose and whitespace-only progress
  create no section. This fixes the empty trailing author label at its projection
  source; failed empty replies retain their recovery marker.
- File and web reads share the existing folder-icon disclosure row, 14 pt
  review-secondary. Files only: "Looked through your files · N steps"; web only:
  "Looked on the web · N steps"; both: "Looked through your files and the web · N
  steps" (singular "step" for one). Each step keeps its saved target label inside:
  web searches say "Searched the web for “<query>”"; fetched pages say "Read <page
  title>", falling back to the host when untitled. A single fetched page keeps
  that title on the row, just as a single PDF reader keeps "PDF reader result for
  <filename> in <folder>". Long labels truncate in the middle, retaining full help
  and accessible names. Count growth preserves the open disclosure, output nodes
  and Show all state. Deliveries stay verbatim plain text, not rendered Markdown,
  with the unchanged 16 rem cap and per-step Show all / Show less. The working
  line says "Searching the web…" during search, "Reading a web page…" during
  fetch, and "Reading your files…" for read/PDF. Native-window visual acceptance
  of these web rows remains pending; offline checks are not a running-app review.
- **Outside reading in a course lesson** (ticket 06). A course lesson's material
  is handed over with the lesson, so anything the tutor read with a tool came from
  outside it. Each saved read group in such a conversation carries one quiet 14 pt
  review-secondary line, **Outside this lesson's material**, directly under its
  folder-icon row and above the tutor's prose. It is a label, not a badge, border
  or fill. Typed-goal sessions keep their unchanged rows. Checked offscreen at
  1036 and 480 pt in both appearances (`outside-reading-*.png`); the line is
  absent unless the session snapshot carries `lesson`.
- **Review later** is a 13 pt review-secondary text button with a 14 pt bookmark,
  6 pt corners and a 6%-ink hover fill, not a web-blue link.
- An empty interrupted tutor reply is one quiet “Reply didn't finish” history marker;
  a partial reply keeps its prose and “Incomplete reply” label.
- A completed question is one 1 pt bordered group with 16 pt padding (12 pt
  below 540 pt page width). Its kind distinguishes Probe, Recall, Prediction,
  Check or Question; the question and details precede the answer.
- "Your answer" carries the saved verdict chip. Retain every option in backend
  order with 6 pt between rows. Mark selected-correct, selected-incorrect and
  correct-but-unselected separately. Do not make static rows look disabled.
  Marks are centered in one body-line-height box at the top of the option;
  wide-row captions align to that same first line, not the full wrapped row.
  On narrow pages, Selected/Correct answer captions move below the option text.
- Confidence is a subordinate saved label. Both thinking channels stay visible
  with clear ownership: reading thoughts precede the answer; answer thoughts
  follow it. Saved thinking is italic at full ink with a quiet 3 pt left rail
  and 14 pt inset, without a top rule; it never starts collapsed.
- Learner messages, typed answers, Other and saved thinking render as typed.
  Complete backtick-wrapped rooted file paths become inert inline chips with a
  file/folder icon, truncated basename and full path on hover. Bare and relative
  paths, other inline code, Markdown and math remain literal text; chips never
  open files. Use the code surface, neutral review rule, 14 px type and 4 pt
  corners, following LearnHarness `PathText` and `FilePathChip`. Chip labels
  align to the surrounding text baseline and fit within its 24 px line height.
- Ungraded/Other and recall have no client grade. Other is a selected row.
  A skipped exchange shows no key/explanation.
- "Why", "Tutor's committed answer", earlier maps, material and assessment
  details use 14 pt review-secondary HTML disclosures, closed by default, with
  a small rotating chevron. Summary retains button semantics and aria-expanded.
  No content-height animation. Diagram expand buttons remain labelled controls.
- Mermaid uses its supported base theme with resolved system Canvas fills,
  CanvasText labels, review-rule borders and review-secondary edges in both
  appearances. No default purple, gradients or shadows.
- An incomplete/pending diagram uses a quiet Drawing diagram… state, never visible
  source as loading UI. Rendered content stays until a replacement settles;
  actual failure explains why source is shown. The SVG cache is bounded and
  theme-specific; cached copies get distinct local IDs/references.

### Diagram focus
- Rendered map and lesson Mermaid diagrams add one small, always discoverable
  corner button labelled **Expand diagram**. It overlays the existing diagram;
  the inline SVG, layout and reading scroll policy stay unchanged. Pending and
  failed diagrams have no expand button.
- Expand opens a native document sheet titled **Diagram**, using the clicked
  SVG and system canvas. One temporary web view owns only this focus view; the
  persistent conversation page stays in place. The sheet fits within its parent
  content layout area with a 16 pt margin per edge and no fixed size cap, and
  can resize (minimum content 360 × 240 pt).
- Start centered at fit, with 16 pt fit breathing room and a maximum initial
  scale of 1.5×. Fit is the zoom floor; zoom stops at 4×. Drag pans above fit;
  wheel zooms around the cursor and pinch uses the same bounds. Native **Zoom
  out**, **Fit diagram to view**, **Zoom in** and **Close** buttons
  have accessible names. The quiet hint is “Drag to pan · scroll to zoom”.
- Close or Escape dismisses the sheet and returns to the existing reader.
  Native sheet dismissal replaces upstream’s backdrop dismissal; there is no
  in-page backdrop or extra lesson chrome. Earlier maps expand their own saved
  rendering. Resizing keeps an adjusted view unless the fit floor overtakes it.
- Zoom transforms ease out over 180 ms, following LearnHarness. Initial fit and
  dragging are immediate; Reduce Motion removes the transition.
- Known limit: a focus view retains the colors of the appearance in which it
  opened. After changing appearance, close and expand again to refresh them.

### Open question
- No enclosing card: stem/details keep their read-only rich fragments; the entire
  open choice list (options, I don't know and Other's inline field) uses one
  interactive WKWebView fragment. Confidence, thinking, typed answer and actions
  stay native. The saved-answer renderer is unchanged.
- Choices remain full-width outlined rows with 8 pt corners, 1 pt 14%-ink borders,
  9 pt vertical / 14 pt horizontal outer insets, a 16 pt glyph column and 9 pt
  glyph-to-label gap. Rows have a 6 pt gap; I don't know has 4 pt extra above.
  Hover uses a 4%-ink fill; selection uses 5%-ink fill and a 55%-ink border.
  Whole-row trailing space activates the real input exactly once; Other's field
  edits without toggling it off. Rich labels and descriptions stay 16 pt system
  sans / 24 pt line-height, with a 4 pt title-to-description gap.
- Real HTML radios (one group) and checkboxes retain browser selection and
  keyboard semantics. Their glyphs align in the first 24 pt line box, not the
  full wrapped label; Other's glyph is centered on its one-line field. The owner
  approved CSS appearance on these inputs after inactive WebKit native checked
  fills hid the outer ring/box: 16 pt ink ring with an 8 pt checked dot; a 4 pt
  corner box with an ink tick; 1.5 pt strokes. A 2 pt ink focus outline with
  3 pt offset uses :focus-visible for keyboard input; inactive windows do not
  manufacture an active focus ring.
- Probes keep I don't know as a radio in either mode, using resolved native
  secondary text (not WebKit's disabled GrayText). Choosing it clears options
  and omits confidence. Ask keeps Other's inline single-line field and
  "Type your own answer…" placeholder. Typing selects it; all existing Return
  chords submit only when native canSubmit allows it, not during IME composition.
  Tab goes on to native confidence or Your thinking in visual order.
- Native QuestionCard remains authoritative. Draft updates patch checked,
  disabled and value properties without replacing the DOM or equal text values.
  Card/navigation generation and input revision reject stale events. All answer
  submission paths freeze/read the latest DOM input before forming the native
  answer; reload and sibling/card switches restore only their native drafts.
  One choices-ready token replaces the per-option arrival tokens. The existing
  1 s ReadyQuestionArrival fallback remains: slow WebKit can briefly show an
  empty list before it fills in (previously native glyphs could show blank labels).
- **Your thinking** is a persistent field label in the label style, above its
  field ("Why this answer? Whatever comes to mind."), never called optional.
  It starts at three lines for predictions and checks and one line otherwise.
- Recall and text-only ask questions put **Your answer** above their field in
  the same label style ("Type your answer…"), so ownership survives typing.
  **Thinking while reading** uses it too.
- Confidence is a six-stop, ink-tinted native slider at most 280 pt wide,
  with stop numbers below. Its 14 pt secondary label and medium ink value share
  a baseline above it.
- Your answer / Your thinking grow vertically in composer-family fields:
  10 pt corners, 9/14 pt padding, 16 pt system text, canvas light / 5%-ink dark
  fill, 1 pt 16%/18%-ink border (32% on focus), no shadow. Focus eases over
  200 ms, instantaneous under Reduce Motion. Existing one-/three-line minima stay;
  Thinking while reading and the collapsed teaching-check invitation are unchanged.
- Submit answer is a 30 pt ink capsule with canvas 14 pt medium text and
  14 pt horizontal padding. Disabled paint composites at 25% once. Skip
  question is a quiet 14 pt secondary button with a 6%-ink capsule hover fill,
  not a link. The pending spinner and every gate stay. No general Return
  hint is shown. Return submits from Your answer / Your thinking only when the
  card can submit; Shift-Return inserts a newline, and ⌘/Ctrl-Return also submits.
  Other retains its single-line Return submission.
- Verification boundary: production WebKit/native offscreen tests cover geometry,
  actual selected/unselected input ink, native draft semantics, keyboard events, snapshot ordering and
  in-place updates. The non-key host's native confidence proxy ignores synthetic
  Tab; backward AppKit traversal is tested instead. Owner hand-check of Shift-Tab
  from confidence back into the list and Tab's focus ring in an active window
  remain separate, as do physical pointer
  hover/trackpad and VoiceOver. See decisions §51 and the implementation report.
- A teaching check waits collapsed below **Thinking while reading**: **Check
  your understanding** in medium weight, a one-line truncated teaser of the
  question in the quiet colour, a leading play icon in a 15% ink disc, and Open
  with a chevron beside the title, all in ordinary ink. The title, Open and
  teaser use the 14 pt label rung; the title and Open have medium weight and
  share a baseline. The disc stays on the revealed question's leading edge,
  with the hover fill extending 8 pt into the gutter. The whole row is one
  native borderless button named “Check your understanding”, with the teaser
  as its accessibility value and a quiet semantic hover fill. This copies
  upstream's monochrome affordance (`components/question-dock.tsx` 217–227;
  `app/globals.css` 36–41, 74–79), under the owner's polish pass (decisions §14).
  Return in the reading field opens it; Shift-Return adds a line.

### Live practice

The toolbar's **Practice** action is available from ready learning sessions with a saved plan. Practice is a separate saved session, using the same central column and native composer. Its statement-only **Problem** and **Concluded · outcome** groups reuse the reader's modest review boundary; the latter shows the verdict and original **Model solution** openly, with subordinate Metadata disclosure. Mode/target labels stay absent until conclusion.

An active problem labels the existing composer **Your thinking**, with **Submit thinking**; hints remain tutor prose and do not remove the problem. In the pause, ordinary questions stay possible and a native **Next problem** button is the explicit move-on signal. No floating web dock, second renderer, modal, extra hint/answer lanes or new keyboard dismissal. Status, command uncertainty and stopped-reply controls keep their existing positions and gates. Native controls/system appearance and the 980 pt column stay unchanged.

This is a bounded implementation of the owner-assigned copied card behavior (decisions §36), checked through the production offscreen reader. Live-window, light/dark and keyboard/trackpad acceptance remain owner-assisted; it is not a new visually accepted redesign.

### Composer
- One rounded session-composer card (14 pt) holds the growing, plain 16 pt
  system text field and a 28 pt circular neutral Send. The card is canvas in
  light appearance and a 5% ink mix in dark, with a 1 pt 16%/18% ink border
  (32% on focus) and the two-layer shadow above. The send disc is ink with a
  canvas arrow. The disc and glyph composite together at 25% opacity when
  disabled, without the plain button style’s additional disabled dimming; the
  grey disc and contrasting arrow remain visible in light and dark.
- While running with an empty/whitespace-only draft, the circle becomes Stop
  (10 pt filled rounded square, 2.5 pt radius) and calls the existing Abort.
  Typing restores Send and queues through the existing steering path. Active
  practice keeps the named Submit thinking action for text and Stop when empty;
  the paused Next problem action and its gate are unchanged.
  Return sends only text; it never stops. Shift-Return inserts a newline.
- While any question is unresolved, the field and Send are hidden: the open
  question is the only input. They return after an authoritative answer or skip.
- Status appears once above the field: **Writing a question…** for a known
  question call; **Reading a web page…** while a live `web_fetch` awaits delivery;
  **Searching the web…** for `web_search`; **Reading your files…** for `read` or
  `pdf`. Mixed active reads use fetch > search > files precedence, falling back
  as calls finish, including failures. **Writing the next step…** while nonblank
  assistant text streams; otherwise **Working…** during a run. `SessionState` tracks live
  tool-start occurrences; `tool_call_end` clears exactly the matching occurrence.
  Completion result IDs prevent a later saved delivery from finishing a sibling
  twice. Saved source deliveries still clear by tool kind as a legacy fallback,
  with repeated starts/deliveries deduplicated. Saved history never starts a status.
  Reconnect replaces transient state and replays only still-outstanding live starts;
  their subsequent completions clear normally. Unknown/duplicate completions do
  not finish other work.
  Text or any non-read tool start, run end/recovery, errors, Abort, disconnect,
  close and reopen clear read activity. A tool start also ends text-stream
  status, even if that message still has partial prose. Connecting and
  Disconnected keep their existing rules. The line stays at
  the 14 pt quiet label rung. Only live work receives the dot/shimmer described
  above. The placeholder says why sending is unavailable. Native-window visual
  acceptance of the web working lines remains pending.
- Jump to latest appears only when the existing reading policy has suspended
  following and newer content arrived or the tutor is running. It is a centred
  28 pt capsule with a down arrow and 13 pt name, composer fill/border/shadow.
  Pressing it issues a single immediate bottom correction and resumes normal
  following; no new scroll model or persistent bottom binding is introduced.
  Disclosure holds can suspend following even from the bottom, keeping the
  clicked row in place; a held position still at bottom continues following.
- While a session opens (first open, Reconnect, or the reopen after a
  command), the status and placeholder say “Connecting…”, but only after
  half a second, so a quick open shows nothing. “Disconnected” is only for a
  connection that dropped or an open that failed.
- After Abort, the disabled field says “Continue the stopped reply first”.
  While disconnected, “Reconnect to continue” takes precedence.

### Lab chooser
- Keep the explanation and any availability note above the catalog. The catalog
  scrolls within a maximum 360 pt height, shrinking for short lists; each lab
  retains its goal text and explicit “Use this lab” action.
- An empty catalog uses a native “No labs available” state, explaining that
  learning can continue without a lab and labs can be added to the course folder.

### Allowed folders
- An empty list says “No folders allowed”, explains that no reference-folder
  access is granted, and points to the existing Add Folder… action. Keep the
  compact native form and the explanation of read-only access and provider sharing.
- Loading waits half a second before showing native progress; a quick load
  shows no indicator. Initial loads and reloads say “Loading folders…”;
  changes to the saved list say “Updating folders…”.

### Entry
- When there is no saved learning, introduce the goal → questions
  → approved plan → teaching path in two calm lines beside the goal field. Ask
  the learner to type a goal; no carousel, modal or persisted onboarding flag.
  Unavailable records and previously unfinished starts do not count as first
  use. Latch the introduction after loading so Send and its retries keep the
  same copy while the fresh start is in progress. Retire it when another window
  has completed that saved Start.
- A window waiting for another window's Start recovery keeps entry controls
  disabled and uses the existing native progress indicator with **Another window
  is restoring this start…**. A completed Start refreshes the catalog and Resume;
  an ordinary failure offers explicit Retry. Only a cancelled owner hands recovery
  to another window. Closing the window stops waiting and leaves the owner's
  recovery running.
- The start block is centered horizontally within a 720 pt maximum including
  the existing 28 pt gutters, with 12% of the viewport reserved below its
  vertically centered area. It scrolls in short windows. Only entry uses this
  narrower block; lesson prose, questions and session composer retain 980 pt.
  Transient Start recovery is laid below the stable introduction/goal/footer
  without moving the goal while waiting.
- "What do you want to learn?" is 26 pt semibold system. Its 15 pt secondary
  subline is "The tutor clarifies your goal, then asks one question at a time
  to find your starting point. No lab needed." First-use copy keeps its
  existing latch and adds the goal → questions → approved plan → teaching path.
  Saved learning stays in the sidebar: no saved list or Resume card here.
- The goal uses the session composer card (14 pt corners, fill, focus border
  and shadow), at least 92 pt high and growing, with the 28 pt circular Send
  inside. Return sends; Shift-Return inserts a newline. Pending Start hides
  Send, disables editing and shows the named prominent Retry start below.
- Under the field, a 13 pt secondary line says "Reads text files and PDFs in
  folders you allow in Settings." The closed native "How the tutor works"
  disclosure is at the trailing edge, or below on narrow widths; its label/
  chevron stay at the 14 pt rung. The full truthful account is retained.
- Reload learning appears inline only alongside a saved-learning load failure;
  other errors retain Retry and Start recovery. Ordinary reload belongs in
  the shell's Reload Saved Learning menu command (⌘R), not on the page.
- The "How the tutor works" disclosure toggles from the whole label row, including its trailing space, as well as the native
  chevron. The label button keeps its appearance unchanged when hovered or pressed;
  its style returns the label without added effects. Keep the native disclosure
  appearance, closed default, keyboard control and accessible
  expansion state; the label adds no separate focus stop or accessibility control
  (owner, 2026-11-08).
- The sidebar, not the start screen, says where learning is saved: when it has
  no saved learning it shows one quiet line pointing to the goal field. Loading
  shows nothing and unavailable-record warnings stay distinct from empty.
- Loading learning and labs, opening a saved session, and restoring a start use
  a small native progress indicator only after half a second; completion or
  leaving the state cancels it. Entry progress overlays the top reading inset,
  so its appearance never pushes the page down. A fresh Send says “Starting
  your session…”; an existing unfinished start says “Restoring your start…”.
  The existing session “Connecting…” delay stays
  unchanged. “Working…” and “Writing a question…” remain immediate
  feedback after Send or Answer (coordinator clarification, premium pass).
- An idle session with no messages invites the learner to send the first
  message. Connecting, tutor work and recovery keep their existing composer
  feedback; the reading area adds no duplicate status. Its Jump to latest
  overlay reuses the existing follow policy.

### Sidebar
- Saved learning (owner, 2026-11-08; decisions §14). Each window is a native
  two-column `NavigationSplitView`; the detail column is the unchanged entry or
  lesson column (980 pt maximum, 28 pt gutters). The sidebar is **shown by
  default**, hideable with View › Show/Hide Sidebar (default ⌃⌘S, rebindable) and
  the system toolbar toggle, and remembered per window (`@SceneStorage`).
  Sidebar width 200–360 pt (ideal 260); with it shown, the window's minimum is
  the sidebar plus the existing 480 pt content minimum (740 pt at the ideal width,
  measured offscreen 2026-11-08).
- Date sections use each row's updated date and the system calendar/locale:
  **Today**, **Yesterday**, **Previous 7 days**, **Previous 30 days**, then month
  names in the current year and years for older records, newest first.
- A row keeps its existing title in the system sidebar font (two lines,
  tail-truncated). At most one compact 11.5 pt secondary line follows: a decorative
  6 pt neutral dot and **Your answer**, **Reply stopped**, or **Reply failed**.
  Today shows a short trailing elapsed time (such as 1m or 3h), including idle
  rows; older rows show a weekday/date only beside a status. Older idle rows have
  no secondary line. The full title, status and **Updated …** wording remain in
  both help and accessibility. Empty/unavailable messages still wrap. Selection
  remains the unmodified system sidebar selection, grey in an inactive window.
- Choosing a row commits this window's native selection synchronously; opening
  and its loading state proceed asynchronously through Resume's path. A failed
  open clears selection and returns to entry with an explicit error and reselect
  to retry. The previous watch disconnects and its draft is kept; a running turn
  keeps running. Rows are disabled while an open/start is unfinished. Back clears
  selection but keeps rows while the generation-checked catalog refresh runs.
  Foreground reload likewise retains rows during its request. Durable Start
  restoration still uses its original recovery checks. There is no Open Recent menu.
- **Delete…** in a row's context menu targets that row without opening it.
  Right-click is the only session-deletion entry point: ⌫ / Edit › Delete were
  dropped after ⌫ did nothing in the owner's live check (owner, 2026-11-15).
  A system confirmation dialog
  names the full title, explains that conversation, answers and review questions
  are permanently deleted, and offers destructive **Delete** and **Cancel**.
  No Trash or undo. Delete shares the open/unfinished-Start gate. A running turn
  is stopped before removal; deleting the open session returns this window and
  other watching windows to entry with an explicit short notice. The sidebar
  refreshes afterwards (decisions §52).
- **Learning → Reload Saved Learning** (⌘R) uses the existing entry reload in
  the focused window. It is disabled during an open/start or development
  transaction. The entry page offers inline reload only for a failed foreground
  catalog load; Start/open errors and failed background refreshes do not expose it.
- **Courses** (tickets 04 and 06) sits above the date sections, one row per built
  course: the goal in the system sidebar font (two lines, tail-truncated) and one
  11.5 pt secondary line, **N lessons** (singular for one), becoming **N lessons ·
  K in progress** when K is above zero. The section is absent when the list is
  empty. Lessons are not sidebar rows; they open from the course page. Course rows
  use the same unmodified system sidebar selection, grey in an inactive window. The
  full goal and lesson count remain in help and the accessible name. The count
  comes from the course list, so it refreshes when a start completes and on ⌘R,
  not on every page load.
- A course or a saved session is this window's one selection. Choosing a course
  clears the session (a running turn keeps running) and choosing a session clears
  the course; the two are never selected together. A lesson's details are not a
  sidebar selection: the course row stays selected while a lesson shows. A course
  lesson's conversation is not a sidebar row either: the course row stays selected
  while it is open, and **Course** in the toolbar returns to the page.
- A course folder that cannot be listed, or a failed course-list request, shows one
  wrapped secondary line in the Courses section, like an unavailable saved session.
  **Reload Saved Learning** (⌘R) reloads courses too.

### Course page
- One course in the existing 980 pt column, 28 pt gutters and 32 pt vertical
  padding. The goal is the page title at 26 pt semibold, with **N lessons** (and
  **· K in progress**) 6 pt below at 14 pt secondary. Sections are 36 pt apart.
  Polished 2026-11-17 after the owner called the first page bad looking: the
  build report had more weight than the course, and section headings were smaller
  than their own text.
- **Next lesson** is a plain button: the recommended lesson's title at 20 pt medium
  and **Next lesson · N.N · part · milestone** at 14 pt secondary below it.
  The line starts **In progress** for an open attempt. The whole title block
  opens the lesson's details. An open attempt comes first; otherwise use the
  first unstarted, unclaimed lesson in milestone order, then lesson order
  within that milestone. The block is absent when there is no recommendation.
- **Start / Carry On** is the prominent (`.borderedProminent`) large button 14 pt
  below that block, labelled from the available attempt action: **Start** for a
  new attempt, **Carry On** for an open one. It sends one idempotent attempt request and opens
  the returned conversation; a second click never creates a second lesson. It is
  disabled while that request or the open after it is unfinished, and the same
  button appears on the lesson details page. A failed request keeps the page in
  place: the backend's own message appears under the button in system red with a
  warning symbol, and the button reads **Retry**, because repeating it could
  succeed. A refused lesson (422: the lesson exceeds the brief bounds or its
  material cannot be resolved) shows its message with the state's label and a
  disabled button, since no retry can succeed. Checked offscreen at 1036 and 480 pt
  in both appearances (`course-page-start-*`, `course-page-failed-*`).
- **N lessons need another look** is a 17 pt semibold heading directly beneath
  the recommendation, followed by **Finished with gaps** and **Needs review**
  lesson links in milestone path order. An active retake can still be listed
  under its standing; the live attempt remains available as **Carry On** on
  its details page. The full path below still includes these lessons. Review
  links and path rows are individually lazy in a single stack, with distinct
  identities even for the same lesson. A row opens details; it never starts,
  finishes or retakes a lesson.
- **Build report** is the page's last section, after the milestones and **Not
  built**, and starts closed on each visit (owner, 2026-11-17): a native
  disclosure whose whole 14 pt semibold **Build report** label opens it, not only
  the chevron. It is flat (no border or fill), at most 640 pt wide, in 14 pt
  secondary. Open, it reads **Built <long date> from N sources. Cost $X.XX.** (or
  **Cost $X.XX (partial).** when any call had no price), then the non-zero counts
  joined by middle dots: **N lessons failed the check · N units left out · N
  chapters not built · N lessons moved · N gaps**, then a **Failed the check**
  group with **N.N title** and the reason below in secondary, a **Moved** group
  with **N.N title moved after N.N title** and the reason, and a **Gaps** group
  with each gap. A borderless xmark dismiss button sits at the trailing edge of
  the label only while the report is open. Dismissing remembers the
  course id and build date in UserDefaults; **Build Report** in the toolbar's More
  menu clears that record and shows the report again (disabled while it is
  visible). A new build date shows the report again.
- **Milestones** follow in the given order: the name at 17 pt semibold, plus
  a 13 pt tinted **Reached** seal only when every lesson's outcomes have been
  shown in saved evidence. A separate 13 pt secondary line gives **N of M done**
  and the nonzero **with gaps**, **to review** and **marked already known** counts.
  **Active attempts** sit on their own line: a retake can also count toward its
  prior standing. Already Known never counts toward Reached. The milestone's
  sentences follow at 14 pt secondary, then its lessons with dividers.
- An unavailable progress read shows a quiet message, leaves built rows
  navigable and does not substitute zero progress or Not started labels.
  If only claims are unavailable, established standing remains visible; the
  recommendation can still offer Carry On.
- On the selected **course page**, the toolbar's **More** menu holds
  **Reset Course…** and **Delete Course…**, separated from routine commands.
  Neither command is available inside lesson detail or conversation. A fresh
  check precedes the native alert. The title names the action and selected
  course; the message distinguishes permanent progress loss from removal of
  the course itself, and names what stays. **Cancel** is the default and Escape
  dismisses; only the action-specific destructive button submits.
- A compact native status strip above the course scroll area announces checking,
  updating or refreshing. An unconfirmed write hides stale progress from the
  page, accessibility tree and sidebar counts until fresh reads complete, while
  retaining the course scroll view. **Reload Courses** checks state without
  replaying the write; it is not a Retry button. A confirmed Reset keeps the
  page and its scroll position, with the new recommendation and progress.
  A confirmed Delete leaves the course; if an unconfirmed reply is followed by a
  new course version or no course, the app leaves the old route without claiming
  success. It never selects a same-slug replacement as part of recovery.
- **Lesson row** is a plain button with 9 pt vertical padding: a 13 pt
  monospaced-digit number in a 28 pt column, the title at 15 pt, marks, and the
  part name at 13 pt secondary. State marks are 12 pt with distinct symbols and
  labels: **Not started**, **In progress** and **Done** (the latter two tinted),
  **Finished with gaps**, semibold **Needs review**, and **Already known** with
  a bookmark. A test tube marks a lab, a red warning triangle marks a failed
  check, and a turn-down-right arrow marks a lesson moved out of source order.
  At the wide width the marks
  follow the title and the part sits alone at the trailing edge, so part names
  share one edge whatever a row carries; at the 480 pt content minimum (424 pt
  inside the gutters) the part and marks move under the title, aligned with it,
  and the title may wrap to two lines. The row never scrolls
  sideways. The accessible name reads the number, title, part and each mark.
- **Not built** is the final section when the report has unbuilt chapters: **Not
  built** at 17 pt semibold, then **Chapter N · title** at 15 pt with the reason
  below at 14 pt secondary.
- Loading shows a small native progress indicator only after half a second; a
  failed page load shows the message with a Retry button. ⌘R reloads courses with
  saved learning.

### Lesson details
- A full page in the same 980/28 column, with a toolbar **Course** button
  (chevron-left) back to the course page. The course row stays selected in the
  sidebar. The window title is the lesson's title, one line and at most 80
  characters, like a saved goal.
- A failed check shows first, in system red with a warning symbol: **Failed the
  check: <reason>**.
- **Lesson N.N** is 13 pt secondary above the title at 26 pt semibold. The goal is
  a **Goal** section.
- The milestone and part are one 15 pt secondary line, **Milestone · Part**; a
  builder's-own milestone carries the mark beside its name.
- The lesson's state and actions follow that line, before **Outcomes**. The
  **Start / Carry On** button has the same gate, failure message and Retry rule
  as the course page. A
  live attempt with a saved session and revision also shows a secondary bordered
  **Finish Lesson…** beside it. Either button asks for confirmation first: the
  alert says the attempt ends, an open question is left unanswered and a result is
  saved. Confirming sends the exact session and revision the learner saw, disables
  both buttons while in flight, and shows a small spinner in the finish button.
  A busy conflict keeps the same saved intent and offers **Retry**; a stale,
  already-finished or unknown conflict reloads the lesson and requires a fresh
  confirmation, so it is never retried automatically with a newer revision. A
  network failure offers **Retry** with the same intent. **Course** and ordinary
  back never finish. A conflict's plain message stays beside the controls even if
  the reload lands on a different lesson state, so a 409 never becomes a silent
  no-op; the lesson stays on screen. On success the page reads and shows the saved
  result; it does not invent completion from the response alone.
- When an unstarted lesson permits claims, the bordered **Mark as Already Known**
  button sets the learner's mark and removes the lesson from recommendations.
  The marked lesson keeps **Start** and offers **Undo Already Known**. A 14 pt
  secondary line says that the mark does not count toward the milestone.
  An attempt replaces the claim's display; it is not made or finished by claiming.
  After a failed mark or undo, the page rereads the lesson and shows the plain
  error without assuming the write succeeded or replaying it. With unavailable
  progress, lesson material remains readable without mutation controls.
- A finished lesson (including one that needs review) replaces the live control
  with **Take Again…**, a bordered
  confirmation that is disabled while a request or open is unfinished. No path
  starts a retake automatically; only the learner's explicit confirmation creates
  the one immediate successor, and a failed open retries that successor rather
  than creating another. A 409 on Take Again is shown as the backend's plain
  message after the lesson reloads, even when that reload lands on not-started or
  in-progress; the page stays put. A finished lesson whose backend gives no attempt
  id says so quietly instead of offering a broken retake.
- **Attempt result** follows the controls for a finished attempt, as a dated
  heading such as **Done · 18 Nov 2026 at 5:06 PM** or **Finished with gaps · …**.
  The course's current standing is above the controls and never replaces this
  dated verdict. The current lesson can need review even when the dated result
  says Done. The section renders
  the result's own saved outcome texts and statuses, never the current lesson's
  outcomes joined by position; a matching label from another build stays a
  separate result. Gap outcomes keep **No counted answers · Unresolved** or
  **Score … · Pass mark … · Not shown** and their counted/excluded disclosures,
  and the page says **N of M outcomes not shown** without calling them wrong. The
  saved result note names it as an immutable saved snapshot, and a legacy unscored
  result says it was saved before scoring rather than showing invented numbers.
  An optional tutor summary sits behind a closed **Opening assessment** disclosure
  because it comes from saved opening diagnostic feedback, not a fresh
  end-of-lesson judgement. **From teaching** discloses selected saved teaching
  excerpts when present, not a list of everything taught or a guess at a
  misunderstanding. Missing notes make no claim. **Past attempts · N** lists every older sealed summary
  newest first; opening one reads that session's own immutable result, shows no
  Take Again on the row, and leaves the top-level result and its date in place.
  The section also appears on a not-started or in-progress rebuilt lesson when
  the detail carries older sealed summaries, so a rebuild never hides its dated
  history; starting the rebuilt lesson leaves those rows in place. A row never
  leads with a bare attempt number: it shows its finished state and date, and its
  result on open. Attempt numbers restart in a rebuilt chain, so two rows can both
  be attempt 1; the session selects each saved result. The summary carries no build
  marker, so the app does not claim which chain a row came from.
  A result read failure keeps the page usable with the message and **Retry**; a
  sealed lesson with no attempt id says its result is unavailable rather than
  showing a spinner forever.
- Finished-attempt evidence is the immutable result, not the changing formative
  evidence read. The page reads formative evidence only for a live attempt; a
  sealed attempt reads its result, with no formative evidence merged into it.
  The offscreen progress checks include `course-progress-*`,
  `lesson-already-known-*` and `lesson-needs-review-*`; attempt checks include
  `lesson-finish-live-*`, `lesson-finish-conflict-*`,
  `lesson-result-done-*`, `lesson-result-gaps-*`, `result-gap-open-*`,
  `lesson-result-past-*`, `lesson-past-after-rebuild-*`,
  `lesson-past-two-chains-*` and `course-page-finished-*` at 1036 and 480 pt in
  both appearances where the state supports it. They use synthetic, subject-neutral fixtures; they are not a
  running-window or real-attempt acceptance check.
- **Outcomes** is a `.headline` with a bulleted list. When every outcome is the
  builder's own, the mark sits once beside the heading; otherwise each builder
  outcome carries it.
- **Outcome evidence** sits under each outcome, read for the live attempt
  on the lesson details page (and on its own Retry) from the protected attempt read
  (`GET /v1/courses/{course}/lessons/{lesson}/evidence`). The course page never
  reads it, so listing 200 lessons adds no per-lesson requests. A quiet 14 pt secondary line under the heading says the view is
  formative and can change, not a final result or lesson completion. A lesson
  with no attempt, an attempt saved before outcome scoring, an evidence read that
  does not match the lesson's saved outcome texts and numbers, and a failed read
  each say so in their own line; a failed read adds **Retry**, and the lesson,
  its Start/Carry On button and its other sections stay usable. Below each
  outcome, at 14 pt secondary: **Score 0.80 · Pass mark 0.90 · Not shown**
  (score and pass mark labelled so the pair never reads as a fraction, and the
  score named as built only from counted answers by the formative line, then
  Shown / Not shown / Unresolved), or **No counted answers · Not shown** when no
  saved answer counts, never “0.00” and never a wrong answer. The copy never
  promises that one more answer clears an unresolved outcome; unresolved can
  persist after further correct answers.
  A status that is not simply below the mark adds one 14 pt secondary sentence,
  from the backend's reason: no counted answers, needs an own-words answer,
  own-words only before the counted window, or some answers could not be settled.
  Evidence is joined only to the attempt of the lesson on screen, and only when
  the session and the saved outcome texts and numbers match the lesson's active
  attempt. A new build can have its own attempt even under the same course id, so two builds are
  never merged by display index or text.
- **Inspecting evidence** is a native disclosure per outcome, closed by default
  and labelled **N counted answers · M excluded answers**, with the whole label
  clickable as for the build report. Open, **Counted answers** lists each answer's
  correctness, format (Choice / Own words), phase (Opening questions / Teaching)
  and date at 13 pt secondary, then the exact saved question at 15 pt and the
  learner's selected labels or own-words text at 15 pt, all as inert wrapped
  text (no Markdown, links or evaluation); **Excluded answers** lists the
  backend's high-level reason and date only. Both lists are lazy, so hundreds of
  rows realize only what is on screen. Answers the read cannot tie to an outcome
  sit under one more closed disclosure, **Not tied to an outcome · N**. No answer
  keys, explanations used as grading keys, private grading reasons, pending
  questions, checker packets or a lesson-completion state are shown. The
  wording for statuses, reasons and counts lives in `CourseEvidenceText` and is
  covered by `CourseEvidenceTextTests`; the page states are captured offscreen
  at 1036 and 480 pt in both appearances as `lesson-evidence-*`, including 300
  exclusions and an unbroken answer token, and the course page is checked to
  make no evidence request. Those captures use synthetic fixtures; they are not
  a running-window, real-attempt or owner acceptance check.
- **What good looks like** shows the lesson's line, then **Applies: “<milestone
  sentence>”** at 14 pt secondary. When the builder wrote none, one quiet sentence
  says so.
- **Lab** shows Build, Measure, Shows (one outcome per line) and From, then
  Continues as an underlined plain button. A builder's-own lab carries the mark once
  beside the Lab heading. A lesson with no lab shows **No lab: <reason>**.
- **Builds on** lists each earlier lesson as an underlined plain button; **Nothing
  earlier.** when empty.
- **References** lists each reference at 14 pt secondary.
- A moved lesson ends with **Moved after <N.N title>** at 14 pt medium and the
  reason below in secondary.
- **Builder's own** is 12 pt italic secondary, inline after the text it marks. It is
  not a badge, border or fill.

### Running course lesson
- While a course lesson's conversation is open, the sidebar keeps the course row
  selected. The window title is the lesson's title, one line and at most 80
  characters, with the existing quiet phase · position subtitle; the toolbar's
  leading chevron is the **Course** back button (its name and help read Course) and
  returns to the course page, which loads again so its state is current. Leaving
  does not stop a running turn, as for a saved session. The reading column,
  open question and composer are the unchanged session ones.
- The conversation toolbar adds **Finish Lesson** for a course lesson whose
  snapshot has a saved revision. It is disabled while the tutor runs, while a
  course mutation is in flight, or before a revision exists; its confirmation
  repeats the lesson-page warning that an open question is left unanswered. A
  successful finish closes the conversation and opens the lesson details, whose
  **Result** section reads the immutable result. A busy failure offers **Retry**
  with the same saved session and revision; a stale or already-finished conflict
  returns to the details page to read the authoritative state rather than
  resuming the sealed conversation. The ordinary **Course** back button never
  calls finish.
- Inspected in the running app at the tiled window size (1776 × 1114 pt, dark
  appearance) with the fixture course: Start opened the lesson and its first
  question, Course returned to the page showing the lesson in progress and Carry
  On, and Carry On reopened the same conversation. The 1036 × 800 default and
  480 × 420 minimum are covered by offscreen captures in both appearances, because
  the window manager tiles the running window.

### Assessment
- "Your starting point" as a page section: headline, then a short learner-facing
  list. The teacher’s strands and summary remain behind a collapsed “What the
  tutor was given” disclosure, using the lab-spec disclosure style and session-local
  expansion state (owner, 2026-11-08; `docs/decisions.md` §19). Old assessments
  without the learner list retain the original strand titles, text and summary.

## Do's and Don'ts

### Do:
- **Do** use semantic system colours and native controls, retaining their
  behaviour and roles through the explicitly approved neutral composer/question styles.
- **Do** keep lesson surfaces in the 980 pt column with the 28 pt gutter;
  entry alone has the approved 720 pt block.
- **Do** add a dark value with every custom colour in the lesson page.
- **Do** keep saved answers and explanations reachable even when shown
  compactly.

### Don't:
- **Don't** use chat bubbles, enclosing cards around native unanswered questions,
  shadows or full-window tints. Completed exchanges have the approved exception above.
- **Don't** force light or dark appearance.
- **Don't** add a second lesson-content width or let the page scroll sideways.
- **Don't** add scroll fades or overflow shadows.
- **Don't** draw fake titlebars or replace native control semantics to match
  illustrative mockup glyphs. Styling is limited to the approved component rules.
