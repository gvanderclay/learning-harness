# Settings › Shortcuts — second design

[Try the mockup](index.html) · [At rest](idle.png) · [Conflict](conflict.png) · [Ready to apply, dark](candidate.png) · [Answer field, narrow](lesson.png)

**Implemented:** [native pane at rest](../native/idle.png) · [proposed keys](../native/candidate.png) · [named conflict](../native/conflict.png). Captured from the production Settings view in unshown macOS windows with disposable preferences.

**Accepted interaction:** let the learner see the proposed keys before replacing a working shortcut. This costs one confirmation per change, but no dialogs, extra menu, countdown or Save step for the whole pane. For an occasional edit, being able to see exactly what will change matters more than shaving off that click.

[Full six-editor comparison, including vendor screenshots and evidence limits](../../keyboard-shortcut-interface-precedents.md)

### What changed after research

- **[Raycast, Command Aliases & Hotkeys](https://manual.raycast.com/command-aliases-and-hotkeys)** documents inline shortcut values, a recorder popover that displays pressed keys, and conflicts naming their owner. Adapt the separation between browsing and recording: quiet menu notation when browsing, individual pressed keys and the current binding when editing. Expand one row in place rather than floating a second surface over a 420 pt form. Omit global hotkeys, timing-based save, overwrite and aliases.
- **[Logic Pro, Create custom keyboard shortcuts](https://support.apple.com/en-us/101929)** separates selecting a command from learning its keys and explains that overlapping bindings can depend on the active window. Show scope next to lesson actions, not in an error after the fact: Return beside **Send** and Return beside **Submit Answer** can both be correct. Put alternate slots in the selected editor only. Reject an overlapping assignment; do not replace the other command.
- These are documented interactions, not claims of hands-on testing either product. The grouping, the one-row editor and **Use Shortcut** confirmation are our design choices. Ten commands do not warrant search, a keyboard map, a profile manager, or bulk editing.

### Review path

Select Toggle Sidebar. Its existing equivalent stays visible in the row. Try ⌘R; the editor names Reload Saved Learning and disables Use Shortcut. Try ⌥⌘S; use it or cancel. Reopen the row to clear the binding or restore the default. The review links outside the settings pane demonstrate the same candidate states if the browser or OS consumes a chord. To inspect alternates, select Submit Answer. ⌘↓ is reserved for navigation and never appears as a setting.

### Evidence boundary

In-memory browser mockup, unrelated to the backend or live lesson. No actual menu commands fire. Inspected 520 pt light and 420 pt dark/light renderings; exercised rejection, cancel, assignment, clear, restore, reserved ⌘↓ and answer alternate availability with synthetic events in WebKit. This is not proof of native recording, key routing, persistence, keyboard-layout normalization, or exhaustive conflict detection. Production should retain the native Settings tabs and the existing macOS defaults. Review-page controls and typography outside the pane are not part of the app design.
