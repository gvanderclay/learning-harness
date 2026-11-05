# Notes on this app's controls

Found in trials with agent-desktop 1.2.0. Each note describes the UI at the
time. When a note no longer matches what you see, fix it or delete it.

- **Development controls popover**: its controls report offscreen, and a
  background click is refused with no override. Open a prepared state with
  `just app-preview` instead of creating sessions from the popover.
- **Appending text**: setting the composer's value does not enable Send. In
  the scroll preview, run `just preview-append` instead. It prints a command
  ID; to retry an uncertain append, pass that ID.
- **Waiting for rendered text**: the untyped selector `':Append 1 08'`
  matched a renderer heading where `'heading:Append 1 08'` timed out.
- **Why**: a WebKit disclosure, exposed as a group with a disclosure child
  labelled Why, not a button. `expand` has reported an AXParent read error
  after it worked; take a fresh snapshot before trying again.
