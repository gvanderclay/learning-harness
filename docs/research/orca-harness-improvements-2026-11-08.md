# Orca harness improvements: research, 2026-11-08

> **Status (2026-11-08):** adopted so far — file-based reports with a
> three-sentence `worker_done` (`53bd927`, `29acea7`) and one fix round before
> asking the owner (`6c6a4e8`; stricter than the 3-round cap proposed in §2.5,
> after a Reddit report from an Orca user). Earlier, `166c267` adopted the
> usage review's per-milestone Runs, DAG, labels and other-lab rule. Not yet
> adopted: reviewer SHA check, the gate-rule correction in §2.2, `orca.yaml` /
> `.worktreeinclude`, and the §5 tests.

Inputs: `docs/orca-usage-review-2026-11-08.md`, `docs/orca-worker-brief.md`, the
handoff's "How work runs", `AGENTS.md`, Orca 1.4.251's own guidance (`orca
skills get orchestration` plus the four references, `orca skills get orca-cli`,
and `--help` for `orchestration`, `worker-start`, `gate-create`, `gate-*`,
`send`, `task-*`, `ask`, `run-create`, `worker-keep-open`, `worker-release`,
`check`, `inbox`, `worktree set`, `automations create`). I also read Orca's
source at tag `v1.4.251` (shallow clone in the Hermes scratch dir, commit
`a162e08`, 2026-11-06). No repo file other than this one was changed. No
state-changing `orca` command was run.

