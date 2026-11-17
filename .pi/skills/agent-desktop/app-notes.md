# Notes on this app's controls

Observed with agent-desktop 1.2.0 on 2026-11-05. Each note describes the UI
at that time. When you see different behaviour, update the note with what
you observed, the agent-desktop version and the date, or delete it.

Scope (owner, 2026-11-07): accessibility work here is for letting agents drive
the app (labels, pressable controls, readable state), not VoiceOver or a11y
audits. Don't ask the owner to test with VoiceOver.

- **Toolbar naming** (source checked 2026-11-12, not a live observation): the
  chooser visibly says **Lab**, but its accessible name and help remain **Use a
  lab**. An associated lab still reads **Lab: name**. **More** is the round …
  menu without a dropdown chevron; its accessible name stays **More**.
- **Saved learning** (source/offscreen checked 2026-11-12, not a live observation):
  native date sections replace the single Saved learning heading. Rows use **Your
  answer**, **Reply stopped**, or **Reply failed**; complete title and Updated
  date stay in the accessible name/help. **Learning → Reload Saved Learning**
  (⌘R) reloads the focused window; the page's inline reload is only for a failed
  saved-learning load. Selecting a row commits before its asynchronous open;
  Back retains rows during refresh.
- **Development controls popover** (entry updated from source, 2026-11-12):
  open it through the toolbar **More (… menu) → Development controls**. The
  following background limitation was observed on 2026-11-05, not rechecked:
  its controls report offscreen, and a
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
- **Shift-Return** (cua-driver 0.21.0, macOS 27.0.1, 2026-11-07): cua-driver's
  `press_key` with `delivery_mode: "foreground"` sends Shift as a separate flags
  event but the Return key-down arrives with no Shift flag, so the app sees a
  plain Return (this was the old "synthetic Shift-Return is unreliable").
  Use `swift scripts/keys.swift sr` (or `t:<text>`, `r`) instead: it posts to
  the HID tap like a physical keyboard (Shift held, Return carries the flag),
  verified with a key logger and SwiftUI `onKeyPress`. Bring the window to the
  current AeroSpace workspace and focus the field with a foreground click first;
  events land in the frontmost app. Read the field's AX value afterwards:
  `get_window_state`'s value keeps the `\n`, a screenshot shows the caret on
  line two. Typing the next characters with `keys.swift` too avoids AX-insert
  side effects. Use the faux app (`just app`) so Return never spends inference.
- **Cleanup**: select-all (`a` + `cmd`) then `delete` through `press_key` with
  the field's element index clears typed text.

## Background app launches (macOS 27.0.1, 2026-11-07)

The faux launcher now uses `open -g -n -W` by default. Nonsecret settings use
explicit `--env` arguments; the token uses inherited environment only. A
nonsecret probe confirmed `open` environment inheritance on macOS 27.0.1;
`--env LH_TOKEN=…` would expose the value in `open`'s argv. Agent runs must leave
`LH_FAUX_FOREGROUND` unset; `LH_FAUX_FOREGROUND=1 just app` is the owner's explicit
foreground opt-in. `just app-live` remains unchanged.

**Window creation (macOS 27.0.1, 2026-11-07):** `open -g` can leave the app
running with no window when there is no window to restore. Reproduced with
`-ApplePersistenceIgnoreState YES`: `CGWindowList` returned no windows for the
new PID, while `lsappinfo front` stayed unchanged. Explicit SwiftUI
`.defaultLaunchBehavior(.presented)` still left it windowless. The faux launcher
now sends `kAEReopenApplication` to its unique launch PID through Foundation/JXA,
with no-reply/never-interact options and without allowing an application switch.
This creates the main window without activation; agents need no manual reopen
step. A real faux run (launcher PID 90933, app PID 90940) had main window 52931;
`lsappinfo front` stayed `ASN:0x0-0xd8e18d4:` before launch, after launch and after
stopping the launcher, which stopped its app and loopback backend. The
native-window regression command is in `app/README.md`. Other macOS
versions and owner-driven foreground launches were not checked in this fix.

App stdout/stderr live in the launcher's printed private
`.scratch/tmp/faux-app-logs-*` directory, since `open` drops inherited terminal
output; don't expect them in a redirect of the launcher's stdout.

- **agent-desktop 1.2.0, headless**: `list-windows`, `snapshot`, `screenshot`,
  `expand`/`collapse` (disclosures) and `set-value` all work. `set-value` on
  the goal field shows the text but does not reach the SwiftUI binding (Send
  stays disabled), and headless `type` is refused (`POLICY_DENIED`). Typing
  that SwiftUI sees needs `--headed`, which takes focus: ask the owner first.
