# Settings › Shortcuts — proposed interaction design

**Status:** first-pass brief, retained for comparison. The [revised interactive mockup](keyboard-shortcuts/v2/index.html) and [revision notes](keyboard-shortcuts/v2/README.md) supersede the recorder, layout, and bulk-edit proposal below; the app implements the second design. See the [native captures](keyboard-shortcuts/v2/README.md). **Mode: Operate.** The learner is in the middle of a lesson and wants one familiar key to hide and show the sidebar. They should be able to change it, close Settings, and carry on with the same draft and scroll position. Technical evidence and unverified platform interactions: [shortcut research](keyboard-shortcuts-research.md). Visual precedent: [Settings › Models](model-settings.md).

## The shortest path: change Toggle Sidebar

1. Open **LearningHarness → Settings → Shortcuts**. Add a third native Settings tab after Models and Files, with the keyboard symbol. Keep this local preference available even when the tutor is disconnected.
2. **Toggle Sidebar** is the first row. Its current shortcut **⌃⌘S** is a single button, not a text box and not three editable keycaps. Pane footer: “Click a shortcut to change it.” Clicking the button or activating it from the keyboard puts **that row only** into recording mode.
3. The button reads **Press shortcut…**, with native focus indication. The row’s helper reads **Esc to cancel.** A valid combination saves on release; the button shows the new combination and retains focus. No Save button, modal, or success toast. Recording must not execute the command being recorded. Escape, leaving the tab, or deactivating the window cancels an unfinished edit; the previous binding stays active.
4. Close Settings and use the new keys. Only the focused learning window toggles. The View menu shows the new equivalent for both Show Sidebar and Hide Sidebar. The toolbar button and each window’s sidebar state are unaffected; the old binding no longer toggles it.

## Layout

Use the existing native grouped form: 420–520 pt wide, scroll within the existing bounded Settings height. Action names lead, shortcut buttons align at the trailing edge. A small per-row actions menu offers **Clear Shortcut** and **Restore Default** where applicable. At narrow widths, wrap descriptions and alternate bindings below the label rather than truncating the shortcut or widening Settings. Native text, semantic colors and system focus appearance in light and dark. No search box for this short list.

| Section | Rows |
| --- | --- |
| App & Window | **Toggle Sidebar** (⌃⌘S), New Learning (⌘N), Reload Saved Learning (⌘R), Stop Reply (⌘.), Open Settings (⌘,). |
| Learning Input | **Send** (Return; includes goal, message, queued message, practice thinking), **Submit Answer** (Return plus existing field-specific alternatives), **Open Waiting Check** (Return while the check is collapsed), **Insert Line Break** (⇧Return in multiline learner fields). |
| Diagram | **Close Expanded Diagram**: “Esc always closes the diagram.” Offer **Add Shortcut…** for one sheet-only alternate; Clear removes only that alternate. |

Show the primary binding on each row; for actions with alternative defaults, disclose **Other shortcuts** beneath that row. List each supported alternate with its field scope (notably the single-line Other input). Replacing or clearing an alternate doesn’t silently remove the primary. Preserve existing defaults until the learner changes them. A custom binding matches its exact combination. Leave actions without an existing shortcut out of this release. **⌘↓ has no row:** it is standard navigation, to page bottom in reading content and end of text in an editor; reserve it from the recorder.

## When a change cannot be accepted

- For an overlapping shortcut, keep the old binding and the recorder active. Put the reason beside the edited row, e.g. **“⌘R is used by Reload Saved Learning. Try another shortcut.”** Do not silently steal the other action’s keys. The same combination can be valid in two fields that can't be active at once.
- For plain typing, reserved navigation/editing, or unsupported input, give a specific hint, e.g. **“⌘↓ moves to the end. Choose another shortcut.”** Never promise to detect every global macOS shortcut.
- **Clear Shortcut** changes the binding to **Not set**. The original menu item or button stays usable; “Not set” is distinct from “Use default.” **Restore Default** is local to the row. If its default is already reassigned elsewhere in an overlapping context, name that conflict rather than overwriting it.
- Multiline example: to use Return for a new line, reassign Send first, e.g. to ⌘Return, then assign Return to Insert Line Break. If Submit Answer or Open Waiting Check would still consume Return in an overlapping multiline field, name it too. **Proposed convenience:** one explicit **“Use Return for new lines…”** choice previews the affected learner-input rows and conflicting alternates, then applies the whole compatible set together or cancels without changes. Never insert a newline in the single-line Other field. Moving Submit away from Return must not leave a hidden old handler that sends the answer.
- Keep input-method composition, selection, undo, Tab and text navigation native. Never turn held keys into duplicate sends. No learning command behind an alert. Escape remains Cancel; Return on a course-removal confirmation remains the safe default, Cancel.

## Walkthrough to validate before shipping

Change Toggle Sidebar in window A, use it in A and B while editing a draft, check the View menu, clear it, restore it, relaunch. Try to assign ⌘R while it is taken, then cancel. Change the Return behavior and type immediately after a newline; verify caret and exact draft in a native field and one-and-only-one submit with the latest text in HTML Other. Check the narrow form, dark appearance, a disconnected backend, a diagram sheet and a destructive confirmation. Do this on disposable preferences, not an owner lesson. A wireframe is not proof of live key routing.
