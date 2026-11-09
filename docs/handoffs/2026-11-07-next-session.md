# Handoff: next session (as of 2026-11-08, after measured runs and small fixes)

Resume in `~/workspace/learning-harness`, in Orca. This is the
current state; the history behind it is in
`2026-11-06-teaching-check-flow.md`, and older sessions are searchable with
`orca search` (Hermes session
`local-5c1f759ff149e50b5ac7c50c836825127e16117d51e2927a28a058a6e5b20e0a`
before 2026-11-07).

## State

- `main` at f0799d6 (plus this handoff commit), the only branch; no extra
  worktrees. `just check` exit 0 on f9bda59. Untracked `.impeccable/` is the
  owner's; leave it.
- Merged 2026-11-08, Run `run_ac2a04fba76c` (build steps and measured runs,
  plan `docs/build-measured-runs-plan.md`, `decisions.md` §17), all Codex-built,
  Claude-reviewed:
  - 3642a1a (W1): lab fragment `teacher-shared/30-learner-files.md` gains the
    Crux-vs-tooling help ladder, outcome (number or yes/no) + confidence % +
    because before a run, tutor's number private, learner explains the gap
    before one tagged transfer check, pasted or `read` evidence; spec §11 row
    updated; worker brief: Claude workers run long jobs in the foreground.
  - 284f170, 307ec1c (W2): faux `MEASURED_RUN_FIXTURE` through prediction,
    missing evidence, gap and both transfer mechanics, granted/denied reads.
  - ae6f57b (W3): Swift generated-client journey tests; owner runbook
    `docs/measured-run-runbook.md`.
  - 3b97b68: runbook points at the clean labs folder below.
- Merged 2026-11-08, Run `run_a9dfdb0a9d04` (small fixes, owner "B"):
  - 099f65e: sidebar status "Reply failed" (`waiting: "retry"`) for a failed
    tutor reply; exhaustive Swift mapping of the generated enum.
  - e541f15: one-item multi-select "I don't know" has an AX label and selected
    state; composer input-path tests. The grey Send arrow after agent typing
    did not reproduce offscreen; likely an inactive-window render delay, only
    when an agent types into a background window. Left alone (owner not asked).
  - f9bda59: New York at CSS 500 measured as the variable Medium axis (glyph
    width ~0.13% wider than named Medium 496, far below Semibold 568); no CSS
    change, recorded in `decisions.md` §14. `/tmp` citations in decisions
    replaced by their conclusions.
- Merged later on 2026-11-08 (Run `run_a9dfdb0a9d04`), from the owner's first
  real run (`software-learning`, session `learning_f7518da2…`):
  - 96a6add: the whole "How the tutor works" / "Legacy lab probes" line
    toggles, not just the chevron. Real-click check not done (owner).
  - 9aa1a9b: maps and lesson Mermaid diagrams get an expand control that opens
    a native zoom/pan sheet (copied from LearnHarness `plan-block.tsx`). Owner
    acceptance checklist: `/tmp/lh-reports/task_a756b1a34de4.md`.
  - f0799d6: `HANDOFF_TEXT` asks for the plan as "a short high-level overview
    of my course (a few sentences or a short list, not an essay), without
    restating what the map shows" (spec §11, `decisions.md` §18). Live tests:
    baseline `/tmp/lh-reports/task_7d4ee85a7d55.md` (plans 2.5–3.2k chars),
    after `/tmp/lh-reports/task_84857d3755b1.md` (0.5–0.9k chars). Watch: 1 of
    4 runs asked the plan question as plain text (no card); overviews dropped
    most "why this order". Broad goals still give 28–41-node maps.
  - `just check` exit 0 on f0799d6.
- `orca computer get-app-state` returns permission_denied to the coordinator
  and workers (2026-11-08) although permissions report granted; live replays
  drive the backend's HTTP API instead (`/tmp/lh-specs/live3/backend.mjs`,
  `lh.py`).
