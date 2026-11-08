# Handoff: next session (as of 2026-11-08, after sidebar follow-ups)

Resume in `~/workspace/learning-harness`, in Orca. This is the
current state; the history behind it is in
`2026-11-06-teaching-check-flow.md`, and older sessions are searchable with
`orca search` (Hermes session
`local-5c1f759ff149e50b5ac7c50c836825127e16117d51e2927a28a058a6e5b20e0a`
before 2026-11-07).

## State

- `main` at 69b8bab (plus this handoff commit), the only branch; no extra
  worktrees. `just check` exit 0 twice on 22a60ea (same tree as 69b8bab).
- Merged 2026-11-08, sidebar follow-ups (Run `run_9269a0cb4b4e`, Claude-built,
  Codex-reviewed):
  - e722401 (97cdf2f): sidebar row shows status and "Updated <relative>" on
    separate lines, no truncation at 260 or 200 pt; empty/unavailable
    sidebar messages wrap. The faint selected row was native inactive-window
    selection; unchanged.
  - 69b8bab: start screen's "Resume learning" card only for a current legacy
    probe (owner chose B; 67083d0, wording f3c3b85; `decisions.md` §14,
    DESIGN.md Entry). 22a60ea: `ReadingFieldKeyTests` OCR fixtures render on
    the real canvas with Aqua and DarkAqua pinned. They failed after the Mac
    auto-switched to Light (transparent capture, not a contrast problem).
    `revealingACheckKeepsItsLeadingEdge` now measures with a pixel scan.
- Checked offscreen: light, dark, narrow, wide. Checked live in background:
  View menu ⌃⌘S and toolbar toggle. Not checked: real full screen,
  key-window selection pixels, `@SceneStorage` sidebar visibility after a
  restored relaunch ("Close windows when quitting" is on; ⌥⌘Q can't be sent
  in the background), keyboard/VoiceOver traversal.
- Other OCR tests are not yet appearance-pinned; they may flip with the
  Mac's auto light/dark switch.

## In flight

- None. Run `run_9269a0cb4b4e` is complete (one failed task was a refused
  terminal reuse, redone as task_9a7482c31cd4).

## Waiting on the owner

- Sidebar acceptance at the Mac: full screen, active-window selection,
  hidden sidebar after relaunch (optional; owner said "Lgtm" to screenshots).
- A failed reply shows no sidebar status; add a `retry` status later? (FYI only)

## Next

No milestone is approved. Ask the owner: A pin appearance in the remaining
OCR tests (small, tests only), B build steps and measured runs (paused;
needs the owner's five choices in `docs/build-measured-runs-plan.md`), C live
teacher session at the computer, D something else.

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
