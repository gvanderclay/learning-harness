# Handoff: next session (as of 2026-11-08, after the sidebar)

Resume in `~/workspace/learning-harness`, in Orca. This is the
current state; the history behind it is in
`2026-11-06-teaching-check-flow.md`, and older sessions are searchable with
`orca search` (Hermes session
`local-5c1f759ff149e50b5ac7c50c836825127e16117d51e2927a28a058a6e5b20e0a`
before 2026-11-07).

## State

- `main` at d2f9a20 (plus this handoff commit), the only branch; no extra
  worktrees. `just check` on d2f9a20: exit 0 on the second run; the first run
  failed once in `AllowedFoldersViewTests.settingsLoadUsesDelayedProgressAndClearsItForAnEmptyList`
  (progress indicator still present at AllowedFoldersViewTests.swift:29), which
  passed 3/3 alone: a timing flake under load, unrelated to the sidebar.
- Merged 2026-11-08, saved-learning sidebar (Run `run_04117cafff48`):
  - 8014f3d: optional `waiting` (`answer` | `reply`) on saved-learning
    summaries, from shared `packages/record/src/recovery.ts` (Codex; Claude
    review clean). No plan-approval marker exists in the record.
  - d2f9a20: native `NavigationSplitView` sidebar, shown by default, ⌃⌘S /
    View menu / toolbar toggle, `@SceneStorage` visibility; rows "Waiting for
    your answer" / "Reply stopped" · "Updated <relative>"; selection = open
    session (switching doesn't abort a turn, verified by Codex); start
    screen's closed "Saved learning" disclosure removed; refresh races fixed
    in two fix rounds (second approved by the owner). `decisions.md` §14 and
    DESIGN.md amended. Claude-built, Codex review PASS on fb91728.
- Owner looked at dark-mode screenshots
  (`.scratch/tmp/ui-validation/sidebar-dark-*.png`, seeded faux records, from
  55a9d53) and said "Lgtm".
- Not checked anywhere: light mode, narrow and full-screen windows, the View
  menu and ⌃⌘S, sidebar visibility after relaunch, real trackpad and IME
  input, VoiceOver.

## In flight

- None. Run `run_04117cafff48` (saved-learning sidebar) is complete; all ten
  tasks completed.

## Waiting on the owner

- Sidebar acceptance at the Mac (⌃⌘S, narrow/full-screen, light, relaunch):
  asked A now / B later / C skip; owner answered "Lgtm" to the screenshots
  only.
- Start screen still shows the "Resume learning" card, duplicating the
  sidebar's top row: keep or remove? (unasked beyond an FYI)
- Selected-row highlight is faint; the selected row's date truncates
  ("Updated 33 sec…"). Change? (FYI only)
- A failed reply shows no sidebar status; add a `retry` status later? (FYI
  only; additive enum.)

## Next

No milestone is approved. Ask the owner which to start: A sidebar follow-ups
above (small app task, Claude, review Codex), B build steps and measured runs
(paused; needs the owner's five choices in `docs/build-measured-runs-plan.md`),
C live teacher session at the computer, D something else.

## Later (unchanged backlog)

- **Build steps and measured runs** (spec §3, §4.5–4.6, §12): draft plan in
  `docs/build-measured-runs-plan.md`, five owner choices. Paused by the owner;
  don't start without approval.
- **Live teacher session at the computer** (owner said not now, 2026-11-08):
  doubles as increment 4's experiment. Needs the owner to agree the
  cache-stampede `## Who writes` section (assistant must not fill it), select
  Sol explicitly, and inspect map, check and lab chooser in light, dark and
  narrow.
- **Watch (copy rule):** teacher reply ending in prose where a check was due
  (twice, no `quiz` call); prober asking a scope question before reading a
  file the learner named.
- Deferred: prose width (~70 ch); grouping the reading field with the check
  (`decisions.md` §13); About window. Owner's call, unasked: New York at
  weight 500 looks near-semibold.

## How work runs

- One coordinator session plans, writes worker specs, starts workers, merges
  and reports. It keeps its own context small and starts fresh per milestone.
- Implementers: `orca orchestration worker-start --worktree new-top-level`,
  one task each, gated on `just check`.
- Every diff gets a review by the other lab before merge (Claude-built →
  `--agent codex`, Codex-built → `--agent claude`). One fix round: send the
  findings to the same implementer, then the same reviewer checks the fix. If
  the reviewer still has findings, stop and ask the owner one short question
  instead of starting a second round. Report real findings to the owner.
  Each review spec names the implementer's worktree path and the full commit
  SHA under review.
- Every spec includes `docs/orca-worker-brief.md`: the owner's limits (no
  live model calls, no appearance changes, no focus, pointer or keyboard input
  on their desktop, offscreen tests first), gates and report format.
- Workers report a one-line verdict and put the full report in
  `/tmp/lh-reports/<task id>.md`; read that file only when the verdict has
  findings or a failure.
- One Run (`orca orchestration run-create --objective …`) and one fresh
  coordinator session per milestone; update this handoff before handing over.
  At a milestone end (or when the owner types `/handoff`), follow
  `.pi/prompts/handoff.md`: it updates and commits this file, then starts the
  next coordinator with `orca agent launch --agent pi`, which follows
  `.pi/prompts/continue.md`.
- Create dependent tasks up front with `--deps`; on each wake start what
  `task-list --ready` shows.
- Owner decisions: end your turn with the question as the first line, under
  180 characters, with lettered options ("Needs you — font: A system,
  B New York, C both?"); that line is the phone notification. Also run
  `worktree set --worktree current --workspace-status in-review --unread
  --comment 'Needs you: …'`, and clear it with `--read` once answered. Gates
  don't show on the phone or desktop and are refused while a worker is on the
  task, so use `gate-create` only as a record on a task that hasn't started.
  Other messages start with "FYI:" and cover merges, findings, failures and
  milestones, not every wake; plain words, few at a time (the owner reads on a
  phone). A pi chat session's turn-end reached the owner's phone
  (2026-11-08); whether it showed the message text is unconfirmed.
- Every commit merged to `main`, however small, gets the other lab's
  confirmation. Label implementer cards: `worker-start … --comment "<task> ·
  <agent> · review: <other>"`. Omit `--repo` for same-project worktrees.
- Don't promise timed checks; Orca wakes you only on mail.
- Read `orca skills get orchestration --reference references/coordinator-loop.md`
  and `gate-create --help` before relying on them. Lessons from the
  2026-11-07/08 run: `docs/orca-usage-review-2026-11-08.md`.
- App checks: `orca computer` types into the app in the background (click the
  field by coordinates, then `type-text`; `hotkey Shift+Return` works).
  `agent-desktop` reads and presses but can't type without `--headed`. Details
  in `.pi/skills/agent-desktop/app-notes.md`; use your own faux instance
  (`just app`) and stop it after.

## Decided; don't reopen without new evidence

- No idle timeout for a silent model stream (owner, 2026-11-07); the learner
  uses Abort, then Continue, as upstream.
- The learner's own text renders as typed (messages, thinking, typed answers,
  Other), copied from LearnHarness; tutor text stays markdown.
- The Other answer is one line and Return submits, copied from LearnHarness.
- Accessibility work is for agent operability, not VoiceOver.
