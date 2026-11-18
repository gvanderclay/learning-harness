# Settings › Models

Status: approved by the coordinator after the owner delegated these choices (“You decide for now”), 2026-11-14. Implementation/native inspection are separate; see decision §46 and the implementation report.

## Job and mode

**Operate.** Open rarely: once to add Mistral credentials, then occasionally to switch models. A glance identifies each task's model; switching takes a few clicks. Extend the existing native Settings window with system controls and semantic colours, no new styling/custom controls. Follow `docs/macos-design-guidance.md` over generic Impeccable guidance.

## Structure

Standard macOS Settings TabView: **Models** (`cpu`) first, **Files** (`folder`) second. Files holds today's Allowed folders + PDF search by meaning unchanged. Models uses one native grouped Form, min width 420, ideal/max 520, bounded at 620 pt content height with native scrolling. Tutor and Question checker fit on the first screen; scroll to reach later sections and Providers. Files keeps its existing fixed-vertical-size content unchanged. This revises the original no-scrolling brief after actual native inspection found a 520 × 982 pt window extending below a 1169 pt display (coordinator decision, 2026-11-14); no copy, spacing or custom style changes.

Sections, in order:

1. **Tutor** — Model and Thinking pickers. Footer: “Asks the assessment questions, plans and teaches, and summarizes long sessions.” Then billing.
2. **Question checker** — same pickers; Model begins Same as tutor, Divider, provider groups. Inherited Thinking disabled, displaying Same as tutor. Footer: “Checks each assessment question and its answer before you see it. A faster model means a shorter wait; a weaker one lets more flawed questions through.” Then billing only for explicit selection.
3. **Reading and figures** — same as checker, listing only image-capable models. Footer: “Reads PDFs for the tutor and draws figures. Only models that can read images are listed.” Billing only for explicit selection.
4. **Show all models** Toggle, off by default, @AppStorage view preference (not backend). Footer: “Lists all compatible models in the app’s catalog, not just the recommended ones.” **Refresh models** sits directly below the toggle and forces a ChatGPT and Mistral catalog check.
5. **Providers**:
   - ChatGPT LabeledContent: Signed in / Not signed in. Signed-out secondary caption: “Run just login in Terminal, then reopen Settings.”
   - Mistral without key: SecureField with hidden visible label and accessible label “Mistral API key”, prompt “Paste API key”, Save button disabled for empty/whitespace; Return saves.
   - Mistral with key: Key saved + Remove, no confirmation.
   - Claude Code: one status-only LabeledContent row, showing version meets minimum / update required / version unchecked / CLI not found from the backend. Status text: “Version <v>. Sign-in is not checked.” / “Version <v> is too old; needs <minimum> or later.” / “Not found.” / “Version could not be checked.” If the backend does not offer this provider, hide both row and caption; for a present provider without status use the centralized “Version could not be checked.” fallback. A runnable version is not sign-in status. Caption: “Install and sign in to Claude Code in Terminal, outside this app, then reopen Settings. The app does not check sign-in.” No sign-in, install or update button. This is the coordinator-approved minimal extension for decision §63; native window inspection remains separate.
   - Footer: “Keys stay on this Mac and are never shown again. The key is checked the first time the tutor uses it.” Link Get a Mistral API key → https://console.mistral.ai

Accessible control labels: Tutor model / Tutor thinking, Question checker model / thinking, Reading and figures model / thinking.

## Menus and thinking

Provider menu Sections: ChatGPT first, Mistral second, Claude Code third. Unavailable headers: “Mistral — add an API key below” / “ChatGPT — not signed in”; their models disabled. Claude Code unavailable header: “Claude Code — check installation below”; its models are disabled unless the version check passes. Use catalog names, not hand-authored names.

