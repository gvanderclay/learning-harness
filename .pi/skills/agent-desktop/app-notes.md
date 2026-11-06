# Notes on this app's controls

Observed with agent-desktop 1.2.0 on 2026-11-05. Each note describes the UI
at that time. When you see different behaviour, update the note with what
you observed, the agent-desktop version and the date, or delete it.

- **Development controls popover**: its controls report offscreen, and a
  background click is refused with no override. Ask the owner to open a
  prepared state with `just app-preview` instead of creating sessions from
  the popover.
- **Appending text**: setting the composer's value does not enable Send. In
  the scroll preview, run `just preview-append` instead. It prints a command
  ID; to retry an uncertain append, pass that ID.
- **Waiting for rendered text**: leave out `-i`, because interactive-only
  snapshots drop headings and static text. With `-i` removed, the untyped
  selector `':Append 1 08'` matched a renderer heading. Pick selectors from a
  fresh tree.
- **Why**: a WebKit disclosure, exposed as a group with a disclosure child
  labelled Why, not a button. `expand` has reported an AXParent read error
  after it worked; take a fresh snapshot before trying again.

## Hermes computer use (cua-driver 0.21.0, 2026-11-06)

agent-desktop needs Accessibility for the app that launches it (Hermes was not
granted). cua-driver, which Hermes's computer use runs, has its own grant and
works on the window even on a hidden AeroSpace workspace. Calling it as
`cua-driver call <tool> '<json>'` from the terminal is the reliable path:

- **Text that SwiftUI sees**: `type_text` with `snapshot_id` + `element_index`
  from a fresh `get_window_state` updates the binding (goal entry enabled
  Send, composer text sent). `set_value` and the computer-use tool's plain
  `type` show text in the field without updating the binding.
- **Return**: `press_key {"key":"return"}` with `pid` + `window_id` reaches the
  focused field's `onSubmit`/`onKeyPress`. Without `window_id` it is refused
  as ambiguous, since the app owns a hidden second window.
- **Buttons**: a disabled SwiftUI button is absent from the tree; it appears
  once enabled. Click enabled buttons, radios and links by element index.
  Coordinate clicks fail because AeroSpace retiles or parks the window.
- **Scrolling**: Debug builds expose four accessibility-only buttons, "Scroll to
  top", "Scroll up a page", "Scroll down a page" and "Scroll to bottom"
  (`Session/ReadingAutomationScroll.swift`). Press them by element index; they
  move the page like a reader, so follow-at-bottom resumes only at the bottom.
  Wheel events, Page Down and focusing a lower field do not scroll a parked
  window, and SwiftUI's scroll view has no AX scroll area.
- **Shift-Return**: synthetic Shift-Return inserts no newline even in the
  composer, where a real keypress does, so newline behavior can't be checked
  this way. Ask the owner.
- **Cleanup**: select-all (`a` + `cmd`) then `delete` through `press_key` with
  the field's element index clears typed text.
