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
