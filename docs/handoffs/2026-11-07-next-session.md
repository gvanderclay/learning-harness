# Handoff: next session (as of 2026-11-08)

Resume in `~/workspace/learning-harness`, in Orca. This is the
current state; the history behind it is in
`2026-11-06-teaching-check-flow.md`, and older sessions are searchable with
`orca search` (Hermes session
`local-5c1f759ff149e50b5ac7c50c836825127e16117d51e2927a28a058a6e5b20e0a`
before 2026-11-07).

## State

- `main` at be14fff, the only branch; no extra worktrees; tree clean before
  this commit. Last `just check`: passed on the code-colouring branch
  (cbdb05a); merged as 858e3f9 alongside a docs-only change, not rerun.
- Merged 2026-11-08: code colouring in lessons, highlight.js 11.12.0 common
  set, explicit fence language only, 64-entry highlight cache (858e3f9;
  Claude-built, Codex review clean). Owner: code style need not match
  LearnHarness (`decisions.md` §14, spec §11). Research:
  `docs/design/code-colouring-research-2026-11-08.md`. Not checked:
  light-mode pixels, WKWebView CPU on long streams.
- Earlier passes (polish, premium, Key idea sample) are merged; details in
  `decisions.md` §14 and git log. Demo: `docs/design/demo-2026-11-08/`.
- Not checked anywhere: light mode, narrow windows for most screens, real
  trackpad and IME input, VoiceOver.
- `main`'s `node_modules` now has highlight.js (a worker ran
  `pnpm install --frozen-lockfile`); `just app` failed before that.

## In flight

- None. Run `run_04117cafff48` (saved learning) has two completed read-only
  tasks: `task_b78ab574f598` design check (Claude) and `task_d86ad92c6352`
  HIG check (Codex). Run `run_11848ca54ac1` (code colouring) is complete.
- Their reports are in `/tmp/lh-specs/saved-list-shape-report.md` and
  `/tmp/lh-specs/saved-list-hig-report.md` (may vanish on reboot; the
  decisions they led to are below).

## Waiting on the owner

- Saved-learning sidebar details not yet asked (HIG view in brackets):
  ⌃⌘S as a standard command (HIG: yes, with View menu and toolbar toggle);
  date as system relative "Updated 2 hours ago" (HIG: system formatting);
  legacy lab probes stay in the start-screen disclosure only (HIG silent).
  Ask one at a time, or propose the HIG answers as one yes/no.

## Next

Milestone: **saved-learning sidebar** (Run `run_04117cafff48`). Owner chose
(2026-11-08) a sidebar only, no start-screen list, modelled on ChatGPT and
Claude for Mac plus a status line; apply the HIG fixes:

- Native two-column `NavigationSplitView`, sidebar **shown by default**,
  hideable (View › Show/Hide Sidebar, toolbar toggle), visibility remembered
  per window (`@SceneStorage`). Lesson column unchanged.
- Rows: title (full title accessible), second line in secondary text:
  status · "Updated <relative date>"; newest first. Status wording: "Waiting
  for your answer", "Reply stopped" (match existing app wording), none;
  "Plan to approve" only if the record holds plan-approval state (unchecked).
- Selection = this window's open session. Switching uses today's close and
  resume path (doesn't abort a turn; unchecked in `packages/session`);
  disable rows while opening. Refetch the list when a turn ends or a
  question appears.
- Empty sidebar points to starting new learning. No Open Recent menu.
- Record the owner's choice and the HIG reasons in `decisions.md` §14 and a
  DESIGN.md Entry/sidebar amendment.

First tasks:
1. Backend (Codex): a `waiting` status field on saved-learning summaries
   (record store + contract + regenerated OpenAPI, tests). Review: Claude.
2. App (Claude), `--deps` on 1: the sidebar per above, row-format and model
   tests first. Review: Codex. Then owner-assisted checks: narrow and
   full-screen, light and dark, restoration.
Optional first: a worker checks the current ChatGPT and Claude for Mac
sidebars (the coordinator described them from memory).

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
