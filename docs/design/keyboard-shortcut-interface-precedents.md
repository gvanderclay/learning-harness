# Keyboard shortcut interface precedents

Research for the [interactive Settings › Shortcuts proposal](keyboard-shortcuts/v2/index.html). The vendor material supports starting from a command list, previewing the keys and naming a conflicting command. It does **not** establish one best commit gesture. Our proposed **Use Shortcut** confirmation is a product decision: Return itself can be assigned in learning fields. See the [revision notes](keyboard-shortcuts/v2/README.md).

## How to read the evidence

- **Pictured** means I opened the vendor image and report only legible structure: window chrome, labels, columns, buttons. Image descriptions can misread small glyphs, so I do not build claims on a single ambiguous glyph.
- **Documented** means vendor prose, quoted or closely paraphrased.
- **Installed-source observation** means strings or data in an app on this Mac (Xcode 27.2, VS Code 1.144.0). No UI was launched; menu routing and focus behaviour were not tested.
- **Not verified:** live dialogs, actual key delivery, conflict resolution, IME and non-US layouts, Xcode 27.2's current Key Bindings pane, and either FCP or Raycast running (neither app is installed).

## 1. Final Cut Pro — Command Editor

### Surface and layout (documented)

Opened by **Final Cut Pro > Command Sets > Customize** (⌥⌘K) in the 12.4 guide. The Command Editor has a **command-set pop-up at the top left** and a **search field at the top right**. Four **modifier-key buttons** sit at the top of a virtual keyboard. Clicking a key or a modifier shows the **command groups** associated with it in the bottom-left and a list of all shortcuts for it in the bottom-right. Key colours correspond to command groups; for example, editing commands such as Overwrite (D) are blue. The search field accepts a command name, description keywords, or a key name. A **Keyboard Highlight** button to the left of the search field highlights the keys for the listed commands. Clicking a command shows its description in the detail area on the right.

### Assigning a shortcut (documented)

1. Duplicate a command set from the top-left pop-up if you do not want to edit the current set.
2. Select a command by searching or browsing the command list.
3. **Press the key combination** you want.
4. Keys **shaded with diagonal lines are reserved for system use** and cannot be assigned.
5. If the combination is unused, the keyboard updates with a **grey dot** on the newly assigned key, plus the command group's colour if it belongs to one.
6. If the combination is already assigned, Final Cut Pro **displays the current setting and asks you to confirm the change**.
7. Click **Save** in the lower-right corner. Closing with unsaved changes prompts you to save.

### Command sets (documented)

The top-left pop-up switches, duplicates, and deletes command sets. A duplicated set is added to the **Command Sets submenu of the Final Cut Pro menu** and to the editor's pop-up. Sets can be exported and imported, and the guide presents them as a way to substitute another app's shortcuts or share a setup.

### What is pictured