Backend owns one shortlist: openai gpt-6.1-sol, gpt-6-luna (the models used successfully in this app's live sessions), plus gpt-6.2-sol and gpt-6.2-astra (owner-requested picker additions, not live-tested); mistral mistral-large-4, mistral-medium-latest, mistral-small-latest (reasoning + images + tools), and deepseek-v4-1-flash-1017 (DeepSeek V4.1 Flash 1017, reasoning + tools, **text only**). All three Claude Code aliases (`opus`, `sonnet`, `haiku`) are shortlisted for every task; the CLI resolves their concrete versions. They all accept images and support Low, Medium, High, Extra high and Max, default Medium. Sonnet has a live text/tool-continuation smoke, not teaching-method acceptance. Mistral models remain untested live with our prompts. DeepSeek is offered for Tutor and Question checker, never as an explicit Reading and figures choice, even under Show all. Show all off lists shortlist models. Current selection **always** remains present, even outside shortlist or unavailable.

Offer supported thinking only, ordered Off, Minimal, Low, Medium, High, Extra high, Max; append “(default)” to the model's default. Defaults follow the shared first-supported order Medium, Low, High, Minimal, Extra high, Max, then the first supported level (or Off). On model change preserve current thinking if supported, otherwise choose new model default. No alert.

ChatGPT and Mistral start with the bundled pi-ai catalog (plus the GPT-6.2 supplement in 1.5.2). The app merges validated, compatible chat metadata from the public pi.dev catalogs; matching IDs use newer metadata when available, and new IDs appear only under Show all models. Claude Code keeps its copied provider catalog; its zero costs are unknown placeholders, never offered as a free price. Tests check that shortlisted IDs resolve and our rules hold (default order, image-only Reading). A bundled catalog upgrade can still trigger the invalid-settings repair path (decision §47); a background refresh keeps the previous provider catalog rather than invalidating a saved thinking or Reading choice.

Billing appears only in selected task footer, never menu. ChatGPT: “Uses your ChatGPT plan.” Mistral: “Billed by Mistral per use: $1.50 per million tokens in, $7.50 out.” Values come from catalog per-million rates with normal currency formatting; omit unknown/zero cost. Claude Code: “Claude Code decides what is charged, from the sign-in set up in Claude Code itself. This app shows no price for it.”

## States

Immediate PUT save; disable only that section's pickers. Native “Saving…” progress after 0.5 s, like Folders. Failed save reverts/remains at confirmed value with red warning-symbol Label in that section.

Unavailable selected provider red Label: “Mistral has no API key. Add one below, or choose another model.” / “ChatGPT isn't signed in. Run just login in Terminal, or choose another model.” Claude Code: “Claude Code is unavailable. Check its installation in Terminal, or choose another model.” Inherited tasks show warning only on Tutor.

Load “Loading models…” after 0.5 s. Load failure red Label + Try Again. Malformed settings red problem Label + Reset to Defaults. Key save failure keeps typed secret and shows red message under row; success clears field, shows Key saved. Removing key immediately warns affected tasks. Keep wording centralized.

Opening Models displays bundled/cached choices first, then checks catalogs not successfully checked in the last four hours. **Refresh models** checks both regardless of freshness. “Checking for models…” is non-blocking; only the refresh button is disabled. The footer distinguishes newly added IDs, updated details, no changes, and provider-specific failures (including partial success). A fresh automatic check does not show a result. Refresh never signs in, changes choices, or runs a model.

API may add recommended/default-thinking/prices/provider billing metadata; key never echoed.

## Scope and verification

Not in scope: per-session switching, showing which model answered, cost meter, verification on save, ChatGPT sign-in button, OpenCode Go, Files content changes, new visual tokens.

Test menu shortlist/all/selected/disabled groups, inheritance, thinking fallback, billing, warnings, save revert and key states; reuse existing offscreen checks for refresh ordering, force and feedback. Isolated catalog fixtures cover conditional requests, retention, authentication and cold runtime resolution; no model inference is needed. Run `just fmt` and `just check`. Owner authorized the implementer to launch an isolated faux app, switch light/dark with original appearance restored, and focus the app if needed for agent-desktop inspection; quit only that app and launcher afterwards. Only after actual native inspection add short DESIGN.md Components entry; pending until then.
