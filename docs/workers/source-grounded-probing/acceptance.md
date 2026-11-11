# SGP-A — independent faux acceptance and regression audit

## Task and preflight

Independently exercise the frozen implementation's observable behavior, not just its author's test inventory. Read `docs/source-grounded-probing-execution-plan.md` and behavior plan. The coordinator supplies CODE_BASE_SHA, BASE_SHA, IMPLEMENTATION_SHA and absolute implementation worktree. Verify HEAD/status and approval before work; no source edits or git-state changes. You must not be SGP-I.

Use current public Sessions/server APIs, faux runtimes and synthetic permitted text/PDF material. Don't import private internals just to manufacture an accepted brief or bypass creation policy. Keep newly written audit fixtures/tests under `.scratch/tests/source-grounded-probing/`; report/logs under `.scratch/reports/`. No real provider/app/desktop/course/settings access.

## Required independent scenarios

1. A new session receives an otherwise valid raw diagnostic before preparation: inspect persisted record, snapshot/history/events and reopen twice; there must be no answerable card. Confirm ungraded clarification still works.
2. Public faux text flow: real read → accepted brief → exact checker accept → later card → learner answer → adaptive next diagnostic. Repeat with recall and validate committed answer/order identity.
3. Synthetic PDF: verified quote can support a question; missing/unverified quote cannot. No semantic-model download occurs.
4. No-material and mixed-coverage cases: no silent grading; exact saved general-practice choice authorizes only its named scope. Selection plus nonblank Other and a changed scope fail.
5. Checker rejects/fails/aborts, a key/stem changes, or a same-batch/fake/reused receipt appears: no card or key leakage. Packet oversize rejects before auxiliary IO; third-request/repair/parallel budget behavior matches the fixed contract.
6. Interrupt after acceptance and before card publication; reopen does not run a model, exact unused receipt can be reused once, and an existing historical pending question remains unchanged. Test grant removal both before new verification and after receipt issuance.

Exercise A11 redaction at live deltas and reconnect/snapshot, using distinctive synthetic draft-key markers (not “sources contain the answer” as a leak criterion). Keep inspectable output key-free in the report.

## Regression replay

Where the public API remains compatible, run at least scenario 1 unchanged against the actual code baseline and implementation. Coordinate a separate baseline worktree with the coordinator; do not switch or alter the frozen implementation checkout. Use public imports available on both versions. Genuine baseline card creation is behavioral RED; a missing new export, type error or fixture setup failure is not. If replay cannot be made valid within this narrow scope, report NOT CHECKED and why; don't invent evidence or require broad harness changes.

## Gates and report

Run only the focused Node/faux audit commands you need; no parallel Swift/Xcode/full gates. Use `mise exec -- node --test <explicit audit paths>`. Reuse installed dependencies and existing synthetic/save hooks; no new package, hidden create toggle, owner corpus, timer framework or sleeps.

Write `.scratch/reports/source-grounded-probing-acceptance.md`: PASS/FINDINGS/BLOCKED, exact SHAs/worktrees, scenario-to-test/result mapping, request counts, RED/GREEN replay evidence or explicit limit, commands/exits, privacy observations and what remains unverified. A faux PASS does not establish real question quality, latency or interview calibration.

Return at most three sentences with verdict, SHA and report path. Corrections go through SGP-I, then require new exact-SHA review and affected acceptance reruns.


## Task-specific precedence

The task above narrows the inherited brief below. Put reports and logs under `.scratch/reports/` in the assigned worktree, not `/tmp/lh-reports/`: the owner's current filesystem rules forbid writes to /tmp. Reviewer/acceptance workers may write only their named .scratch artifacts and build/test artifacts, never tracked source or git state. Do not dispatch child workers; one coordinator owns the run. The coordinator is using the available Pi delegation runner because Orca CLI/tools are unavailable. Return via the normal delegate final message; Orca worker_done applies only if a real Orca preamble is provided, and no Task/Dispatch IDs should be invented. Wait for every started check to reach a terminal result before reporting completion.

## Inherited owner brief — included in full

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
