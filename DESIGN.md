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
typography:
  body:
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
    rounded: "{rounded.field}"
    padding: "{spacing.field-inset}"
  code-block:
    backgroundColor: "{colors.code-surface}"
    padding: "8px"
  authorship-label:
    textColor: "{colors.quiet-label}"
    typography: "{typography.label}"
---

# Design System: LearningHarness

## Overview

**Creative North Star: "The Quiet Notebook"**

Calm, plain and studious: the lesson is the only thing with a voice. The app
is a native macOS window built like Apple Notes: one compact toolbar, a
neutral canvas, and the conversation, questions and answers in one
continuous central column. The tutor's text, saved answers and the starting
point read as one document, and the open question sits directly below it
with native controls.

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
- Flat lesson prose: no shadows or fades. Completed exchanges may use the
  explicit grouping/boundary exception below.
- Native AppKit/SwiftUI controls, unrestyled.

## Approved completed-answer repair (2026-11-06; not yet implemented)

The owner found the existing history hard to recognize after submission and
preferred the supplied LearnHarness sample. This is an approved change to the
earlier blanket no-card/flat-answer direction, not proof that the current render
already satisfies it. See [the repair plan](docs/learning-ui-repair-plan.md) and
decisions §13.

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

The descriptions/tokens below document the accepted pre-repair implementation.
This exception governs the next completed-answer pass; update exact component
guidance from its inspected render rather than claiming pixel fidelity now.

## Colors

The palette is the system's, so light and dark come free and match native
controls.

### Primary
- **System accent** (AccentColor): only on the one prominent action, Submit
  answer, via the bordered-prominent button style. Nothing is tinted by hand.

### Neutral
- **Canvas** (Canvas; natively the text background colour): the whole
  window and the lesson page.
- **Ink** (CanvasText; natively the primary label colour): all reading text.
- **Quiet label** (GrayText; natively `.secondary`): authorship labels
  ("You", "Tutor"), "Your thinking", confidence, the toolbar phase and
  status lines in the composer.
- **Code surface**: background of code blocks; the dark value applies under
  `prefers-color-scheme: dark`.
- **Rule**: table borders and the blockquote marker; dark value likewise.
- **Composer fill** (SwiftUI `.quaternary`): the composer field only.
- **Error** (system red): error labels with a warning symbol, nowhere else.

**The No Forced Appearance Rule.** Never set `preferredColorScheme` or
`NSAppearance`. The page declares `color-scheme: light dark` before any
stylesheet and pairs `Canvas` with `CanvasText`; every new colour needs a
dark value.

## Typography

**Body Font:** the system font (system-ui in the lesson page, SwiftUI's
default natively).

**Character:** one family at reading size; hierarchy comes from size and a
medium weight, never bold display type.

### Hierarchy
- **Headline** (500, 22px): section headings in the page, such as "Your
  starting point".
- **Title** (500, 16px): subheadings such as "Correct", "Your answer" and
  assessment strand names.
- **Body** (400, 16px, 1.5): lesson prose, options and answers. Native
  option rows that are plain text ("I don't know", "Other…") use 16 pt to
  match.
- **Label** (400, 14px, quiet label colour): authorship and field labels.
  Natively, slider stop numbers use `.caption`.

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
- The composer is pinned below the scroll view: 12 pt above, 20 pt below,
  12 pt between field and Send.
- Wide tables, code, display maths and diagrams scroll sideways inside
  their own block; the page never scrolls sideways.

## Elevation & Depth

Ordinary lesson prose stays flat: no shadows, materials or overflow fades.
Completed exchanges have the approved grouping/boundary exception above.
Elsewhere, separation comes from spacing, the quiet label colour and the toolbar.

**The Flat Page Rule.** For ordinary lesson prose, add space or a quiet label
before any border or fill. Completed exchanges use the approved grouping
exception above; do not keep their ownership/result cues faint merely for flatness.

## Shapes

Square by default. The only rounded shape the app draws is the composer
field (6 pt). Native controls keep their own system shapes. Blockquotes use
a 3 pt left rule with 12 pt indent; tables use 1 pt rules.

## Components

### Toolbar
- One compact unified toolbar (`.unifiedCompact`) showing the lab slug as
  the title, the phase ("Probe", "Probe complete") in the quiet colour, and
  Reconnect and Abort as icon buttons with help text. Development controls
  are a popover. No inert controls.

### Conversation page
- One persistent web page holding all history. Each turn is a section that
  starts with a quiet authorship label. Answered questions show their
  result in a title, then "Your answer", confidence and "Your thinking".
- "Why" and "Tutor's committed answer" are plain HTML disclosures, the
  page's only interactive elements.

### Open question
- No enclosing card: the question text, then native controls. Single choice
  is a radio group, multiple choice is checkboxes, probes add "I don't
  know", ask questions add "Other…".
- Confidence is a six-stop slider at most 280 pt wide with the value above
  it and stop numbers below.
- Text inputs are rounded-border fields that grow vertically.
- Actions: Submit answer (bordered prominent), Skip question (link style), a
  small spinner while pending.

### Composer
- A plain text field on the quaternary fill (6 pt, 10 pt inset) with an
  icon-only Send. Return sends; Shift-Return inserts a newline.
- Status ("Writing a question…", "Tutor is working…", "Disconnected —
  reconnect to continue.") appears once, in the quiet colour, above the
  field. The placeholder says why sending is unavailable.

### Assessment
- "Your starting point" as a page section: headline, then each strand as a
  title and its text, then the summary.

## Do's and Don'ts

### Do:
- **Do** use semantic system colours and native controls in their default
  styles.
- **Do** keep every new surface in the 980 pt column with the 28 pt gutter.
- **Do** add a dark value with every custom colour in the lesson page.
- **Do** keep saved answers and explanations reachable even when shown
  compactly.

### Don't:
- **Don't** use chat bubbles, enclosing cards around native unanswered questions,
  shadows or full-window tints. Completed exchanges have the approved exception above.
- **Don't** force light or dark appearance.
- **Don't** add a second content width or let the page scroll sideways.
- **Don't** add scroll fades or overflow shadows.
- **Don't** draw fake titlebars or restyle native controls to match a
  mockup.