- Use your own faux instance and stop it by killing the launcher
  (send SIGTERM to the exact launcher PID you started). Do not use a broad
  `pkill` when another instance may belong to the owner.

## Live run with Hermes computer use (cua-driver, 2026-11-07)

`scripts/cua.py` wraps the calls below (`windows`, `state`, `type`, `click`,
`pick`, `shot`); set `LH_PID` and `LH_WINDOW` to the instance you launched.

- **Your own instance**: launch a separate copy against scratch state, e.g.
  `LH_ALLOWED_FOLDERS_FILE=$PWD/.scratch/tmp/<run>/settings/allowed-folders.json mise exec -- node scripts/live-app.ts --labs $PWD/.scratch/tmp/<run>/labs --learning $PWD/.scratch/tmp/<run>/learning`
  (after `just app-build`). Always pass `--learning`; without it the launcher
  uses the owner's real `~/.learningharness` (or fails on its lease). The owner
  may have another instance open; check `cua.py windows` and touch only your
  pid. Stop yours by killing the launcher.
- **Allowed-folders file** (source checked 2026-11-09): its directory must not
  be, or contain, the labs folder or any lab. Put the file in its own folder,
  e.g. a sibling `settings/` as above. Its containing directory is a protected
  root in [`scripts/live-backend.ts:117`](../../../scripts/live-backend.ts#L117);
  reads below it are denied even when allowed.
- **Podman mounts** (live trial, 2026-11-08): mounts from `/tmp/...` failed;
  use `/private/tmp/...` when scripting a live trial.
- **Settings (⌘,)**: `press_key` with `"key":","` and `cmd` opens it (`"comma"`
  is rejected). While Settings is open, keyboard input to the main window is
  refused (`same_pid_keyboard_ambiguity`); close Settings with its close button
  first.
- **Add Folder…**: the system Open panel opens in a separate process and is not
  reachable from the background on a hidden AeroSpace workspace (`refused`,
  even Escape). Write the folders file instead, or ask the owner.
- **Round-2 controls** (source/offscreen checked 2026-11-12, not a live observation):
  open choices retain native radio/checkbox roles in outlined full-width rows;
  **Submit answer** is a neutral capsule and **Skip question** is a quiet button,
  no longer a link. Entry's circular **Send** is inside the goal composer card.
  **Reload learning** is inline only with saved-learning load failure; ordinary
  reload is **Reload Saved Learning** in the menu (⌘R).
- **Answer fields**: Return in a pending question's "Your answer" field does not
  submit; click Submit answer. The composer ("Approve the route…") does submit
  on Return.
- **Disclosures** ("Show what the tutor read", Why, earlier maps): since the
  renderer gives each summary `role="button"` and `aria-expanded` (2026-11-07),
  a background `click` by element index opens and closes them. Before that,
  WebKit exposed an `AXDisclosureTriangle` whose press did nothing.
- **Open panel (Add Folder…)**: works only while the window is on the current
  workspace (owner made it visible), with `delivery_mode: "foreground"`;
  background input is refused. That briefly takes the owner's keyboard, so ask
  first. Return confirmed the panel's default folder (`~/Documents`); the
  ⌘⇧G path typed in the same run did not land, so check the result and remove
  an unintended folder.
- **Saved tool results** for a scratch run are in
  `<learning>/lessons/*.json`; read them to confirm what the tutor actually
  received instead of trusting its prose.
- **Dark appearance without touching the system** (macOS 27.0.1, 2026-11-07):
  launching with `-AppleInterfaceStyle Dark` leaves the window light. Use a
  temporary offscreen test that sets `window.appearance = .darkAqua` on
  `OffscreenReadingHost` (renderer then matches `prefers-color-scheme: dark`;
  capture with `WKWebView.takeSnapshot`) or on an `NSHostingView` for SwiftUI
  panes (`cacheDisplay`). Delete the test afterwards.
- **Hung turn** (cua-driver 0.21.0, 2026-11-07): the working status with no
  saved progress can be a provider stream open with zero bytes in (check with
  `nettop -p <backend pid>`). Stopping, then "Continue stopped reply", recovered
  it. Current controls (source checked 2026-11-12, not tested through cua-driver):
  an empty running composer shows **Stop**; with text it shows **Send** and
  queues. Use **Learning → Stop** (⌘.) to stop without clearing a draft. Return
  never stops a turn. Reconnect is under **More (… menu) → Reconnect**.
