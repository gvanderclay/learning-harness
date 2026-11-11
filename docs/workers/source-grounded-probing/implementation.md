# SGP-I — implement source-grounded probing

## Task and authority

Implement the complete offline feature in `docs/source-grounded-probing-execution-plan.md` after the coordinator supplies an approval record, BASE_SHA and absolute worktree path. Read that plan in full and `docs/source-grounded-probing-plan.md`. Follow its fixed contracts, file allowlist, milestone order and A1–A13 acceptance matrix. If approval/path/SHA is absent, report BLOCKED without editing.

You are the only production writer. Do not merge/push or delegate. Deliver the whole text+PDF path, not a schema-only or prompt-only partial feature. Work in the assigned worktree; compare against BASE_SHA, not whatever main later becomes.

## Required reading before editing

Read `AGENTS.md`, `docs/spec.md`, `docs/learnharness-notes.md`, `docs/teaching-methodology.md`, `docs/decisions.md` §21 and the new approval record, and `docs/course-repo-plan.md`. Read every changed existing source file and immediate repair/projection/creation sibling in full before editing it. Use the admission report as a source map, not as permission to skip the relevant code.

Before prompt/tool changes, read the writing-for-agents skill and EXTENSION-TEXT reference, phase prompt README, full affected prompt composition and relevant LearnHarness files listed in behavior-plan §4. Check pinned reference SHAs. Copy unchanged method bytes; mark the approved source-preparation addition and reasons in spec §11/methodology. No new DeepTutor investigation or upstream dependency.

For Pi request/tool composition, inspect the installed workspace pi-agent-core 1.4.0 types and complete relevant prepareRequest/tool-execution path; don't assume the separately installed Pi coding-agent version is this dependency. Use supported hooks, no SDK patch. If Swift test fixtures change, load the Swift Testing/concurrency skills and read the fixture fully; production native code is outside scope.

## Implementation order

1. Run tools preflight and characterize historical prompt/tool/card behavior. Inventory affected new-create faux/client tests. Keep historical cases in explicit pre-feature fixtures; never add a production “old policy” create option.
2. Add behavioral RED tests for pre-admission, source-body eligibility and exact receipt matching. Preserve RED output. Implement contracts, provenance, shared pure admission/repair and typed recoverable refusals.
3. Complete text preparation, gap ask/consent, no-tools verifier and dynamic tools. Derive both leading declarations and executable tools from saved state before each request.
4. Complete PDF quote/canonical provenance, immutable new-create policy, integrations, private-output filtering, interruption/permission/budget cases and docs. Wire no auto-download or background task.
5. Finish A1–A13, format, commit reviewable coherent milestones, run full check to terminal, and freeze the final SHA.

Normalization and grading stay owned by questions. A record-level refusal must happen before a displayable card exists; a beforeToolCall refusal alone is insufficient. Tool results save accepted briefs/receipts; no mutable sidecar or second transcript. Source access checks stay at explicit tool-time boundaries; no precommit Settings await/denial witness. Existing pending questions and issued receipt semantics are not rewritten on grant removal.

## Scope, stop conditions and tests

The execution plan §5 is the complete allowlist. If a required file is missing there, stop and explain the exact needed change; do not widen it silently. Stop for a public contract/native design change, incompatible prompt preservation, unclear consent, unsupported SDK mechanism, changed guarantee or unreasonable schema expansion. Don't disable a test or weaken its assertion to keep old scripts passing.

Use synthetic text/PDF fixtures and faux runtimes only. Reuse test save-failure/cancellation seams. After each meaningful behavior change run its focused Node tests; for the final commit run `just fmt`, `git diff --check` and full `just check`. Formatting may touch only allowed files; revert only your accidental formatting changes, never the owner's work. All jobs must finish before DONE.

## Deliverable

Write `.scratch/reports/source-grounded-probing-implementation.md` with:
- DONE/BLOCKED, BASE_SHA, final SHA, branch/worktree and clean-status evidence;
- changed files/commits and mapping from logical contracts to actual schemas/helpers;
- A1–A13 → test names/commands/results; genuine behavioral RED then GREEN evidence;
- exact commands/exit codes/log paths for fmt/full check; no running jobs;
- any amended scope/owner decision, NOT CHECKED claims and remaining live acceptance.

Return a concise verdict with final SHA and report path. Your passing report is not independent approval; leave the branch/worktree intact for SGP-R/SGP-A.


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
