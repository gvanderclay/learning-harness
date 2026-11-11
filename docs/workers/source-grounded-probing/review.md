# SGP-R — independent exact-SHA review

## Task and preflight

Review the complete implementation against `docs/source-grounded-probing-execution-plan.md`, the behavior plan and the coordinator's actual approval record. Coordinator supplies BASE_SHA, IMPLEMENTATION_SHA and the frozen implementation worktree. You must not be its implementation author.

Check HEAD equals IMPLEMENTATION_SHA and git status is clean before reviewing. Report BLOCKED if identifiers/approval are absent, HEAD differs or unexpected changes exist. Read the entire diff and every changed source file plus relevant sibling call paths in full. Do not change tracked source, stage/commit, switch branches or rewrite the author's report.

## Required review

- Check the file allowlist and explicit cost/method/historical-policy approval, spec §2/§11 and decisions §21 exception.
- Trace both MC and recall from source read through saved preparation/check receipt, assistant admission, normal answer, repair/invariants and teacher handoff.
- Verify actual delivered-body/PDF quote provenance, no model-path authority, same-batch exclusion, repeated call IDs, normalized key/face exactness, seeded shuffle and atomic single-use binding.
- Trace semantic rejection to a useful refusal with zero saved/visible/repaired cards; retain true missing-storage errors.
- Verify mixed coverage and canonical learner consent, especially fixed selection plus nonblank Other, changed target/scope, unsourced verifier contract and cross-mode receipt reuse.
- Trace tool-time grants and issued-receipt semantics honestly. No Settings/model IO in the pure reducer/repair, accidental grant broadening or new save-time witness mechanism.
- Check dynamic system declarations and executable tools agree on each saved-state submode; historical baseline prompt/tool bytes remain unchanged.
- Trace checker budget reservation, repair/parallel/exhaustion, Abort, usage/capture and shutdown. No hidden paid loop, PDF-reader impersonation or independent provider/credential path.
- Trace key/privacy projection for partial streams, generic tools/source reads, errors, history/snapshot/reconnect. A legitimate source fact is not itself a private-key leak.
- Check all new-create test/faux/client journeys use the real policy; old fixtures are not a blanket bypass. Read the tests rather than trusting reported counts.

Read project/spec/methodology/owner brief and relevant pinned upstream/installed SDK files before making parity/API claims. Distinguish semantic model judgment from deterministic proof.

## Validation and output

Run focused Node record/question/source/session tests as needed in the implementation worktree. Coordinate with SGP-A; do not run full Swift/Xcode gates concurrently. SGP-I owns the full pre-review gate, coordinator owns post-merge. You may request more evidence; don't infer a pass from a missing log.

Write `.scratch/reports/source-grounded-probing-review.md` with exact reviewed/base SHAs, tested commands/exits, CLEAN or FINDINGS counts (bug/risk/nit), each finding's file:line/evidence/fix, and NOT CHECKED. Leave source/git state unchanged.

Findings return to SGP-I; only a fresh exact-SHA review can approve a correction. Return a concise verdict and report path, not merge/push instructions.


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