- [Main Command Editor window](https://help.apple.com/assets/6A88E3CF35A31B96240E54B5/6A88E3D756AEC220400A3FD2/en_US/db0eb303a7b122b9e8d5b1ae5f37c913.png): titled **Command Editor**; top row **Default** pop-up, **Command ⌘ / Shift ⇧ / Option ⌥ / Control ⌃** buttons, keyboard-layout icon, and an **All** search field. The keyboard fills the upper half, tinted by command group. Bottom left is **Command List** with **Command Groups** entries (Main Menu Commands, Application, Editing, Effects, General, Marking, Organization, Playback/Navigation, Share, each with a coloured dot) and columns **Command, Modifiers, Key**. Right is **Key Detail** with columns **Modifier, Command**. Bottom right: **Close** and **Save**.
- [Search state](https://help.apple.com/assets/6A88E3CF35A31B96240E54B5/6A88E3D756AEC220400A3FD2/en_US/2bdc614814540f231d3bb91f31cdfe5f.png): "marker" in the search field, filtered results, **M** and **Shift-M** highlighted on the keyboard, and **Command Detail: Modify Marker** on the right.
- [Key-selected state](https://help.apple.com/assets/6A88E3CF35A31B96240E54B5/6A88E3D756AEC220400A3FD2/en_US/987de20f0ea7840321a65be617a9f9fd.png): the **M** key selected, its command groups, and a **Key Detail** list of every command reachable with M.

**Not pictured:** the duplicate/delete dialogs, the conflict confirmation, and the unsaved-changes prompt.

### What it optimises, and what it costs

It optimises for **hundreds of commands and the geometry of a full keyboard**: spatial recall, colour-coded groups, key-based browsing, and reusable named sets. The cost is a **separate, document-like window with its own Save and unsaved-changes model**. You must select a command before pressing keys, and the keyboard diagram is a second navigation surface beside the list.


## 2. Xcode — Key Bindings

### Surface (documented and pictured)

The **Key Bindings** pane in Xcode's settings. A **Key Bindings Set** pop-up chooses the active set. **All, Menu, Text, Customized, Conflicts** filter the list. A search field filters actions, with a search-options control to choose descriptions, shortcuts, or both. The table has **Command** and **Key** columns, with collapsible menu groups.

### Editing (documented for text actions)

- Double-click a shortcut to select it.
- For **text actions only**, click **Add (+)** to attach an additional shortcut, type it, then click elsewhere to apply. Text actions may have several shortcuts; each individual shortcut still maps to a single action.
- The help page documents this flow for **text actions**. It does not spell out a separate menu-action flow, though the pictured table uses the same **Key** column. **No Save button is documented**; the added text shortcut applies on click-away.
- **Conflicts:** each shortcut can be associated with a single action. If several actions share a shortcut, that is a conflict. Click **Conflicts** above the list and adjust the shortcuts. Some system-level shortcuts may conflict and take precedence.
- **Sets:** Manage Key Bindings from the set pop-up, click **Add (+)** in the dialog, choose **Duplicate [selected set]** or a template, name it, and click Done. Switch sets from the pop-up.

### What is pictured

[Xcode Key Bindings pane](https://help.apple.com/xcode/mac/current/en.lproj/Art/kbp_keybindingpreferences_window.png): a tabbed Preferences-era window with **Key Bindings** selected. The category tabs read **All, Menu, Text, Customized, Conflicts (11)**. The set pop-up reads **Default**. The search field sits at the right. The table headers are **Command** and **Key**, with rows grouped under Xcode Menu, File Menu, and so on, and shortcuts shown as glyphs (⌘, ⇧⌘, ⌥⌘, ⌃⌘). No bottom buttons are visible.

The guide also pictures the [add-set dialog](https://help.apple.com/xcode/mac/current/en.lproj/Art/kbp_keybindingpreferences_window_addnewset_dialog.png).

**Vintage caveat.** The picture is the old tabbed **Preferences** layout, while Apple's current help text calls the pane "Key Bindings preferences". I did not open Xcode 27.2's pane. The installed **Xcode 27.2 (27B52)** IDEKit binary contains `_conflictStatusButtonCellAction:` and `_conflictStatusItemCells`, which is installed-source evidence of per-row conflict status in the current implementation, but I did not see its label or interaction.


## 3. Raycast — Settings › Shortcuts

### Model (documented)

Raycast assigns **global hotkeys** that launch a command from anywhere, not menu equivalents. **Settings → Shortcuts** lists all commands with aliases and hotkeys inline, with a search field and filters by category (Applications, Extensions, Quicklinks, System Actions, etc.) or status (Hotkey Set, Alias Set, Enabled, Disabled). Click **Record Hotkey** and a recorder popover appears.

### Recorder (documented)

- Pressed keys appear as **styled keyboard buttons**.
- A valid combination **auto-saves after a countdown of about 1.5 seconds**, or **Return** saves immediately.
- A conflict highlights the recorder **red** and **shows which command owns the shortcut**.
- **✕** clears the hotkey; **Backspace** clears while recording.
- A saved conflict shows a **red dot** with a tooltip naming the clashing command.
- The recorder supports modifier-only, double-tap and side-specific hotkeys, and records a **physical key** or a **key equivalent** (a blue dot marks key equivalent).
- Raycast's **main launcher shortcut cannot be overwritten** ("Already used by Raycast."). Another command's shortcut can be overwritten explicitly; the old command loses it.
- It also flags combinations that cannot coexist, such as a single ⌥ tap versus an ⌥⌥ double tap.

### What is pictured

[Raycast recorder popover](https://fz1sd71lwhbqy6sh.public.blob.vercel-storage.com/raycast/images/app/new-in-v2/newinv2-design-hotkeyrecorder.png): a dark **"Set Hotkey…"** popover with keycaps for a modifier, **⌘** (with a small **L**), and **V**; a clipboard icon and **Clipboard History** context row; **Close** and an **Esc** keycap. This shows the recorder at rest, not the countdown, clear, or conflict states.

The Raycast page's other picture is the **macOS Keyboard settings pane**, used to explain the fn-key tip; it is not a picture of Raycast's Shortcuts list.


## 4. Visual Studio Code — Keyboard Shortcuts editor

### Editor (documented)

The editor lists all commands with and without shortcuts and lets you change, remove, or reset them. Search by command or shortcut filters the list. Rows have **Command, Keybinding, When, Source** columns (pictured). Right-click a row for **Change Keybinding, Remove Keybinding, Reset Keybinding, Change When Expression, Show Same Keybindings**. **Show User Keybindings** filters to modified entries. **Open Keyboard Shortcuts (JSON)** is the escape hatch. Chords are two keypresses separated by a space; rules are evaluated bottom-to-top and the first match wins.

### Recording and conflicts (installed 1.144.0 strings)

The installed app's `out/nls.messages.json` contains the editor's UI strings, including:

- "Press desired key combination and then press ENTER."
- "Recording Keys. Press Escape to exit"
- "No keybinding assigned"
- "1 existing command has this keybinding"
- "You won't be able to produce this key combination under your current keyboard layout."
- "Remove Keybinding", "Reset Keybinding", "Show Same Keybindings"

These are strings in the build, not observed behaviour. The docs confirm that **Show Same Keybindings** lists all entries with the chord and that the JSON editor is the advanced path.

### What is pictured

[VS Code Keyboard Shortcuts editor with context menu](https://code.visualstudio.com/assets/docs/configure/keybinding/show-conflicts-menu.png): tab **Keyboard Shortcuts**, search placeholder **"Type to search in keybindings"**, columns **Command, Keybinding, When, Source**, rows such as Add Line Comment (Ctrl+K Ctrl+C) and Add Selection To Next Find Match (Ctrl+D), and a context menu with **Show Same Keybindings** highlighted. The [user-keybindings filter](https://code.visualstudio.com/assets/docs/configure/keybinding/user-keyboard-shortcuts.png) shows the `@source:user` search and a **Show User Keybindings** menu item.

The screenshots use **Ctrl** labels because the docs render the current platform; they are not macOS pictures.


## 5. IntelliJ IDEA — Keymap (supporting)

### Documented

Settings → **Keymap**. A scheme pop-up chooses a predefined keymap. **Editing a predefined keymap creates a copy**; the gear menu duplicates, renames, removes, or restores it. Search by action or shortcut. Right-click an action and choose **Add Keyboard Shortcut**; press the combination in a dialog, with an optional **Second stroke** for a two-part shortcut. The dialog shows a warning if the combination conflicts. **Reset Shortcuts** restores the action's defaults. Actions can inherit shortcuts from a parent action, and changing the parent changes the children.

### What is pictured

[IntelliJ Keymap pane](https://resources.jetbrains.com/help/img/idea/2026.3/ij-keymap-settings.png): the Keymap page with the **"macOS copy"** scheme pop-up and a tree of actions. A footer warning reads "Find Action..., Select Next Tab, Select Previous Tab and 10 more shortcuts conflict with the macOS system sh… Assign custom shortcuts or change the macOS system settings."

The docs' own "Adding a keyboard shortcut" image shows the **context menu**, not the shortcut dialog, so the dialog's conflict presentation is documented but not pictured.


## 6. macOS — Keyboard Shortcuts (supporting)

### Documented

**System Settings → Keyboard → Keyboard Shortcuts**. A category sidebar (Mission Control, Spotlight, App Shortcuts, etc.). A checkbox enables or disables a shortcut. Double-click the combination, then press the new one. A **warning icon** appears next to conflicting shortcuts. **Restore Defaults** is at the bottom left. Apps may need to be quit and reopened.

**App Shortcuts**: click **+**, choose an app, All Applications, or Other; type the menu title **exactly** as it appears, using **->** for the menu path and three periods for an ellipsis; click the Keyboard shortcut field, press the combination, then **Done**. Only existing menu commands can be assigned, and a key type can be used only once in a combination.

**Conflict policy is permissive but not corrective.** Apple's help says that if you assign a shortcut that already exists for another command or app, the new shortcut won't work, and you must change the new shortcut or the other one. The warning icon marks the conflict; the assignment is not refused.

Apple's HIG adds the platform rule: respect standard shortcuts and do not repurpose one that people associate with a different action. Apple's Mac help notes that shortcuts appear next to menu items, which is how the menu teaches them.


## Cross-cutting comparison

| Editor | Command surface | Layout | Capture | Commit | Conflict | Clear / restore | Multiple per action | Sets |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Final Cut Pro** | Menu commands, hundreds | Separate Command Editor: set pop-up, search, virtual keyboard, groups, detail | Select command, press keys | **Save** whole set; unsaved prompt | Shows current setting, **confirm replace** | Not described for a single assignment | Not documented | Yes: duplicate, delete, export/import |
| **Xcode** | Menu + text actions | Settings table, tabs, search, set pop-up | Double-click field, type, click away | **Click away** (documented for added text shortcut) | **Conflicts view**; system shortcuts may win | Not documented in the page read | Text actions only (**+**) | Yes: duplicate/template/switch |
| **Raycast** | Global command hotkeys | Settings list, search, filters | Popover recorder with keycaps | **~1.5 s auto-save** or Return | **Red warning names owner**; overwrite; main shortcut protected | **✕ / Backspace** | One hotkey per command | No (per-command global) |
| **VS Code** | Commands + `when` scopes | Table with Command/Keybinding/When/Source, search | Recorder opened from a command row | **Return**; Esc exits | **Show Same Keybindings**; count of existing commands | **Remove / Reset** | Multiple rules per command | Keymap extensions; JSON |
| **IntelliJ** | Actions tree, hundreds | Settings tree + scheme pop-up | Dialog recorder | **OK** | **Pane warning with count** | **Reset Shortcuts** | Multiple + second stroke | Yes: keymaps, copy-on-edit |
| **macOS** | System + per-app menu items | Category sidebar + list | Double-click, press | Done in Add App Shortcut dialog; existing-shortcut commit not specified | **Warning icon**, assignment still saved but does not work | **Checkbox disable / Restore Defaults** | One per menu command | Per-app scopes via App Shortcuts |

## Pictured versus documented

| Precedent | Pictured (I opened the image) | Documented only (no picture inspected) |
| --- | --- | --- |
| Final Cut Pro | Command Editor main window, search results, selected-key detail, Close/Save | Duplicate/delete dialogs, conflict confirmation, unsaved-changes prompt, export/import |
| Xcode | Key Bindings pane, category tabs incl. Conflicts (11), add-set dialog | Conflicts view contents, inline edit state, Add (+) for text actions |
| Raycast | "Set Hotkey…" recorder popover with keycaps and Esc | Conflict red warning, countdown, clear, saved red dot, overwrite flow |
| VS Code | Keyboard Shortcuts table, context menu with Show Same Keybindings, user filter | Inline "Record Keys" state, conflict count, Return/Esc behaviour |
| IntelliJ | Keymap pane and conflict footer; the "Add Keyboard Shortcut" doc image is actually the context menu | Keyboard Shortcut dialog with its conflict warning, second stroke |
| macOS | None inspected | Category list, warning icon, App Shortcuts dialog, Restore Defaults |

## Sources

All URLs opened 2026-11-18. Vendor pages can change; the guide version or page title is given where it matters.

### Final Cut Pro

1. [Intro to the Command Editor in Final Cut Pro for Mac](https://support.apple.com/en-us/guide/final-cut-pro/intro-to-the-command-editor-ver8a33d500d/mac) — purpose of the Command Editor and command sets.
2. [View keyboard shortcuts in Final Cut Pro for Mac](https://support.apple.com/en-us/guide/final-cut-pro/ver4df74f72/mac) — layout, modifier buttons, command groups, search, Keyboard Highlight, detail area.
3. [Modify keyboard shortcuts in Final Cut Pro for Mac](https://support.apple.com/en-us/guide/final-cut-pro/ver761c9236/12.4/mac/26.6) — duplicate/modify/delete sets, press-to-assign, reserved keys, grey dot, confirm replacement, Save and unsaved prompt. Guide version 12.4, macOS 26.6.
4. Pictured assets: [main window](https://help.apple.com/assets/6A88E3CF35A31B96240E54B5/6A88E3D756AEC220400A3FD2/en_US/db0eb303a7b122b9e8d5b1ae5f37c913.png), [search state](https://help.apple.com/assets/6A88E3CF35A31B96240E54B5/6A88E3D756AEC220400A3FD2/en_US/2bdc614814540f231d3bb91f31cdfe5f.png), [selected-key state](https://help.apple.com/assets/6A88E3CF35A31B96240E54B5/6A88E3D756AEC220400A3FD2/en_US/987de20f0ea7840321a65be617a9f9fd.png).

### Xcode

5. [Adjust keyboard shortcut mappings for menus and text operations](https://help.apple.com/xcode/mac/current/en.lproj/devcaba3b7d4.html) — categories, search options, text-action multiple shortcuts, Conflicts, key binding sets.
6. [Key Bindings preferences](https://help.apple.com/xcode/mac/current/en.lproj/dev94f196333.html) — the pane's purpose and opening path.
7. [Pictured Key Bindings pane](https://help.apple.com/xcode/mac/current/en.lproj/Art/kbp_keybindingpreferences_window.png) and [add-set dialog](https://help.apple.com/xcode/mac/current/en.lproj/Art/kbp_keybindingpreferences_window_addnewset_dialog.png).
8. Installed source: `/Applications/Xcode.app/Contents/Frameworks/IDEKit.framework/Versions/A/IDEKit` (strings `_conflictStatusButtonCellAction:`, `_conflictStatusItemCells`); `.../Resources/en.lproj/IDEShortcutsSettingsTableController.nib` (strings "Key Binding", "Keyboard Shortcut", "Search"); Xcode 27.2 (27B52) from `xcodebuild -version`. Binary/nib: no line numbers.

### Raycast

9. [Command Aliases & Hotkeys](https://manual.raycast.com/command-aliases-and-hotkeys) — recorder behaviour, auto-save, conflict warning, overwrite, clear, physical/key equivalent, settings list.
10. [New in Raycast v2](https://manual.raycast.com/new-in-v2) — pictured recorder popover.
11. [Raycast Keyboard Shortcuts](https://manual.raycast.com/keyboard-shortcuts) — global shortcut model and standard navigation (context, not the editor).

### Visual Studio Code

12. [Keyboard shortcuts for Visual Studio Code](https://code.visualstudio.com/docs/configure/keybindings) — editor, search, Show Same Keybindings, user filter, JSON, chords, precedence, layout note.
13. Pictured: [Show Same Keybindings menu](https://code.visualstudio.com/assets/docs/configure/keybinding/show-conflicts-menu.png), [user keybindings filter](https://code.visualstudio.com/assets/docs/configure/keybinding/user-keyboard-shortcuts.png).
14. Installed source: `/Applications/Visual Studio Code.app/Contents/Resources/app/package.json` (version 1.144.0); `.../out/nls.messages.json` (single-line JSON; recorder and conflict strings above; no line range).

### IntelliJ IDEA

15. [Configuring keyboard and mouse shortcuts](https://www.jetbrains.com/help/idea/configuring-keyboard-and-mouse-shortcuts.html) — keymaps, copy-on-edit, add shortcut, second stroke, conflict warning, reset, inheritance.
16. Pictured: [Keymap settings](https://resources.jetbrains.com/help/img/idea/2026.3/ij-keymap-settings.png), [Add Keyboard Shortcut context menu](https://resources.jetbrains.com/help/img/idea/2026.3/add_keyboard_shortcut_copy_plain.png).

### macOS

17. [Create keyboard shortcuts for apps on Mac](https://support.apple.com/guide/mac-help/mchlp2271/mac) — App Shortcuts, exact menu title, key-once rule, conflict outcome.
18. [Use macOS keyboard shortcuts](https://support.apple.com/en-by/guide/mac-help/mchlp2262/mac) — categories, checkbox, double-click edit, Restore Defaults, restart note.
19. [Change a conflicting keyboard shortcut on Mac](https://support.apple.com/en-us/guide/mac-help/change-a-conflicting-keyboard-shortcut-on-mac-mchlp2864/27/mac/27) — warning icon, double-click edit.
20. [Human Interface Guidelines: Keyboards](https://developer.apple.com/design/human-interface-guidelines/keyboards) — standard shortcuts, don't repurpose, Full Keyboard Access; the JSON at `https://developer.apple.com/tutorials/data/design/human-interface-guidelines/keyboards.json` supplied the textual guidance.
