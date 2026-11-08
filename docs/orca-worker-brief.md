# Orca worker brief

Paste this into every Orca worker spec, below the task itself. The coordinator
keeps project state in files (the current handoff in `docs/handoffs/`,
`decisions.md`, spec §11), so a worker needs no chat history.

## Limits (owner's standing rules)

- No live model calls: no `just check-live`, no `just login`, no real-provider
  app run. Use the faux server (`just app`, `scripts/faux-app.ts`).
- No system appearance changes.
- Don't take focus, pointer or keyboard input on the owner's desktop: no
  `--headed`, no `--restore-window`, no AeroSpace commands. `orca computer`
  acts in the background by default; `agent-desktop` is read-only for typing
  without `--headed` (`.pi/skills/agent-desktop/app-notes.md`).
- `just app` launches the faux app in the background (`open -g`); don't set
  `LH_FAUX_FOREGROUND=1`, which is for the owner. Check `lsappinfo front`
  before and after any launch; if the app comes to the front, stop it and ask.
- Prefer offscreen tests (`OffscreenReadingTests`, `ReadingFieldKeyTests`,
  `LessonContentTests` in `app/Package/Tests`). Use the running app only for
  what needs pixels, in your own faux instance; stop it when done.
- Steps that need the real Open panel (Add Folder…), a menu or a live run go
  back to the coordinator as a question; don't work around them.
- Follow `AGENTS.md`: read `docs/spec.md` first; copy LearnHarness
  (`../learnharness`, cite the file and line you read) and record any deviation
  with its reason in spec §11; check `docs/decisions.md` before reopening a
  decision; say plainly which claims you have not checked.

## Implementer workers

- Work only in your own worktree and only on the files the spec allows.
- Write the failing test first when the change has behaviour; show it failing.
- Claude Code workers: run long jobs such as `just check` in the foreground with a long timeout; don't end your turn or send worker_done while a job you started is still running.
- Gate: `just fmt`, then `just check` must pass. Commit on your branch with a
  message that says why. Don't merge or push; the coordinator merges after a
  review.

## Reviewer workers

- Read only: don't edit, stage, commit or change git state. `swift test
  --package-path app/Package --filter <name>` is fine.
- Review the stated diff against the stated intent and the upstream files.
- Run tests in the implementer's worktree named in the spec; the
  coordinator's worktree is on `main`. First check you have the commit under
  review:
  `cd <path> && test "$(git rev-parse HEAD)" = "<sha>" && test -z "$(git status --porcelain)"`.
  If it fails, `ask` and stop. Then
  `swift test --package-path app/Package --filter …` is fine.

## Report (`worker_done`)

Write the full report to `/tmp/lh-reports/<task id>.md` (`mkdir -p` the
folder). For an implementer: what changed (commits), evidence (test names,
command exit codes), what you did not check, open questions. For a reviewer:
findings with severity (bug / risk / nit), file:line, evidence and a suggested
fix, plus what you did not verify.

The `worker_done` body is at most three sentences, as Orca's preamble asks, and
starts with one verdict line, e.g.
`Verdict: DONE · SHA a1b2c3d · just check 0 · report /tmp/lh-reports/task_x.md`
or `Verdict: FINDINGS bug=1 risk=0 nit=2 · SHA a1b2c3d · report …`. Pass the
file with `--report-path`.

Use the Task and Dispatch IDs from the **latest** preamble you received:
follow-ups from the coordinator are new tasks. If Orca rejects a `worker_done`,
resend it once with the right IDs; the coordinator needs no notice.

A review with findings is a successful task. If the coordinator names a known
baseline failure, report `succeeded` with evidence that it fails the same way
on the base; any other non-zero `just check` is `failed`, unless the spec says
capturing it is the deliverable.
