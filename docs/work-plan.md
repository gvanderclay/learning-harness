# Work plan: cleanup, tooling and the real probe

Working plan for the tasks agreed on 2026-11-05. Update it as each task finishes; delete it when the last one is done. Each task is its own commit and passes `just check` unless it changes only Markdown.

## Done

| Task | Commit |
|---|---|
| `just fmt` formats and lints the same Biome paths as `just check` and no longer sweeps `spike/` | `aff4f65` |
| Cleanup step 1: durable decisions saved in `docs/decisions.md`, LearnHarness copy provenance in `packages/questions/README.md`, option-label preview gap in `app/README.md`; reviewed by a read-only `openai/gpt-6.1-sol` worker and corrected | `398a5ee` |
| Cleanup step 2: `spec.md` aligned with `PRODUCT.md` (probe saves a read-only assessment and never edits the lab spec; no "No git hooks" line); four finished plans deleted; stale acceptance lines fixed; behaviour to preserve moved to `app/README.md`; Lens references removed (`just tools-preflight`) | `de3060b` |
| Tool pins used only by Lens removed from `mise.toml` | `00b6e90` |
| `AGENTS.md` routes UI work through `docs/macos-design-guidance.md` and points to `docs/decisions.md` | `9691784` |
| Cleanup step 3: `spike/app`, `spike/contract`, `spike/check-a1` and their recipes deleted; `spike/backend` and `spike/check-a2` kept for ChatGPT sign-in | `d6ea9c5` |

## To do, in order

1. **Cleanup step 4: delete most of `.scratch`** (about 3.4 GB). First check the sources the review could not confirm are covered by `docs/decisions.md`: per-app survey evaluations, the losing v1 design candidates, component maps, three renderer research folders and the stray `.impeccable/questions/`. Show the owner the exact deletion list before deleting. Keep `.scratch/tmp`, because launchers and preview scripts write there, but delete old logs, faux runs and downloaded skill copies inside it.
2. **Biome in Pi Agent IDE.** `.pi/pi-agent-ide/formatters.json` registers only SwiftFormat; add Biome for the TypeScript, JSON and renderer files `just check` gates.
3. **lefthook pre-commit hook.** Exact pnpm dev dependency; checks staged files only, because the full check takes about 45 s. `just check` stays the completion gate. Confirm pnpm 10 runs lefthook's install step.
4. **Steering text.**
   - Global `~/.pi/agent/AGENTS.md`: research documentation and source before fixing a failure; no trial-and-error patching.
   - Project skill `.pi/skills/agent-desktop/`: background-only desktop validation, loading version-matched guides with `mise exec -- agent-desktop skills get desktop` and `skills get platform`, the background-automation limits, and descriptive filenames for saved screenshots instead of UUIDs.
5. **`DESIGN.md`** with Impeccable's `document` mode, from the accepted native app rather than the mockups; owner reviews it. Then add it to the reading list in `docs/macos-design-guidance.md`.
6. **Fix the intermittent offscreen scroll test.** `OffscreenReadingTests.growthAboveUnchangedPassagePreservesItsViewportPosition` fails about 1 run in 7: after the test scrolls the reader to offset 1000, the reader returns to the bottom (5061) with no content-size change. Unknown whether the test navigates before the initial bottom-follow settles, or the app has a rarer form of the stale-bottom bug. Diagnose with `LH_SCROLL_TRACE` on failing runs and read the cause before changing code; add a deterministic regression test that fails first. Do not retry or loosen the test to hide it.
7. **Plan the real ChatGPT probe milestone** (`PRODUCT.md`): selected lab, real probe, saved read-only assessment. Port ChatGPT sign-in and the redacted live-request check from `spike/backend` and `spike/check-a2`; once version 1 has both, delete the rest of `spike/` (`docs/decisions.md` §5).
8. **Delete this file.**
