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
4. **Show all models** Toggle, off by default, @AppStorage view preference (not backend). Footer: “Lists every model each provider offers, including ones not suited to tutoring.”
5. **Providers**:
   - ChatGPT LabeledContent: Signed in / Not signed in. Signed-out secondary caption: “Run just login in Terminal, then reopen Settings.”
   - Mistral without key: SecureField with hidden visible label and accessible label “Mistral API key”, prompt “Paste API key”, Save button disabled for empty/whitespace; Return saves.
   - Mistral with key: Key saved + Remove, no confirmation.
   - Footer: “Keys stay on this Mac and are never shown again. The key is checked the first time the tutor uses it.” Link Get a Mistral API key → https://console.mistral.ai

Accessible control labels: Tutor model / Tutor thinking, Question checker model / thinking, Reading and figures model / thinking.

## Menus and thinking

Provider menu Sections: ChatGPT first, Mistral second. Unavailable headers: “Mistral — add an API key below” / “ChatGPT — not signed in”; their models disabled. Use catalog names, not hand-authored names.

Backend owns one shortlist: openai gpt-6.1-sol, gpt-6-luna (the models used successfully in this app's live sessions); mistral mistral-large-4, mistral-medium-latest, mistral-small-latest (reasoning + images + tools), and deepseek-v4-1-flash-1017 (DeepSeek V4.1 Flash 1017, reasoning + tools, **text only**). Mistral models remain untested live with our prompts. DeepSeek is offered for Tutor and Question checker, never as an explicit Reading and figures choice, even under Show all. Show all off lists shortlist models. Current selection **always** remains present, even outside shortlist or unavailable.

Offer supported thinking only, ordered Off, Minimal, Low, Medium, High, Extra high, Max; append “(default)” to the model's default. Defaults follow the shared first-supported order Medium, Low, High, Minimal, Extra high, Max, then the first supported level (or Off); DeepSeek therefore defaults to Low. On model change preserve current thinking if supported, otherwise choose new model default. No alert.

Catalog rechecked against pinned pi-ai **1.5.2**, `dist/providers/data/{openai,mistral}.json` (decision §47). Values below document the installed catalog, not local overrides; runtime names, capabilities, thinking and prices still come straight from Pi.

| Model | Supported thinking | Default | Input / output per million tokens |
|---|---|---|---|
| openai/gpt-6-luna (factory Tutor) | Off, Low, Medium, High, Extra high, Max | Medium | $0.10 / $0.50 |
| openai/gpt-6.1-sol | Low, Medium, High, Extra high, Max | Medium | $2.00 / $10.00 |
| mistral/mistral-large-4 | Low, Medium, High | Medium | $0.70 / $2.10 |
| mistral/mistral-medium-latest | Off, High | High | $1.50 / $7.50 |
| mistral/mistral-small-latest | Off, High | High | $0.15 / $0.60 |
| mistral/deepseek-v4-1-flash-1017 | Off, Low, High, Max | Low | $0.30 / $1.20 |

The 1.5.2 catalog changes Large 4 from Off/High at $0.68/$2.09 to Low/Medium/High at $0.70/$2.10. New selections use Medium; already saved High stays valid. A saved Off is now unsupported and uses the existing invalid-settings repair path, never a silent model/thinking migration. The other existing shortlist models retain their maps and rates. OpenAI rates above are the base tier; larger-input tiers remain catalog-owned.

Billing appears only in selected task footer, never menu. ChatGPT: “Uses your ChatGPT plan.” Mistral: “Billed by Mistral per use: $1.50 per million tokens in, $7.50 out.” Values come from catalog per-million rates with normal currency formatting; omit unknown/zero cost.

## States

Immediate PUT save; disable only that section's pickers. Native “Saving…” progress after 0.5 s, like Folders. Failed save reverts/remains at confirmed value with red warning-symbol Label in that section.

Unavailable selected provider red Label: “Mistral has no API key. Add one below, or choose another model.” / “ChatGPT isn't signed in. Run just login in Terminal, or choose another model.” Inherited tasks show warning only on Tutor.

Load “Loading models…” after 0.5 s. Load failure red Label + Try Again. Malformed settings red problem Label + Reset to Defaults. Key save failure keeps typed secret and shows red message under row; success clears field, shows Key saved. Removing key immediately warns affected tasks. Keep wording centralized.

API may add recommended/default-thinking/prices/provider billing metadata; key never echoed.

## Scope and verification

Not in scope: per-session switching, showing which model answered, cost meter, verification on save, ChatGPT sign-in button, OpenCode Go, Files content changes, new visual tokens.

Test menu shortlist/all/selected/disabled groups, inheritance, thinking fallback, billing, warnings, save revert and key states; reuse existing offscreen checks; just fmt and just check. Owner authorized the implementer to launch an isolated faux app, switch light/dark with original appearance restored, and focus the app if needed for agent-desktop inspection; quit only that app and launcher afterwards. Only after actual native inspection add short DESIGN.md Components entry; pending until then.