Labels: **verified** = official docs or source code; **reported** =
practitioner anecdote; **speculative** = my idea. Topics 2–8 were researched
by four parallel research agents. I spot-checked three of their key sources
(arXiv 2607.21656, arXiv 2608.27442 and pi's compaction docs) and they match.
I did not re-read the rest. Reddit blocked browser access part-way through
("blocked by network security"), so Reddit coverage is thin (see §6).

## 1. Summary

1. **Decision gates are invisible on the phone and on the desktop.** In
   1.4.251 nothing in `mobile/` or `src/renderer/` references them, so gates
   are CLI/database only. `gate-create` also **refuses a task that has an
   active worker**. Treat a gate as a durable record on a not-yet-started
   task, not as a way to reach the owner. (verified, source)
2. **The coordinator's turn-end message is what reaches the phone.** Orca
   sends no phone push when a worker finishes ("coordinator-only news"). The
   coordinator's own finished turn does push, and the body is its last
   message cut to **180 characters**. Put the ask in the first 180
   characters. (verified, source)
3. **`--unread` shows an amber bell and a bold name in the mobile list, but
   sends no push.** (verified, source)
4. **Orca's worker preamble already asks for a three-sentence `worker_done`
   body.** Our brief's longer report list overrides it, and that produced the
   181k characters of mail. Align the brief with the preamble and put detail in
   `--report-path` files. (verified, source)
5. Fresh coordinator session per milestone, state held in files and the Orca
   task DAG, and file-based reports are the documented practice at Anthropic
   and OpenAI. Keep review change 1 and strengthen changes 3 and 4.
6. Review loop:
   - Warm implementer for fixes, a fresh other-lab reviewer, and binding to the
     reviewed SHA.
   - Cap rounds at about 3. A benchmark shows multi-round LLM review degrades
     as rounds add up.
   - Cross-model review helps, but one controlled study found it asymmetric
     (Claude reviewing Codex helped; the reverse hurt). Keep both directions,
     log the outcomes and decide later.
7. **Biggest new idea:** an `orca.yaml` plus `.worktreeinclude` to give each
   worktree an APFS-clone of `app/Package/.build` (2.2 GB, 38k entries,
   measured). Each new worktree then starts warm instead of cold. Unverified
   whether SwiftPM reuses the clone (absolute paths), so it needs one test.
8. For locked-screen and focus problems:
   - XCUITest cannot run on a locked session (Apple staff).
   - Keep offscreen tests and gate GUI tests on lock state.
   - Treat "Running Background" as an environment skip.

## 2. The review's top 5 changes

### 2.1 One Run and one fresh coordinator session per milestone — **keep**

What the internet says:
- Anthropic: compaction "doesn't always pass perfectly clear instructions to
  the next agent". Its long-running harness has a fresh context read a
  progress file plus git history (verified, [A2]). A context reset with a
  structured handoff beats in-place compaction on very long runs (verified,
  [A3]). Over-aggressive compaction loses details whose importance shows up
  later (verified, 2025-09, older than 12 months, [A1]).
- Claude Code docs: write `SPEC.md`, then "start a fresh session to execute
  it". After two failed corrections, `/clear` (verified, [A5]). After
  compaction, only CLAUDE.md, memory, plans and a few files are re-injected.
  Conversation content such as worker reports is only summarised (verified,
  [A6]).
- OpenAI Codex long-horizon recipe: spec, a milestone `Plan.md` with
  validation commands, an `Implement.md` runbook, and `Documentation.md` as
  shared memory (verified recipe, one author's demo, 2026, [A8]).
- pi auto-compacts only when `contextTokens > contextWindow - reserveTokens`,
  with a 16,384 default reserve (verified, [A7]). The context therefore grows
  almost to the full window before pi acts, which is consistent with the
  328k. That this was the cause is speculative; I did not read the pi
  settings.
- Orca: a later `run-create` keeps earlier Runs and their mail still wakes
  you. Use `--run <id>` for an older Run (verified, `coordinator-loop.md`).
  Orca keeps the task, dispatch and gate state on disk.
  [#9228](https://github.com/stablyai/orca/issues/9228) (open, 2026-07-17)
  asks for full restart reconstruction, so don't expect a new coordinator to
  get every in-memory detail back. The handoff file stays the source of truth
  (verified issue text).

Change it slightly: make the milestone boundary explicit, and also set a
context budget.

```text
# at a milestone boundary (coordinator, last turn of the session)
1. Update docs/handoffs/<date>-next-session.md: State, Open, Pending owner
   decisions (with gate ids), Runs (run id per milestone).
2. Commit it. End the session.
# new session, first turns
orca orchestration run-create --objective "Premium pass (decisions §14)"
orca orchestration task-list --run <previous_run_id> --brief   # only if needed
```

Rule: "When your context passes ~150k tokens or a milestone ends, update the
handoff and ask the owner to start a fresh coordinator." The 150k threshold is
speculative; pick any number well below the 1M window.

### 2.2 Owner decisions as gates plus an attention flag — **change**

What the source says (all verified at v1.4.251):
- **Gates have no UI.** `decision_gate`, `gateList` and similar appear only
  under `src/main/runtime/orchestration`, `src/cli` and `src/shared/rpc-contract`.
  There are none in `mobile/` or `src/renderer/` (grep at tag v1.4.251).
  Nothing pushes a notification when a gate is created. The owner cannot
  see or resolve a gate from the phone.
- **`gate-create` fails on a running task.** It throws `task_not_startable`
  ("cannot open a gate while supervised Dispatch … is active") and otherwise
  moves the task to `blocked`. `gate-resolve` moves it to `ready`
  ([decision-gate-store.ts](https://github.com/stablyai/orca/blob/v1.4.251/src/main/runtime/orchestration/db/decision-gates/decision-gate-store.ts)).
  So a gate only works on a task that was created with `task-create` and has
  not started. That fits a DAG, not a running font worker.
- **Phone pushes come from three notification sources**: agent task complete,
  agent needs input, and terminal bell
  ([notification-source-gate.ts](https://github.com/stablyai/orca/blob/v1.4.251/src/shared/notification-source-gate.ts)).
  - A dispatched worker's finished turn is "news for the agent it reports
    to", so it doesn't reach the owner unless it leaves a prompt
    ([dispatched-worker-attention.ts](https://github.com/stablyai/orca/blob/v1.4.251/src/shared/dispatched-worker-attention.ts)).
  - The coordinator has no parent, so its own finished turns do push.
  - The body is the last assistant message, cut to 180 characters
    ([notification-options.ts](https://github.com/stablyai/orca/blob/v1.4.251/src/main/ipc/notification-options.ts)).
  - There is a 5 s cooldown per state and workspace
    (`notification-burst-cooldown.ts`).
  - I did not establish whether Orca's pi integration supplies the last
    assistant message. It has a pi status extension (`src/main/pi/`), but I
    found no `lastAssistantMessage` there. Test T3.
- **`--unread` is shown on the phone but doesn't push.** The mobile worktree
  row draws an amber bell and bolds the name when `unread`
  ([WorktreeListRow.tsx](https://github.com/stablyai/orca/blob/v1.4.251/mobile/src/components/WorktreeListRow.tsx)
  L114–148). I found no push source for it.
- The mobile docs list push "when an agent finishes" and replies to waiting
  agents; gates aren't mentioned (verified, [O2]).

What practitioners do (reported):
- Send push only for state changes (done, blocked, failed, needs decision),
  one actionable line each, and answer through a two-way channel ([P3]).
- Batch answers rather than per-agent pings ([P5]).
- A per-event "Done" push from every background wake was a real complaint in
  T3 Code ([P6], snippet only).

New rule:
- The coordinator **ends the turn** with the question as its first line, under
  180 characters, with lettered options: `Needs you — font: A system, B New
  York text, C New York all?`. The phone push carries exactly that.
- At the same time, mark the workspace:
  `orca worktree set --worktree current --workspace-status in-review --unread --comment "Needs you: font A/B/C"`.
  Clear it on the answer with `--read --workspace-status in-progress`.
- Use a gate only when the blocked work is a pre-created, unstarted task:
  ```text
  orca orchestration task-create --spec-file /tmp/lh-specs/font.md --task-title "Font pass · Claude · review Codex"
  orca orchestration gate-create --task task_<font> --question "Font A/B/C?" --options '["A","B","C"]'
  # after the owner answers in chat
  orca orchestration gate-resolve --id gate_<id> --resolution "B (owner 07:11 CST)"
  orca orchestration worker-start --task task_<font> --worktree new-top-level --agent claude --name font
  ```
  Value: `gate-list --status pending` in a fresh session shows what is still
  waiting on the owner.
- Status-only turns (nothing needed from the owner) start with `FYI:` so the
  owner can tell them apart on the lock screen. Each such turn still pushes, so
  keep them to merges, findings and milestones (speculative).

### 2.3 A task DAG for ordered work — **keep**

- Verified (source): a task created with unfinished `--deps` starts as
  `pending`. It is promoted to `ready` when its last dependency completes
  (`promoteReadyTasks` in
  [task-store.ts](https://github.com/stablyai/orca/blob/v1.4.251/src/main/runtime/orchestration/db/tasks/task-store.ts)).
  `task-list --ready` therefore needs no bookkeeping from the coordinator.
- `worker-start` also accepts `--deps` and `--parent` (verified, `--help`).
- Limits (verified issues, open):
  - Deps can't be edited after creation
    ([#7430](https://github.com/stablyai/orca/issues/7430)).
  - There is no `cancelled`/`superseded` state
    ([#14548](https://github.com/stablyai/orca/issues/14548)). The help's
    workaround: stop the worker, then
    `task-update --id <t> --status failed --result cancelled`.
- Practitioners dispatch from a ready queue instead of the orchestrator's
  memory (Apra fleet's `bd ready`, beads) (reported, [B1], [A9]).
- The review's point stands: fix rounds can't be predeclared, but **the review
  can**. Pre-create "Review G (Codex)" with `--deps '["task_G"]'`. When G
  completes, it shows in `task-list --ready`.

Example:
```text
orca orchestration run-create --objective "Polish wave 3"
orca orchestration task-create --spec-file /tmp/lh-specs/g.md --task-title "G chips · Codex" --deps '["task_B"]'
orca orchestration task-create --spec-file /tmp/lh-specs/g-review.md --task-title "G review · Claude" --deps '["task_G"]'
# each wake:
orca orchestration task-list --ready --brief
orca orchestration worker-start --task <id> --worktree new-top-level --agent codex --name g-chips --comment "G chips · Codex · review: Claude"
```

### 2.4 Leaner wake handling — **keep, and make it stronger**

- Verified (source): Orca's injected preamble tells every worker:
  - "--body is three sentences: what you did, what you found, what is left."
  - "Add --files-modified or --report-path only with real values."
  - The coordinator "needs no progress updates unless the task asks."

  ([preamble.ts](https://github.com/stablyai/orca/blob/v1.4.251/src/main/runtime/orchestration/preamble.ts)
  L64–99.)

  Our brief's "Report" section asks for more (commits, evidence, unchecked
  claims, open questions, findings with file:line). Workers followed the brief
  and sent the long version in the body.
- Anthropic's multi-agent system has subagents write to external storage and
  return "lightweight references" (verified, 2025-06, older, [A4]).
- The Claude Code issue [#30396](https://github.com/anthropics/claude-code/issues/30396)
  shows large subagent results filling the parent until `/compact` failed
  (reported, 2026).
- Counterpoint: one Orca user wants the reviewer's verdict to *be* the body,
  so the coordinator doesn't have to trust a worktree file
  ([#23845](https://github.com/stablyai/orca/issues/23845), open, 2026-09-29;
  verified issue text). Compromise: the body carries the machine-readable
  verdict line and the file carries the detail.

Rule and example (worker side):
```text
mkdir -p /tmp/lh-reports
# write the full report to /tmp/lh-reports/<task_id>.md, then:
orca orchestration send --type worker_done --task-id <latest task id> --dispatch-id <latest dispatch id> \
  --outcome succeeded --subject "G chips: done, 2 commits" \
  --body "Verdict: DONE. SHA a1b2c3d. just check 0. Unchecked: light mode. Report: /tmp/lh-reports/task_x.md" \
  --report-path /tmp/lh-reports/task_x.md --files-modified "app/Package/Sources/…"
```
Coordinator: read the report file only for findings or failures, with `grep`
or `sed -n`, never the whole file by default.

Use `/tmp/lh-reports`, not the worktree, so reports survive
`worktree rm --delete-branch`. Clean it per milestone (speculative).

### 2.5 Review-loop hygiene — **keep, and add SHA binding and a round cap**

What the internet says:
- **Fresh reviewer.** Claude Code docs: "A fresh context improves code review
  since Claude won't be biased toward code it just wrote" (verified, [A5]).
  Anthropic: self-evaluation "confidently praise[s]" its own work, and a
  separate skeptical evaluator is easier to tune (verified, [A3]).
- **Warm implementer for fixes.** The Apra doer–reviewer loop: the same doer
  fixes, the initial review is fresh, a re-review resumes the reviewer, and the
  loop stops at 3 cycles and escalates to the user (reported, [B1]). Orca's
  skill: "Send fixes to a worker" (verified).
- **Many rounds hurt.** MCR-Bench (ISSTA 2026, 2,269 multi-round reviews):
  LLM review performance degrades "significantly as the number of interaction
  rounds increases". The failure modes include cross-round temporal
  misalignment, i.e. re-flagging defects that are already fixed (verified
  abstract, 2026-08-27, [B2]). Other loops cap rounds: clocoloop at 5,
  spec2commit at 10, Apra at 3 (reported, [B3], [B4]).
- **Wrong checkout.**
  - Apra compares the reviewer's `git rev-parse HEAD` with the doer's HEAD
    before review: "SHA mismatch means the review covers the wrong diff"
    (reported, [B1]).
  - The GSD issue documents an orchestrator whose cwd silently drifted into a
    worktree (reported, [B5]).
- **Stale task ID.** Orca's preamble says a follow-up "arrives here as a fresh
  preamble and TASK block; follow it under its new Dispatch", so the newest
  preamble's IDs are always the right ones (verified, `preamble.ts`
  L136–137).
- **Stale base.** Orca injects a "BASE DRIFT" section when the worktree is
  behind its base (verified, `preamble.ts` L217–229). It applies at
  dispatch, so a follow-up `send` after `main` moved gets it again only if
  the drift exists at that time. That last point is speculative; not tested.

Rules:
- Every review spec names the **implementer worktree path and the full SHA**.
  The reviewer starts with:
  ```sh
  cd <implementer worktree> && test "$(git rev-parse HEAD)" = "<full sha>" && test -z "$(git status --porcelain)"
  ```
  If that fails, the reviewer sends `ask` and stops.

  Alternative when the implementer may still be editing:
  `git worktree add --detach /tmp/lh-review/<sha> <sha>`. That needs
  `.build` set up, so it's slower.
- Re-review goes to the **same reviewer** with an explicit list of prior
  findings and their status (fixed, won't fix, open) plus the new SHA. After
  round 3, the coordinator stops and asks the owner.
- Approval is bound to a SHA. Merge with `git merge --ff-only <reviewed sha>`
  only while `main` is still the base that was reviewed. Otherwise the rebase
  is re-checked: `just check` plus a one-line confirmation from the same
  reviewer (speculative policy built on Git and GitHub merge-queue docs,
  [W5], [W6]).
- Keep "even one-line follow-ups get other-lab confirmation". The cheap form
  is a `send` to the existing reviewer with the diff (`git show <sha>`) and
  "confirm or flag" (speculative).
- On a rejected `worker_done`, check
  `orca orchestration inbox --terminal run:<run_id> --limit 5` before writing
  a correction. The worker usually resends on its own (verified behaviour in
  the review, L537–542).

## 3. New ideas not in the review, ranked by impact ÷ effort

| # | Idea | Impact | Effort | Label |
|---|---|---|---|---|
| 1 | **The first 180 characters of a coordinator turn are the phone push.** Start with `Needs you —` or `FYI:` and stop sending per-wake chatter. | High | Very low | verified mechanism, speculative rule |
| 2 | **Warm SwiftPM builds per worktree:** `.worktreeinclude` lists `app/Package/.build`. On APFS it is a clone-copy (no byte cost; budget 50,000 entries; `.build` has 38,069). Add an `orca.yaml` setup (`pnpm install --frozen-lockfile`) with `setupAgentStartupPolicy: wait-for-setup`. Don't use `worktree.sharedDirectories` for `.build`: it is always a link, so concurrent builds would share one locked scratch dir. | High (29 cold 2.2 GB builds last night) | Low, plus one test (T4) | verified Orca mechanism ([O3]); whether SwiftPM reuses a cloned `.build` at a new path is **unverified** (clang module caches embed absolute paths) |
| 3 | **Run the post-merge `just check` as a worker** (`worker-start --worktree current --agent codex --task-title "main gate after G"`), so the coordinator's turn doesn't block for 2 minutes while mail queues. | Medium | Low | speculative. Caveat: the gate builds in the coordinator's worktree; don't merge during it |
| 4 | **Lock-state gate for GUI and pixel steps.** XCUITest cannot run on a locked session ("no native way", Apple staff, [M3]). `Timed out while enabling automation mode` means zero tests ran ([M4], reported). The brief should say: if the session is locked, skip pixel steps, report "not run: locked", and don't call it a failure. | Medium | Low | verified (Apple forum) + speculative rule |
| 5 | **Review outcome log.** One line per review in a file (direction, round, real findings, false positives, minutes). Evidence on cross-model review is mixed: the controlled study [R1] found Claude→Codex review helped (71.6%→89.7%) while Codex→Claude hurt (91.4%→82.8%), on single-file problems with no test execution. Measure before changing the pairing. | Medium | Low | verified study, speculative policy |
| 6 | **Implementer card labels at start:** `--comment "G chips · Codex · review: Claude"` and `--display-name`. Readable on the phone list. | Low–medium | Very low | verified flags |
| 7 | **Check that a fresh worker really started.** [#13488](https://github.com/stablyai/orca/issues/13488) (open) reports `worker-start --worktree new-child --agent claude` returning `ready`/`input_accepted` while the prompt sat unsubmitted. It didn't bite last night (new-top-level). If a worker is silent long after start, `worker-read --dispatch <id>` once, rather than waiting. | Low–medium | Very low | reported issue |
| 8 | **Screenshots to the phone.** 1.4.251 has phone→agent attachments only. 1.4.252 (2026-11-07) says the phone "renders … images" in Markdown chat ([O5]). Test whether a coordinator message with a Markdown image reaches the phone (T7). Fallback: ntfy `curl -T shot.png ntfy.sh/<topic>` ([M1]). That is a third-party service, so it is the owner's call. | Medium | Low (after upgrade) | verified release note, speculative use |
| 9 | **Orca automations as a timer.** `orca automations create --trigger "*/30 * * * *"` exists (verified `--help`), but it starts a *new* agent session. It doesn't wake the coordinator. Not worth it. The "check in 30 min" promise should just be dropped. | Low | — | verified flags, recommendation: don't |
| 10 | **Feature requests to Orca (don't build around them):** gates shown and resolvable on mobile with option buttons; a push for `--unread`; `task-update --deps` (#7430); cancelled state (#14548); worker attention when a turn ends without `worker_done` (#37040); a worked example with acceptance and merge gates (#23823). | — | Filing only | feature requests |

Comparable tools worth borrowing from (from the tools subagent, verified docs, [T1]–[T6]):
- Conductor's setup/run/archive script lifecycle, which becomes idea 2.
- Cursor background agents attach screenshots, video and logs as proof of
  work. That means: require evidence paths in reports.
- Devin wakes the coordinator on child completion or input needs, which Orca
  already does.
- Amp and Claude Code subagents return summaries only, the same as idea 4
  in §2.4.
- Vibe Kanban shut down (2026-04-10) and Crystal is deprecated (2026-02).
  They're not alternatives.

## 4. Proposed edits

### 4.1 `docs/orca-worker-brief.md`

```diff
@@ ## Limits (owner's standing rules)
 - Prefer offscreen tests (`OffscreenReadingTests`, `ReadingFieldKeyTests`,
   `LessonContentTests` in `app/Package/Tests`). Use the running app only for
   what needs pixels, in your own faux instance; stop it when done.
+- If the Mac's session is locked, skip pixel and running-app steps and report
+  them as "not run: session locked"; that is not a failure. Never call
+  `NSApp.activate`, `makeKeyAndOrderFront` or `osascript … activate` to get
+  around it.
@@ ## Implementer workers
 - Gate: `just fmt`, then `just check` must pass. Commit on your branch with a
   message that says why. Don't merge or push; the coordinator merges after a
   review.
+- If the coordinator names a known baseline failure, report `succeeded` with
+  evidence that it fails the same way on the base; any other non-zero
+  `just check` is `failed`.
@@ ## Reviewer workers
-- Read only: don't edit, stage, commit or change git state. `swift test
-  --package-path app/Package --filter <name>` is fine.
+- Read only: don't edit, stage, commit or change git state.
+- Review the checkout the spec names. Start with
+  `cd <worktree> && test "$(git rev-parse HEAD)" = "<sha>" && test -z "$(git status --porcelain)"`;
+  if it fails, `ask` and stop. Your own worktree is on `main`. Then
+  `swift test --package-path app/Package --filter <name>` there is fine.
+- On a re-review, give each earlier finding a status (fixed / not fixed /
+  withdrawn) before any new finding. Don't re-raise a fixed one.
 - Review the stated diff against the stated intent and the upstream files.
@@ ## Report (`worker_done`)
-Keep it short. For an implementer: what changed (commits), evidence (test names,
-command exit codes), what you did not check, open questions. For a reviewer:
-findings with severity (bug / risk / nit), file:line, evidence and a suggested
-fix, plus what you did not verify. A review with findings is a successful task;
-a non-zero `just check` is a failed one unless the spec says capturing it is the
-deliverable.
+Write the full report to `/tmp/lh-reports/<task id>.md`:
+- implementer: commits, evidence (test names, exit codes), what you did not
+  check, open questions;
+- reviewer: findings with severity (bug / risk / nit), file:line, evidence and
+  a suggested fix, plus what you did not verify.
+
+The `worker_done` body is at most three sentences, as Orca's preamble asks,
+and starts with one verdict line, e.g.
+`Verdict: DONE · SHA a1b2c3d · just check 0 · report /tmp/lh-reports/task_x.md`
+or `Verdict: FINDINGS bug=1 risk=0 nit=2 · SHA a1b2c3d · report …`.
+Pass the file with `--report-path`. Use the Task and Dispatch IDs from the
+**latest** preamble you received; each follow-up is a new task. If Orca
+rejects a `worker_done`, resend it once with the right IDs.
+
+A review with findings is a successful task; a non-zero `just check` is a
+failed one unless the spec says capturing it is the deliverable.
```

### 4.2 Coordinator instructions (handoff "How work runs")

Replace the bullets from "One coordinator session plans…" to "…read them
before relying on them." with:

```markdown
- One coordinator session per milestone: `run-create --objective "<milestone>"`
  at the start. At the end (or when context passes ~150k tokens), update this
  handoff (State, Open, pending gates, Run ids) and ask the owner for a fresh
  session. Orca wakes you only on mail or an owner message; never promise a
  timed check.
- Ordered work is a task DAG: `task-create --deps` for dependent tasks and for
  each implementer's review; on every wake start what `task-list --ready --brief`
  shows. Specs and reports live in files (`/tmp/lh-specs`, `/tmp/lh-reports`);
  read a report only for findings or failures.
- Implementers: `worker-start --task <id> --worktree new-top-level --name <n>
  --agent <a> --comment "<task> · <agent> · review: <other lab>"`, gated on
  `just check`. Omit `--repo`.
- Every commit merged to `main`, however small, gets the other lab's review.
  The review spec names the implementer's worktree path and the full SHA.
  Fixes go to the same implementer with `send`; re-reviews go to the same
  reviewer with the earlier findings and their status. After three rounds,
  ask the owner. Merge only the reviewed SHA (`git merge --ff-only <sha>`);
  if `main` moved, the rebased SHA gets `just check` and a confirmation.
- Owner decisions: end your turn with the question as the first line
  (≤180 characters, lettered options, "Needs you — …"); that line is the
  phone notification. Also `worktree set --worktree current
  --workspace-status in-review --unread --comment "Needs you: …"`; clear with
  `--read` when answered. If the blocked work is an unstarted task, also
  `gate-create` on it, then `gate-resolve` with the owner's answer.
- Otherwise message the owner only on merges, findings, failures and milestones,
  starting with "FYI:". Progress lives in the workspace comment.
- On a rejected `worker_done`, read `inbox --terminal run:<run> --limit 5`
  before sending a correction.
```

(Also delete the handoff's "have not been read yet" sentence; this research
and the review have now read them.)

## 5. Open questions to test in Orca

These change Orca state, so they're for the owner or a coordinator session, not
this research session. Use a throwaway Run and clean up afterwards.

**T1. Does a gate show up anywhere?** Expected: no (source).
1. `orca orchestration run-create --objective "TEST gates"` → note `run_…`.
2. `orca orchestration task-create --spec "test only, do not start" --task-title "TEST gate"` → `task_…`.
3. `orca orchestration gate-create --task task_… --question "Test: A or B?" --options '["A","B"]'`.
4. On the phone: look for a push, a badge, or anything in the workspace or
   session. On the desktop: check the bell, the Agents activity feed, and the
   task link.
5. `orca orchestration gate-list --status pending`, then
   `gate-resolve --id gate_… --resolution "A (test)"`, then
   `task-update --id task_… --status failed --result cancelled`.

**T2. `--unread` on the phone.** Expected: amber bell and bold name, no push.
1. `orca worktree set --worktree current --unread --comment "TEST unread"`.
2. Phone: workspace list. Is there a bell, and did a push arrive?
3. `orca worktree set --worktree current --read --comment ""`.

**T3. What the coordinator's turn-end push says (pi).**
1. With the phone locked and the desktop window open, have the coordinator
   end a turn with "Needs you — test: A or B?" followed by 300 more characters.
2. Record the push title and body, and whether the body is the message (cut at
   about 180 characters) or a generic "finished".
3. Repeat with the Orca window closed, to cover the windowless-push path
   (`terminal-agent-phone-push.ts`).

**T4. A warm `.build` through `.worktreeinclude`.**
1. In a scratch commit on a throwaway branch, add `.worktreeinclude`
   containing `app/Package/.build`. It is read from the **primary checkout**,
   so it must be on the primary checkout's disk, not only on a branch.
2. `orca worktree create --name test-warm --no-parent --setup skip --json`.
3. In it: `time swift build --package-path app/Package`. Compare with a cold
   build, and look for "module cache path"/PCH errors.
4. Check the creation warnings for entry-budget skips.
5. `orca worktree rm --worktree branch:<b> --delete-branch`.

**T5. Does `orca.yaml` setup stall on approval?** The docs say shared YAML
commands use Orca's approval flow ([O3]).
1. Add `orca.yaml` with `scripts.setup: pnpm install --frozen-lockfile` and
   `setupAgentStartupPolicy: wait-for-setup`.
2. `worker-start --worktree new-top-level --spec "echo ok; worker_done" --agent codex --name test-setup`.
3. Watch for an approval prompt. Approve once with saved trust, then repeat to
   confirm there is no second prompt.

**T6. Does a released reviewer keep its context when `send` reopens it?** The
review left this open.
1. After a review settles and auto-releases (about 2 min), `send` "What was
   your first finding?".
2. Check whether it answers from memory or has to re-read.

**T7. Screenshots on the phone (after updating to 1.4.252+).**
1. Have the coordinator reply with `![shot](/abs/path/shot.png)` and with a
   PNG opened via `orca file open`.
2. Check what the phone Chat UI shows for each.

**T8. Offscreen tests while the session is locked.**
1. Lock the Mac and run `swift test --package-path app/Package --filter OffscreenReadingTests` over SSH or from an agent.
2. Record pass, hang or fail. That is the evidence for the brief's
   "session locked" rule.

## 6. Sources

**Orca (verified unless marked)**
- [O1] Orca source at tag v1.4.251 — https://github.com/stablyai/orca/tree/v1.4.251 (files linked inline in §2; grep for gates in `mobile/` and `src/renderer/` run 2026-11-08)
- [O2] Mobile companion docs — https://github.com/stablyai/orca/blob/v1.4.251/docs/site/content/docs/mobile.mdx (= https://www.onorca.dev/docs/mobile)
- [O3] orca.yaml & .worktreeinclude — https://github.com/stablyai/orca/blob/v1.4.251/docs/site/content/docs/model/orca-yaml.mdx
- [O4] Orchestration docs — https://github.com/stablyai/orca/blob/v1.4.251/docs/site/content/docs/cli/orchestration.mdx ; Notifications — https://github.com/stablyai/orca/blob/v1.4.251/docs/site/content/docs/notifications.mdx
- [O5] Release v1.4.252 notes (2026-11-07) — https://github.com/stablyai/orca/releases/tag/v1.4.252 (v1.4.253 also out, 2026-11-07; 1.4.251 is two releases behind)
- Issues (open unless noted): #9228 https://github.com/stablyai/orca/issues/9228 · #13488 https://github.com/stablyai/orca/issues/13488 · #23845 https://github.com/stablyai/orca/issues/23845 · #14548 https://github.com/stablyai/orca/issues/14548 · #7430 https://github.com/stablyai/orca/issues/7430 · #37040 https://github.com/stablyai/orca/issues/37040 · #23823 https://github.com/stablyai/orca/issues/23823 · #39263 https://github.com/stablyai/orca/issues/39263 · #37407 https://github.com/stablyai/orca/issues/37407
- Discord (https://discord.gg/fzjDKHxv8Q): not searched; it needs a login.

**Coordinator context**
- [A1] Anthropic, Effective context engineering for AI agents (2025-09) — https://www.anthropic.com/research/effective-context-engineering-for-ai-agents
- [A2] Anthropic, Effective harnesses for long-running agents (2025-11) — https://www.anthropic.com/research/effective-harnesses-for-long-running-agents
- [A3] Anthropic, Harness design for long-running apps (2026) — https://www.anthropic.com/research/harness-design-long-running-apps
- [A4] Anthropic, How we built our multi-agent research system (2025-06) — https://www.anthropic.com/research/multi-agent-research-system
- [A5] Claude Code best practices — https://code.claude.com/docs/en/best-practices ; subagents — https://code.claude.com/docs/en/sub-agents
- [A6] Claude Code context window / compaction — https://code.claude.com/docs/en/context-window
- [A7] pi compaction reference — https://pi.dev/docs/latest/compaction ; Zechner on pi (2025-11-30) — https://mariozechner.at/posts/2025-11-30-pi-coding-agent/
- [A8] OpenAI, Run long-horizon tasks with Codex (2026) — https://developers.openai.com/blog/run-long-horizon-tasks-with-codex
- [A9] beads — https://github.com/steveyegge/beads ; HN thread (2025-11-28, reported) — https://news.ycombinator.com/item?id=46075616
- Claude Code issue #30396 (reported) — https://github.com/anthropics/claude-code/issues/30396

**Review loops and cross-model review**
- [B1] Apra fleet doer–reviewer loop (reported) — https://github.com/Apra-Labs/apra-fleet/blob/main/packages/apra-fleet-se/apra-pm/skills/pm/doer-reviewer-loop.md
- [B2] MCR-Bench, ISSTA 2026 (2026-08-27) — https://arxiv.org/abs/2608.27442
- [B3] clocoloop (reported, 2026-03) — https://github.com/amazedsaint/clocoloop
- [B4] spec2commit (reported) — https://github.com/baturyilmaz/spec2commit ; Zylos convergence write-up (reported, 2026-03-01) — https://zylos.ai/research/2026-03-01-multi-model-ai-code-review-convergence
- [B5] GSD issue #3174, cwd drift (reported) — https://github.com/gsd-build/get-shit-done/issues/3174
- [R1] Cross-Model LLM Code Review: Claude vs Codex (2026-07-22, KDD'26 workshop) — https://arxiv.org/abs/2607.21656
- [R2] Runtime-contract pilot for cross-provider review (2026-10) — https://arxiv.org/html/2610.10961
- [R3] Self-preference bias (2024, older) — https://arxiv.org/abs/2404.13076
- [R4] Codex code review — https://developers.openai.com/codex/code-review.md ; Claude Code code review — https://docs.anthropic.com/en/docs/claude-code/code-review
- [R5] boyand/codex-review (2026-03) — https://github.com/boyand/codex-review

**Phone approval and notifications**
- [P1] Claude Code Remote Control — https://code.claude.com/docs/en/remote-control ; approval-hang issue #52084 (reported) — https://github.com/anthropics/claude-code/issues/52084
- [P2] Codex mobile — https://developers.openai.com/codex/mobile
- [P3] r/ClaudeCode push-notification thread (reported, ~mid-2026) — https://www.reddit.com/r/ClaudeCode/comments/1txzb78/
- [P4] claude-remote-approver (ntfy, 2026-02) — https://github.com/yuuichieguchi/claude-remote-approver
- [P5] Batching agent pings (reported) — https://dev.to/gabrielanhaia/stop-letting-five-coding-agents-ping-you-answer-them-in-batches-from-one-inbox-2in3
- [P6] T3 Code per-wake "Done" pushes (reported, snippet only) — https://github.com/pingdotgg/t3code/issues/14831
- [M1] ntfy publish/attachments — https://ntfy.sh/docs/publish

**macOS focus and locked sessions**
- [M2] macOS 14 cooperative activation (macvim issue citing Apple docs) — https://github.com/macvim-dev/macvim/issues/1456 ; Apple forum on strict activation — https://developer.apple.com/forums/thread/836619
- [M3] Apple forum: no native way to run XCUITest on a locked session — https://developer.apple.com/forums/thread/840965
- [M4] XCUITest "automation mode" timeouts (reported) — https://swiftly-developed.com/blog/diagnosing-a-red-xcuitest-environment-order-and-process
- [M5] testmanagerd side effects and Tart costs (reported) — https://gist.github.com/brennanMKE/cf0ea3ec5f1b8655b76ce54f485bb30d
- [M6] swift-snapshot-testing WKWebView hang (reported) — https://github.com/pointfreeco/swift-snapshot-testing/issues/984
- `man open` on macOS 27.0.1: `-g` don't bring to foreground, `-j` launch hidden (verified locally)

**Worktree hygiene and build caches**
- [W1] SE-0547 SwiftPM compilation caching (Implemented, Swift Next; not in local Swift 6.4.2 `--help`) — https://github.com/swiftlang/swift-evolution/blob/main/proposals/0547-swiftpm-compilation-caching.md
- [W2] SwiftPM scratch-dir lock (2025-05, older) — https://github.com/swiftlang/swift-package-manager/commit/7571d6adc9997f9e9229bcef94670eedb33a6988
- [W3] Parallel xcodebuild / shared DerivedData failures (reported, 2026-10-26) — https://macswarm.com/blog/parallel-xcodebuild-coding-agents ; Muesli AGENTS.md per-worktree scratch paths — https://github.com/Muesli-HQ/muesli/blob/main/AGENTS.md
- [W4] pnpm and git worktrees — https://pnpm.io/git-worktrees
- [W5] git worktree / rebase / rev-parse — https://git-scm.com/docs/git-worktree , https://git-scm.com/docs/git-rebase , https://git-scm.com/docs/git-rev-parse
- [W6] GitHub merge queue — https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue
- Reddit, parallel-agent merge practice (reported) — https://www.reddit.com/r/AI_Agents/comments/1ushzdp/running_more_than_one_coding_agent_at_once

**Comparable tools (verified docs)**
- [T1] Claude Code agent teams — https://code.claude.com/docs/en/agent-teams
- [T2] Codex cloud — https://developers.openai.com/codex/cloud.md
- [T3] Conductor scripts — https://www.conductor.build/docs/reference/scripts
- [T4] Devin advanced capabilities — https://docs.devin.ai/work-with-devin/advanced-capabilities.md
- [T5] Amp models and subagents — https://ampcode.com/docs/markdown/models-and-subagents ; Cursor background agents — https://cursor.com/help/ai-features/background-agents
- [T6] Vibe Kanban shutdown (2026-04-10) — https://www.vibekanban.com/blog/shutdown ; Crystal (deprecated) — https://github.com/stravu/crystal

**Not found or not checked**
- Practitioner reports of Orca orchestration in use (Runs per milestone, DAGs,
  gates). HN and Reddit had none. Orca's Discord needs a login. The only usage
  evidence is Orca's own issues.
- A controlled comparison of fresh vs same reviewer for re-review, or of the
  best number of rounds.
- Whether display sleep or a locked screen affects WKWebView or Core Animation
  offscreen rendering.
- A documented size cap on subagent results in Claude Code.
- Reddit, for most topics: the browser was blocked during the run.
