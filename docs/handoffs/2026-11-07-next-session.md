# Handoff: next session (as of 2026-11-08, after debug capture and flaky tests)

Resume in `~/workspace/learning-harness`, in Orca. This is the
current state; the history behind it is in
`2026-11-06-teaching-check-flow.md`, and older sessions are searchable with
`orca search` (Hermes session
`local-5c1f759ff149e50b5ac7c50c836825127e16117d51e2927a28a058a6e5b20e0a`
before 2026-11-07).

## State

- `main` at 2a028ae (plus this handoff commit), the only branch; no extra
  worktrees. `just check` exit 0 three times in a row on 2a028ae (load 6–11).
  Untracked `.impeccable/` (Impeccable skill state) is the owner's; leave it.
- Merged 2026-11-08 (Run `run_8a552dd103c3`):
  - 7910e6d: last OCR test (`collapsedCheckKeepsOpenBesideItsTitle`) pinned
    to Aqua and DarkAqua; every Vision OCR test is now appearance-pinned.
  - 0b66fb4: opt-in debug capture. `just app-live --debug-capture` (or
    `just app --debug-capture`) writes `requests.jsonl` and `events.jsonl`
    (0600) to `~/Library/Application Support/dev.learningharness.app/debug/<session id>/`;
    `just debug-session <id> --labs <dir>` renders a timeline. Codex build
    picked from four; `decisions.md` §15, spec §11, `app/README.md`.
  - e4e11b7, 5a15057: answer options, "I don't know", "Other" and the Why
    key's option labels in system sans; lesson prose and stems stay New York
    (`decisions.md` §16, DESIGN.md §Hierarchy). Multi-select "I don't know"
    is a native row like single-select.
  - 2a028ae: flaky `just check` fixed. Tests wait on real conditions; the faux
    launcher sends the background reopen only after `finishedLaunching`;
    `open -W` ESRCH on a fast-exiting app maps to exit 0; loading-spinner
    delay has a test-controlled clock (`ControlledLoadingDelay`). Opus build
    plus two Sol ports.
- Two live Sol sessions (owner-approved one-offs, no lab, simulated learner):
  reports `/tmp/lh-reports/task_d0915ef6bd8c.md` and
  `/tmp/lh-reports/task_24c13577950b.md`; captures for run 2 in the debug
  folder (session `learning_53f4a8ee230813aa757a4e3ec5e3e6f0`). Findings:
  method followed; 4 empty or "This session has been paused." teacher
  replies, each right after a learner answer, 0 reasoning tokens; reasoning
  near zero on most calls at `medium` (real, not a reporting artefact);
  cache hit 94.5 %.
- Empty reply after an answer is an upstream LearnHarness bug too (issue
  #482, #455); unmerged PR #480 proposes one auto-continue then Retry.
  Comparison: `/tmp/lh-reports/task_a915f08a7c88.md`. Owner: leave it unless
  the PR gets traction.
- Launch Services had 55 stale `dev.learningharness.app` registrations from
  deleted worktrees; unregistered. The Dock icon now shows for `just app-live`.

## In flight

- None. Run `run_8a552dd103c3` has no running tasks (failed tasks there are
  cancelled competitors or refused launches).

## Waiting on the owner

- Sidebar acceptance at the Mac (full screen, active-window selection, hidden
  sidebar after relaunch): optional.
- Their own session at the Mac (option C) to judge the teaching: whenever
  they are there.
- Small fixes, unapproved: Send arrow looked disabled after agent typing
  (unchecked with real typing); VoiceOver label for the one-item multi-select
  "I don't know" radio group; `decisions.md` §16 cites a `/tmp` evidence
  path; sidebar status for a failed reply; New York at weight 500 looks
  near-semibold.

## Next

**Build steps and measured runs, approved with the plan's recommended
defaults** (owner, 2026-11-08: "Handoff A with defaults"). Plan:
`docs/build-measured-runs-plan.md`; the five choices are its recommendations:
1 one measured run plus build-help doctrine, no agent-written code;
2 typed outcome + confidence % + because, no new tool;
3 tutor's number kept private by doctrine, not stored;
4 pasted results, plus `read` of learner-named run files in already-granted
folders (update spec §11's stale "no result-file reads" row);
5 learner writes predictions/observations and runs; tutor explains; no code
changes; owner adds the cache-stampede `## Who writes` section by hand.

First tasks (plan "Worker split"): record the approval and the five choices in
`decisions.md` and the plan's status line; then W1 (lab doctrine and docs) and
W2 (faux measured-run path) in parallel; W3 (Swift journey and owner runbook)
after W2; review per diff. Re-check the plan's file:line citations against
current code first (written 2026-11-07, before debug capture and the flaky
fixes).

Notes for the coordinator, from 2026-11-08:
- Owner's rule for agents: use the best tool for the job; every merge still
  gets a review by a model that did not write it. Owner added (same day):
  Codex/Sol implement and Claude reviews is a fine default.
- Pi workers on a chosen model: `orca agent launch --agent pi --worktree
  name:<wt> --surface terminal`, then `orca terminal send` `/model
  <provider/id>` (Shift+Tab for thinking level), then `worker-start --task
  … --terminal <handle>`. Orca refuses `--model` for pi and hermes. Don't
  start Pi from `terminal create`: it skips the pi-orca config.
- Hermes terminals fail Orca's readiness check; the owner stopped Hermes
  (Kimi uses their OpenCode Go quota). DeepSeek on Go is fine (cheap).
- Claude Code workers end their turn while a background job runs; tell them
  to poll their job output without ending the turn. Add this to
  `docs/orca-worker-brief.md`.
- Several builders on one Mac push load past 400; cap stressors and verify
  the winner's `just check` on a quiet machine.
- Before removing a worktree, unregister its app:
  `lsregister -u <wt>/app/.build/xcode/Build/Products/Debug/LearningHarness.app`.
- Watch LearnHarness PR #480 / issue #482 each session; `../learnharness`
  pulls only over HTTPS while the SSH agent fails.

## Later (unchanged backlog)

- **Watch (copy rule):** teacher reply ending in prose where a check was due
  (seen in live run 1, twice); prober asking a scope question before reading
  a file the learner named; probabilistic early refresh not taught (both
  live runs).
- Deferred: prose width (~70 ch); grouping the reading field with the check
  (`decisions.md` §13); About window.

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
