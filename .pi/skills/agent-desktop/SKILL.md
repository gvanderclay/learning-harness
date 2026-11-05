---
name: agent-desktop
description: Checks the running LearningHarness macOS app's pixels and controls with the agent-desktop CLI, in the background, without disturbing the owner's desktop. Use when taking a screenshot of the app, checking alignment, centering, wrapping or layout in the real window, operating the live app (selecting an answer, submitting, opening Why, scrolling, appending to the scroll preview), or confirming a UI fix in the running app rather than in offscreen tests.
---

# Checking the running app with agent-desktop

## Desktop limits

The owner works on this machine while you check the app, with the AeroSpace
tiling window manager. Use only background actions: agent-desktop's default
headless semantic actions, `snapshot`, `find`, `get`, `is`, `list-windows`
and `screenshot`. Leave out `--headed`, focus changes, pointer and keyboard
input, window resizing or moving, AeroSpace commands and system appearance
changes, because each of them interrupts the owner. When a check needs one of
them, such as a physical label click, a narrow window or light mode, stop and
ask the owner to do that step.

Prefer the offscreen tests for behaviour: `OffscreenReadingTests` and
`LessonContentTests` in `app/Package/Tests` host the real views without a
window. Use the desktop for what only pixels show. For a small routine fix,
such as obvious misalignment, check it here yourself. When the result needs a
judgement about how the UI should look or feel, show the owner the
screenshots and let them decide.

## Steps

1. Load the version-matched guides once per session:
   `mise exec -- agent-desktop skills get desktop`, then
   `mise exec -- agent-desktop skills get platform`. Each prints JSON with
   the guide in `data.content`. They cover refs, waits, delivery and retry
   rules, and this skill does not repeat them. Done when you have read both.
2. Ask the owner to launch the app, since a new window takes the screen:
   `just app-preview question` opens a saved pending question, and
   `just app-preview scroll` opens a long conversation. Done when the owner
   says it is running.
3. Find the window with
   `mise exec -- agent-desktop list-windows --app dev.learningharness.app`.
   The window has taken more than 30 seconds to appear after launch, so an
   empty list means retry, not failure. Done when you have its window ID.
4. Pass `--app dev.learningharness.app --window-id <id>` to every snapshot
   and screenshot. A screenshot without them captures the whole screen,
   including the owner's other windows.
5. Act, then check the effect with a fresh snapshot or `is`/`get`, and the
   pixels with a screenshot. An action that reports success does not prove
   the app changed.
6. Write the result note described under Screenshots. Done when every
   screenshot you cite is named in it.

## Screenshots

- Save each one to `.scratch/tmp/ui-validation/` with a name made of the
  surface, appearance and verified state, for example
  `probe-question-dark-option-selected.png` or
  `scroll-dark-paused-after-append.png`. Generated or UUID names can't be
  told apart later.
- Name the state you confirmed, not the one you intended. In one trial a
  capture named `initial-bottom` turned out not to be at the bottom.
- Look at a screenshot by reading its saved file, so the preview shows its
  descriptive name.
- Beside the screenshots, write a short Markdown note: app commit, window ID
  and bounds, appearance, what each screenshot shows, and what you did not
  check. Captures are at display scale 2 and include the window shadow.

## What we found in this app

- **Development controls popover**: its controls report offscreen, and a
  background click is refused with no override. Use `just app-preview`
  instead of creating sessions from the popover.
- **Appending text**: setting the composer's value does not enable Send. In
  the scroll preview, run `just preview-append` instead. It prints a command
  ID; to retry an uncertain append, pass that ID.
- **Waiting for text**: `--wait-for` with `-i` times out on text, because
  interactive-only snapshots drop it. Without `-i`, the untyped selector
  `':Append 1 08'` matches renderer headings where `'heading:Append 1 08'`
  did not.
- **Why**: it is a WebKit disclosure, exposed as a group with a disclosure
  child labelled Why, not a button. `expand` can report an AXParent read
  error after it worked; take a fresh snapshot before trying again.
- **Scrolling**: background scroll sets the scroll bar value. It is not a
  trackpad gesture and produces no SwiftUI scroll phases, so it says nothing
  about trackpad behaviour, smoothness or momentum. Leave those to the owner.
- **What screenshots miss**: transient flashes, animation and frame timing.
  Report them as unchecked.
