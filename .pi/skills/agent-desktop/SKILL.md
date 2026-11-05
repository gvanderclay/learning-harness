---
name: agent-desktop
description: "Checks the running LearningHarness macOS app with the agent-desktop CLI, in the background, without disturbing the owner's desktop. Use when checking or operating the running app: screenshots, layout or alignment in the real window, interacting with its controls, or confirming a UI fix outside the offscreen tests."
---

# Checking the running app with agent-desktop

## Desktop limits

The owner works on this machine while you check the app, with the AeroSpace
tiling window manager. Leave out `--headed`, focus changes, pointer and
keyboard input, window resizing or moving, AeroSpace commands and system
appearance changes, because each of them interrupts the owner. When a check
needs one of them, such as a physical label click, a narrow window or light
mode, ask the owner to do that step.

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
2. Use the app the owner already has running. If none is running, or the
   check needs another prepared state, ask the owner to launch it, since a
   new window takes the screen: `just app-preview question` opens a saved
   pending question, and `just app-preview scroll` opens a long
   conversation. Done when the owner says it is running.
3. Find the window with
   `mise exec -- agent-desktop list-windows --app dev.learningharness.app`.
   In one trial the window was not listed until 30 seconds after the owner
   said the preview was ready, so retry an empty list for up to a minute.
   If it is still empty, ask the owner whether the app is open. Done when
   you have its window ID.
4. Pass `--app dev.learningharness.app --window-id <id>` to every snapshot
   and screenshot, so each one targets this window. A screenshot with no
   selector captures the whole screen, including the owner's other windows.
5. Before operating the development controls popover or the composer,
   appending to the scroll preview, waiting for rendered text, or opening
   Why, read [app-notes.md](app-notes.md). After each action, take a
   screenshot, because layout problems show only in pixels.
6. Finish when each requested check has passed, failed, or is blocked, with
   screenshots as evidence. Look at every screenshot you cite, write the
   result note described under Screenshots, and give the owner its path and
   the outcome. Remove any text you typed into the app and confirm it is
   gone; leave the app and its launcher running.

## Screenshots

- Save each one to `.scratch/tmp/ui-validation/` with a name made of the
  surface, appearance and verified state, for example
  `probe-question-dark-option-selected.png` or
  `scroll-dark-paused-after-append.png`. Generated or UUID names can't be
  told apart later.
- Name the state you confirmed, not the one you intended, because a later
  reader trusts the name.
- Look at a screenshot by reading its saved file, so the preview shows its
  descriptive name.
- Beside the screenshots, write a short Markdown note: app commit, window ID
  and bounds, appearance, what each screenshot shows, and what you did not
  check. Record each capture's pixel size and display scale, and whether it
  includes the window shadow, because screenshot coordinates are not
  accessibility coordinates.

## What these checks cannot show

- Background scrolling sets the scroll bar value. It is not a trackpad
  gesture and can't be assumed to produce SwiftUI scroll phases, so it says
  nothing about trackpad behaviour, smoothness or momentum. Leave those to
  the owner.
- Screenshots miss transient flashes, animation and frame timing. Report
  them as unchecked.