- Clean labs folder for the owner's trial (owner, 2026-11-08):
  `~/workspace/software-learning/cache-stampede`, a copy without old
  `sessions/` or `results/`; `~/workspace/legacy-labs` untouched (owner:
  keep it). Launch with `just app-live --labs ~/workspace/software-learning
  --model gpt-6.1-sol --mechanics choice`. Not a git repo yet.
- A Codex worker got `permission_denied` from `orca computer get-app-state`
  while `orca computer permissions --json` reported Accessibility granted
  (details in `/tmp/lh-reports/task_cc3d35041bc8.md`); unresolved.

## In flight

- None. Runs `run_ac2a04fba76c` and `run_a9dfdb0a9d04` have no running tasks.

## Waiting on the owner

- The measured-run trial, following `docs/measured-run-runbook.md`: add
  `## Who writes` to `software-learning/cache-stampede/spec.md` by hand first.
  Owner: "eventually".
- Sidebar acceptance at the Mac (full screen, active-window selection, hidden
  sidebar after relaunch): optional.
- Real-window checks: disclosure label click; diagram zoom sheet (checklist
  above).
- Narrower prose lines (~70 ch; "A" in the plan-text question): offered,
  not chosen. Optional "why this order" wording for the reminder (~$0.30 live
  test): offered, owner to judge after the next real run.

## Next

**Owner's measured-run trial, then act on what it shows.** Nothing to build
until the owner runs it. When they report: read their notes and, if they used
`--debug-capture`, `just debug-session <id> --labs ~/workspace/software-learning`;
judge against `decisions.md` §17 and the runbook; propose fixes under the copy
rule. Optional meanwhile, only if asked: make `software-learning` the default
labs folder, or `git init` it (course-repo plan wants a fresh history).

Notes for the coordinator, from 2026-11-08:
- Owner's rule for agents: use the best tool for the job; every merge still
  gets a review by a model that did not write it. Codex implements and Claude
  reviews is the default.
- Follow-ups: `orca orchestration send --to dispatch:<ctx>` (creates a
  follow-up task the worker can report on). `--to <worker handle>` delivers a
  plain message with no task, and the worker's `worker_done` is then rejected.
  `send` has no `--body-file`; use `--body "$(cat file)"`.
- Pi workers on a chosen model: `orca agent launch --agent pi --worktree
  name:<wt> --surface terminal`, then `orca terminal send` `/model
  <provider/id>`, then `worker-start --task … --terminal <handle>`. Orca
  refuses `--model` for pi and hermes.
- Hermes terminals fail Orca's readiness check; the owner stopped Hermes.
- Before removing a worktree, unregister its app:
  `lsregister -u <wt>/app/.build/xcode/Build/Products/Debug/LearningHarness.app`.
- Watch LearnHarness PR #480 / issue #482 each session; `../learnharness`
  pulls only over HTTPS while the SSH agent fails.

## Later (unchanged backlog)

- **Watch (copy rule):** teacher reply ending in prose where a check was due
  (seen in live run 1, twice); prober asking a scope question before reading
  a file the learner named; probabilistic early refresh not taught (both
  live runs).
- **Watch (copy rule), transfer:** the trial's transfer check restated the repair
  given just before it, testing recall rather than a new case. The lab fragment
  already asks for "a new case". If it recurs, read LearnHarness
  `src/agent/prompts/teacher/30-question-principles.md` in full and copy its
  new-application wording (713377f, lines 8–9; read in full for this note).
- **Watch (copy rule), run steps:** the tutor wrote its own ~20-line shell block
  instead of the lab's `just` recipes (`api-start`, `restart-api-flushdb`,
  `run-k6`, `tail-api-logs`). Possible fix: one clause in
  `packages/phases/prompts/teacher-shared/30-learner-files.md`, "prefer the lab's
  existing recipes when giving run steps", recorded with its reason in spec §11.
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
