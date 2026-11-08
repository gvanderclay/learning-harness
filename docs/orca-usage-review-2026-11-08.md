# Orca usage review: coordinator session of 2026-11-07/08

Reviewed: the coordinator's pi transcript
(`~/pi/.pi-orca/agent/sessions/--Users-gvanderclay-workspace-learning-harness--/2026-11-08T01-51-26-450Z_01a1b8da-….jsonl`;
"L123" below means JSONL line 123, times are UTC as recorded there, and git
times are local CST), Orca's records for `run_b54dd363faf1` (task-list,
worker-list, worker-show, inbox, gate-list), `git worktree list`,
`orca worktree list`, the worker transcripts in `~/.codex/sessions` and
`~/.claude-pi/projects`, and the guidance from Orca 1.4.251:
`orca skills get orchestration` plus all five references, the orca-cli guide,
and `--help` for `worker-start`, `task-create`, `gate-*`, `send`, `ask`,
`worker-keep-open`, `run-create` and `worktree set`. I only read. The claims I
did not verify are listed at the end.

## The session in numbers

- 7.5 h (01:51–09:22 UTC), 299 coordinator turns, 6 owner instructions plus 15
  short replies.
- One Run, `run_b54dd363faf1`. The first `worker-start --spec` created it
  automatically and named it after the pilot ("Pilot: Key idea callout
  sample…", L33–34). It holds **99 tasks**: 54 started by `worker-start`
  (30 implementer, critique, plan, draft or demo tasks and 24 cross-lab
  reviews) and about 45 follow-ups created by `send` (dispatches with
  `followUpOf`). No task has `deps` or a parent. There are no gates (`gate-list` is empty). `run_b5ab63f4e601`
  belongs to an earlier session (its tasks were created at 00:35–01:40 UTC).
- Inbox: 100 `worker_done` (one rejected) and 4 `question`s, with no
  escalations.
- About 16 branches merged with no merge conflicts. Workers rebased about 7
  times when asked.

## What went well

- **The wake model was followed.** The coordinator started workers and ended
  its turn, with no `sleep`, `terminal wait`, `check` loops or watch scripts.
  It acted on each wake within seconds (e.g. worker_done at L44 01:56:42, next
  action at L45 01:56:45). It used `worker-show`/`worker-read`/`ps` only when
  the owner asked "Are they still running?" (L470–475), plus one unprompted
  look at L485.
- **The brief was appended, not pasted:** `cat docs/orca-worker-brief.md >>
  spec` 46 times, so the brief never entered the coordinator's context. Specs
  went in via `--spec-file`.
- **Cross-lab review held** for every implementer diff but one (see Q6).
  Implementers were balanced at about 14 Claude and 15 Codex. Review catches
  were real: the Tab regression, the grey vs accent upstream colour (L190),
  descender clipping, the scroll yank-back bug and Reduce Motion residue.
- **Clean-up was tidy.** After each merge it ran `worker-release` and then
  `orca worktree rm --worktree branch:<b> --delete-branch`. What is left now:
  only `bg-window` (worktree, branch and a live dispatch `ctx_f36d9853f915`
  on `task_84072f9d9350`, still in flight) and one retained reviewer terminal
  (Q3).
- **Worker questions were answered from the task**, with reasons (L230, L359,
  L515, L534). Owner-only choices (the plan, icon, font, narrower column) went
  to the owner and were recorded in `decisions.md`.
- **The focus lapse was handled correctly** (Q7).

## Answers

### 1. Orchestration features

| Feature | Used? | Evidence / cost |
|---|---|---|
| `worker-start --spec-file`, `--task-title`, `--name`, `--agent` | Yes | All 54 starts |
| `send` follow-ups, `reply` to questions | Yes | About 45 follow-up tasks, 4 replies |
| `worktree set --comment/--workspace-status` | Yes | 20 updates (L39…L600) |
| `orca file open`, `tab create` | Yes | L402, L408, L422, L598 |
| `run-create`, one Run per milestone | **No** | Pilot, plan, polish and premium all ran in one auto-created Run named after the pilot |
| Task DAG (`task-create --deps/--parent`, `task-list --ready`) | **No** | The wave order lived in the coordinator's head and the handoff: G waits for B (L166), font waits for P1 (L431), H/I wait for the second critique |
| Decision gates (`gate-create/resolve/list`) | **No** | Five owner decisions went through chat only (L65, L88, L370–428, L501–513) |
| Group messages (`@all`, `@codex`) | No | Nothing needed fan-out, so this was right |
| `--keep-open` / `worker-keep-open` | No | Not needed: `worker-start --help` says new-top-level workers are already kept open, so fix rounds reached the same live implementer |
| `worker-start --comment/--display-name` | No | Implementer workspace cards had no comment on mobile |
| `--base-branch` | No | Dependent work was serialised instead, which avoided conflicts (fine) |
| `--setup` | Default (`run`) | The repo has no `orca.yaml`, so nothing to tune |
| `worktree set --unread` | **No** | The documented way to ask a person for attention (`orca skills get orca-cli`, "Worktree Comments") |
| `--repo id:` on same-project starts | Used, but unneeded | `placement-and-remote.md`: "Omit `--repo` for same-project work" |

**What skipping the DAG and gate references cost.** The references are short
(coordinator-loop is about 15 lines, messaging-and-gates 5). Gates are
documented only in `orca orchestration gate-create --help`. Skipping them broke
nothing. What it cost:

1. All state lived in the coordinator's context, so it could never start fresh
   per milestone, as the handoff tells it to ("starts fresh per milestone").
   Context grew to 328k (Q4).
2. The Run's name ("Pilot…") and its 99 flat tasks don't show milestones or
   order.
3. Pending owner decisions are durable only in chat and the handoff prose.

### 2. Worker lifecycle

Sending fixes to the finished implementer with `send` was **the right
pattern**. The skill says "Send fixes to a worker unless the user gave them to
you", and new-top-level workers stay open, so each fix round reused a warm
worker with its own context. A predeclared implement → review → fix DAG can't
work, because the fix depends on what the review finds. Only the review could
be pre-created, with `--deps` on the implementation task. That gain is small.

The cost of the pattern: every `send` creates a new task, so one terminal
collects several task IDs. The prem-motion Claude worker had five
(`task_fe10d68d08c0`, `task_8161c4ec9c0c`, `task_2cd8fa2a195d`,
`task_300071f0b555`, `task_be6125b930e1`). It sent `worker_done` with the
stale `task_8161c4ec9c0c` and Orca rejected it (L537). The worker had already
resent it correctly as `msg_29cf93b80e04` (L542). The coordinator's own
correction `send` (L538) created a superfluous task
(`task_a94222a30aa3`, "Resend worker_done with the right task") and an extra
worker turn.

Other bookkeeping:

- **`task_645a85431b7b` (font follow-up) is recorded `failed`.** Its gate
  failed for the environmental locked-session reason. The P1 follow-up hit the
  same failure, and the coordinator told that worker to finish `succeeded`
  (L534). The two outcomes are inconsistent, and the brief says a non-zero
  `just check` is a failure unless the spec says otherwise.
- **Follow-up task titles are the `send` subjects** ("Small round on
  c7a7da4, then rebase"). They are readable, but don't name the branch or the
  agent.

### 3. Worktrees

- 29 new-top-level worktrees, each removed with `--delete-branch` after its
  merge. Now `git worktree list` shows only `main` and `bg-window` (in
  flight), and the tree is clean.
- Merges had no conflicts. Workers rebased several times as `main` moved
  (E, G, P1 twice, P2), as instructed. Stale bases were handled by asking for
  a rebase before re-review, which worked.
- **Reviewers in `--worktree current`.** The coordinator's worktree is on
  `main`. Reviewer specs said "you may run `swift test --package-path
  app/Package …`" (e.g. L108) without saying where. The Claude reviewers
  `cd`'d into the implementer's worktree on their own initiative (seen in
  their transcripts), so the tests ran against the branch. Nothing in the spec
  ensured that, and I did not check the Codex reviewers.
- **Left behind:**
  - `ctx_7e892c2d9535`, a Codex re-reviewer in the coordinator worktree, with
    terminal `retained`, `retainedReason: external_terminal`. It was never
    released.
  - `/tmp/lh-specs/` and `/tmp/*review*.md`, the spec and report files.
  - The handoff's last checkpoint is 02:06 CST. It still says font B and the
    P1 follow-up are running, but both merged by 02:36 CST, along with
    locked-session, deflake-termination and the demo.

### 4. Coordinator context and efficiency

- **The context was not kept small.** The prompt context went 4.6k → 128k
  (L172, after polish wave 1) → 200k (L336) → 328k at the end (L620). That
  makes 57.6M input tokens over 299 turns (57.2M cache reads), 141k output,
  and about $17.5 by pi's own estimate.
- **What filled it** (characters): worker mail 181k (full `worker_done`
  bodies), its own tool results 229k (about 120k of that the required reading
  at L8–17), tool-call arguments 218k (specs and `send` bodies it wrote),
  owner-facing text 74k, thinking 44k, and 7 images.
- **Coordinator vs workers:**
  - Codex workers: 26 sessions, 191.7M input (188.0M cached), 0.59M output.
  - Claude workers: 28 sessions, 91.0M input including cache, 0.54M output.
  - The coordinator was therefore about 17% of all input tokens and 11% of
    output. Delegation worked; the coordinator's share is high only because
    one long context was re-read every turn.
- **Its own work:**
  - It ran `just check` on merged `main` 4–5 times (L168, L342, L483, L574)
    and `swift test` twice (L582, L584). A post-merge gate is reasonable, but
    each run blocks the coordinator's turn for about 2 min while mail queues.
  - It reviewed one worker commit itself (L564, Q6).
- **Wake model:** there was no polling. One slip against the model: "if it
  hasn't reported within roughly the next half hour, I'll check what it's
  doing" (L477). The coordinator has no timer. It only wakes on mail or an
  owner message, so that promise can't be kept as stated. The skill's answer
  is to end the turn. If silence matters, `ask` the worker for a phase or
  heartbeat.

### 5. Owner communication on mobile

- **What failed:**
  - The plan (L65, 2.5k characters, five numbered choices) drew "What"
    (L67) and "What's the point?" (L69).
  - The critique batches (L88, 1.7k characters) drew "What?" (L89).
  - Both times the shortened retry worked: L68, then L90 got "Go".
  - Images: chat can't carry them. Tabs from `orca file open` weren't visible
    on the phone ("I'm on phone", L405). Getting a picture the owner could
    trust took four steps (L402, L408, L419, L422).
- **Volume:** about 100 owner-facing chat messages, one per wake ("B is done…
  Claude is reviewing… A and C are still building"). Asking "Are they still
  running?" (L470) and "Ok what else is there?" (L500) suggests the stream
  didn't give a clear picture of current state.
- **The workspace comment** was good and current (20 updates). Status went to
  `in-review` while waiting on the owner at L63 and L86. Later waits (icon and
  font, L392–L428; narrower column, L501) left it `in-progress` and never
  used `--unread`.
- **What would have communicated better:**
  - Ask each decision as one short question with lettered options (the L90
    style), and record it as a gate on the blocked task:
    `gate-create --task <t> --question "Icon: a, b or c?" --options '["a","b","c"]'`.
  - At the same time run
    `worktree set --worktree current --workspace-status in-review --unread --comment "Needs you: icon a/b/c (sheet open as tab)"`.
  - Whether gates appear in Orca mobile is **unverified** (below). The gate
    and `gate-list` still make pending decisions durable across a fresh
    coordinator session.
  - Merge chat updates per milestone or wave rather than per wake. Progress
    belongs in the comment.

### 6. Agent balance and review pairing

- Pairing held for all 24 reviewed implementer branches: Claude-built → Codex,
  Codex-built → Claude. Re-reviews went back to the same reviewer.
- **One lapse:** the last prem-motion commit (7bdb998, a one-line weak
  capture) was checked by the coordinator itself and merged without an
  other-lab review (L564–568). It said so to the owner ("I checked it myself
  rather than sending it for another review").
- **Unreviewed coordinator commits:** `.claude/settings.json` (70a5503, L30),
  and docs or decision edits (L80, L98, L342, L355). Docs are within the
  coordinator's remit, but the settings file changes worker behaviour.
- Critique, draft and demo workers had no review. That's appropriate, since
  they produce findings and assets only.

### 7. Safety rules

- **The focus lapse:** at L225 (04:42 UTC) the second-critique worker's
  `just app` took focus. The cause was the coordinator's spec (L220): it told
  workers to use plain `just app`, which at that time launched in the
  foreground (the earlier app notes said otherwise).
  - The worker stopped at once and asked. The coordinator refused the focus
    and allowed one `open -g` retry (L230), and told the owner (L232).
  - It then fixed the cause: task J made `just app` background-by-default
    (bb671be). The brief gained the `lsappinfo front` rule (0dc148b, 23:19
    CST), later specs warned against plain `just app` (L238), and bg-window
    is fixing the missing window.
- **Live model calls:** no `just check-live` or `just login` appears in the
  coordinator's commands or the Codex function calls, and no foreground faux
  launch was executed.
- **Permission prompts:** no worker reported a prompt. The coordinator checked
  Orca's profile (`full-access`) and added an allow-list (L16–30) before the
  first Claude task.

## Top 5 changes, ranked by impact

1. **One Run and one fresh coordinator session per milestone.**
   - Why: 328k context and about $17.5 for a coordinator that only plans,
     dispatches and merges. The handoff already asks for this.
   - How: at a milestone boundary, update the handoff, then start a new
     session and
     `orca orchestration run-create --objective "Premium pass (decisions §14)"`.
     Use `--run <id>` to reach an earlier Run's workers
     (`coordinator-loop.md`).
2. **Owner decisions as gates plus an attention flag, with a short
   question.**
   - Example:
     `orca orchestration gate-create --task task_<font> --question "Lesson font: A system, B New York text, C New York all?" --options '["A","B","C"]'`
     and `orca worktree set --worktree current --workspace-status in-review --unread --comment "Needs you: font A/B/C"`.
   - Resolve with `gate-resolve --id <gate> --resolution "B (owner, 07:11)"`.
   - Check first that gates surface on mobile (unverified).
3. **A task DAG for ordered work.**
   - Create a wave's tasks up front, e.g.
     `task-create --spec-file g.md --task-title "G chips (Codex)" --deps '["task_B"]'`,
     then on each wake `task-list --ready --brief` and
     `worker-start --task <id> …`.
   - The order then survives a fresh session and shows in Orca.
4. **Leaner wake handling.**
   - Ask workers to keep `worker_done` to about 10 lines and put the long
     report in a file (`--report-path`). The coordinator then reads only what
     it needs, as it already did with `grep` (L126, L254).
   - Batch owner updates. Rely on the comment for progress.
5. **Review-loop hygiene.**
   - Reviewer specs name the worktree to test in
     (`cd <implementer worktree> && swift test …`).
   - On a rejected `worker_done`, check
     `orca orchestration inbox --terminal run:<run> --limit 5` before sending
     a correction.
   - Even one-line follow-ups get an other-lab confirmation.
   - Label implementer cards at start:
     `worker-start … --comment "Polish G · Codex · review: Claude"`.

## Proposed edits (not applied)

**`docs/orca-worker-brief.md`**

- Reviewer workers: "Run tests in the implementer's worktree named in the
  spec (`cd <path> && swift test --package-path app/Package --filter …`); the
  coordinator's worktree is on `main`."
- Report: "Use the Task ID from the **latest** task preamble you received.
  Follow-ups from the coordinator are new tasks. If Orca rejects a
  `worker_done`, resend it once with the right ID; the coordinator needs no
  notice." Also: "Keep `worker_done` under about 10 lines; put longer reports
  in a file and pass `--report-path`."
- Gate: "If the coordinator names a known baseline failure, report
  `succeeded` with evidence that it fails the same way on the base; any other
  non-zero `just check` is `failed`."

**Coordinator instructions** (the handoff's "How work runs", or the opening
prompt)

- "Run `run-create` per milestone, and start a fresh coordinator session per
  milestone after updating the handoff."
- "Create dependent tasks with `--deps`; on each wake start what
  `task-list --ready` shows."
- "Owner decisions: one short question with lettered options, a gate on the
  blocked task, and `worktree set --workspace-status in-review --unread
  --comment 'Needs you: …'`. Chat the owner on merges, findings and decisions,
  not on every wake."
- "Every commit merged to `main`, however small, gets the other lab's
  confirmation."
- "Don't promise timed checks; Orca wakes you only on mail."
- "Omit `--repo` for same-project worktrees."
- "Read `coordinator-loop.md` and `gate-create --help`." Update the handoff's
  "have not been read yet" line.

## Not verified

- Whether decision gates appear in Orca mobile, or notify the owner at all.
  I couldn't create a test gate in a read-only review; worth one test gate
  first.
- Whether `--unread` shows on mobile.
- Why `ctx_7e892c2d9535` is retained (`external_terminal`). Possibly the owner
  opened it; not established.
- Whether reviewers reopened by `send` after auto-release kept their earlier
  context. The coordinator restated context in each re-review, so it didn't
  matter.
- Worker token totals are rough:
  - Codex: the last `token_count` per rollout.
  - Claude: per-message usage deduplicated by message id, from sessions
    modified after 19:50 CST in `~/.claude-pi/projects`. This may include
    sessions outside this Run.
  - Character counts convert to tokens only roughly (about 4 characters per
    token).
- Whether Codex reviewers ran tests in the implementer's worktree. I checked
  the Claude reviewers only.
- That no worker made a live model call. I searched command strings only, not
  every tool-call format.
