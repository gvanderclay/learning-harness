# Handoff: next session (as of 2026-11-07, night)

Resume in `~/workspace/learning-harness`, in Orca. This is the
current state; the history behind it is in
`2026-11-06-teaching-check-flow.md`, and older sessions are searchable with
`orca search` (Hermes session
`local-5c1f759ff149e50b5ac7c50c836825127e16117d51e2927a28a058a6e5b20e0a`
before 2026-11-07).

## State

- Done 2026-11-07 evening: Key idea callout sample in the faux "Renderer
  checks" preview (380f501, Claude-built, Codex review clean). Claude Code
  workers ran `just check` and commits without prompts (Orca launches agents
  with full access; `.claude/settings.json` adds an allow-list as backup).
- Polish pass: Impeccable critique of the app (Claude, faux, dark only) in
  `docs/design/critique-2026-11-07.md`, 12 findings; screenshots were in
  `/tmp/lh-specs/shots/` (not kept). Owner said go and opened the UI to any
  pleasantness work (`decisions.md` §14). Wave 1: A answers (Claude), B reading
  look (Codex), C bugs (Codex), D display name (Claude): all merged after
  other-lab reviews (b2071bd; `just check` green). Review catches: Tab order
  from the inline Other field, an 18 px heading off the type scale, global
  margin resets hitting nested code and tool output, two scroll-state edge
  cases. Wave 2 merged (E grey check invitation, F Resume-first entry, G path
  chips + italic thinking). Second critique (`docs/design/critique-2026-11-07-second.md`)
  then H "Your answer" label, I stopped-reply wording + scrolling lab list,
  K "Connecting…" on open, J `just app` launches in the background
  (`LH_FAUX_FOREGROUND=1` for the owner). Real bugs found while deflaking and
  fixed: a reader scrolling up as a question card vanished was pulled back
  down (native scroll bridge, `decisions.md` §2); typing fast after
  Shift-Return lost the new line. Tests deflaked under load. All merged after
  other-lab reviews; `main` at 748c4de+.
- Not checked anywhere: light mode (per-app override didn't work), narrow
  window for most screens (the window manager reverts it), real trackpad and
  real IME input, VoiceOver. Worth an owner look at the computer.
- App-menu title stays "LearningHarness" (CFBundleName max 15 chars).
- Premium pass (`decisions.md` §14), all merged: motion (Reduce Motion
  safe), menus ⌘N/⌘./Continue/Help, window title and restoration with
  single-owner start recovery across windows, first-launch/empty/loading
  states, app icon "Page card" (Icon Composer), lesson font New York with sans
  learner text and tabular table numbers. Test infra: every offscreen WebKit
  wait is bounded; the Page Up race case uses real `pageUp:` unlocked and a
  computed move when the session is locked; `just app` launches in the
  background and sends a PID-targeted reopen so a window exists.
- Demo: `docs/design/demo-2026-11-08/demo.mp4` (+ `.gif`).
- Deferred by the owner: prose width (~70 ch with wide tables/diagrams;
  `decisions.md` §14). Owner's call, unasked: New York at weight 500 looks
  near-semibold in Key idea/stems. Optional ideas not started: About window,
  saved-learning list with titles/dates.
- Done 2026-11-08 (Run `run_11848ca54ac1`): code colouring in lessons with
  highlight.js 11.12.0, common set, explicit fence language only (858e3f9;
  Claude-built, Codex review clean after a nested-fence cache fix). Owner:
  code style need not match LearnHarness (`decisions.md` §14, spec §11).
  Research: `docs/design/code-colouring-research-2026-11-08.md`. Not checked:
  light-mode pixels, WKWebView CPU on long streams. Owner said not now to the
  live teacher session (2026-11-08).
- `docs/research/orca-harness-improvements-2026-11-08.md` is untracked and
  not the coordinator's; left alone.
- An Orca-usage review session (pi chat in this workspace) is writing
  `docs/orca-usage-review-2026-11-08.md`; read it before the next coordinator
  run.
- `main` is the only branch; there are no extra worktrees. The tree is clean
  after the commit that adds this file. `just check` passed on the last code
  change.
- The owner is often away from the computer (Orca mobile). Anything that
  needs them goes to them as a question; the rest continues.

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

## Open

1. **Next milestone: build steps and measured runs** (spec §3, §4.5–4.6,
   §12). Draft plan in `docs/build-measured-runs-plan.md` (five owner choices,
   workers W1–W4). Owner paused it 2026-11-07 ("not ready to do
   the whole thing"); polish comes first. Don't start it without approval.
2. **Owner-run, at the computer:** a live teacher session. It covers both watch
   items below and can double as increment 4's experiment
   (`goal-first-learning-plan.md`: real owner-run experiment and usefulness
   verdict pending). The coordinator can prepare scratch state and a run
   script beforehand. Before increment 4's run, these owner inputs are needed
   (`goal-first-learning-plan.md` "Owner-run acceptance" list and "Completion
   and limits"; `decisions.md` "Authorization"):
   - Agree the cache-stampede lab's missing `## Who writes` section. The plan
     proposes one split; the assistant must not fill it in.
   - Select Sol explicitly for the run; don't change the launcher's Luna
     default silently.
   - Inspect the map, check and lab chooser natively in light, dark and a
     narrow window, and judge whether the route and first teaching step are
     useful.
3. **Watch (copy rule; change nothing until they recur):**
   - Teacher cadence: twice the teacher's reply ended in prose where a check
     was due. The first time it announced "the next check" and stopped; the
     second time it wrote the check question as prose ("**Check your
     understanding:** …?") and stopped. Neither time did it call `quiz`, so
     the learner got the composer, not a check. Upstream has the same
     exposure; owner decision is to watch.
   - The prober asks a scope question before reading a file the learner named.
4. **Small items still pending:**
   - Optional grouping of the reading field and the check, or focusing the
     reading field when a check arrives: deferred until the owner has seen
     the composer change (`decisions.md` §13 "Not adopted"); a deviation
     that needs the owner's choice.
   - A dark and narrow-window look at the check area in the running app
     (dark was checked for reads and Settings only).
5. **Not checked:** today's rendering changes in light mode; upstream's
   `PathText` file-path chips, curly quotes around typed answers and italic
   thinking were not copied.
