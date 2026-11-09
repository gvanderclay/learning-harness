# Handoff: continue in Paseo (as of 2026-11-08, after the learner starting point)

Resume in `~/workspace/learning-harness`. This continues
`2026-11-07-next-session.md` (read its "Later", "Decided" and owner-rule
notes; its Orca-specific "How work runs" doesn't apply in Paseo). Read
`AGENTS.md`, `docs/spec.md` and `docs/decisions.md` §17–§19 first.

## Update (Paseo session, after this handoff)

T1–T3 below are done and merged; `just check` exit 0 on `main` 738cf70.
Each was Codex-built (gpt-6.1-sol), reviewed by Claude Opus, with one fix round.

- T1, merge 3650b80 (202e3da, 997f11b): `forLearner` says what comes first
  "must match where your summary says teaching should enter (without a
  summary, the strand teaching starts from), not the end goal". It also bans
  words about the probe itself and names the learner never saw. The text is
  the same in both doctrines and the schema description; the test, spec §11,
  decisions §19 and the prompts README are updated. The review fix replaced
  "first teaching priority in your strands": strands have no order. The live
  check (~$0.20) has not been run and needs the owner's OK. The second-person
  strand watch item still stands.
- T2+T3, merge 738cf70 (087178d, a72e689): runbook step 7 (export
  `COMPOSE_PROJECT_NAME` or stop the old stack; bounded `podman logs` with
  RFC 3339 times); `app-notes.md` (the allowed-folders file's directory must
  not be or contain the labs folder; `/private/tmp` for Podman); two watch
  items in `2026-11-07-next-session.md` "Later".
- Paseo: Codex workers in the sandbox ask permission for `pnpm install`,
  `just check` (loopback/watchers) and git writes in worktrees.
- Reports: `/tmp/lh-reports/paseo-t1-*.md`, `paseo-t23-*.md`.

## State

- `main` at be748f0 (plus this handoff commit); no extra worktrees of ours.
  Orca may still hold a locked internal
  `~/orca/workspaces/.orca-preparing/78365-…` worktree (detached at be748f0);
  it isn't ours, so leave it. Untracked `.impeccable/` belongs to the owner.
  `just check` passed on a243b47, the merged branch tip.
- Merged this session, Codex-built and Claude-reviewed (one fix round):
  - ea17958, a243b47, merge be748f0: `probe_done` has a required
    `assessment.forLearner`, a markdown bullet list written to the learner. It
    is required in the authoring tool input only and optional in the
    record/contract/wire, so old sessions load. "Your starting point" shows
    only that list; the tutor's strands and summary sit behind a collapsed
    "What the tutor was given" disclosure. Old sessions render as before. The
    probe_done ack was reworded (the upstream ack says the whole assessment is
    shown, which is no longer true). This is a deviation from LearnHarness,
    recorded in spec §11 and `decisions.md` §19. Owner's reason: "There should
    be two different outputs: the information for the model and information
    for me." There is no bullet cap (owner: broad goals have 3–5 strands).
- Owner-approved live checks this session (total ~$0.54):
  - Measured-run trial played as the owner over HTTP, with the real Podman
    stack (session `learning_6f0e6551…`, scratch in `/tmp/lh-live5/`). PASS:
    the tutor asked outcome + confidence % + because before the run and kept
    its own number private; it read granted files and refused the read
    outside the grant with the Settings/paste fallback; it caught a doubled
    log stream instead of counting 44 fetches (22 real refills, p99 541 ms,
    0% errors); it never claimed coalescing from latency; it repaired the
    simulated "p99 is all followers" miss. The plan overview was 797 chars.
  - `forLearner` live check, broad and narrow goals: filled on the first call
    both times, in second person, with no instructions, numbers or
    floor/ceiling words; renders correctly offscreen. Findings feed T1 below.
- Reports under `/tmp/lh-reports/` (task_a4e51e660638 trial,
  task_47c7d5614564 forLearner live) may be gone after a reboot. The facts
  T1–T3 need are copied below.

## Waiting on the owner

- Their own measured-run trial (`docs/measured-run-runbook.md`): optional,
  any time.
- Real-window acceptance of the new starting-point section, diagram zoom and
  disclosure click: optional.

## Next: three small tasks, recommended by the last coordinator

Work rule (owner): best tool for the job; every merge gets a review by a model
that did not write it (default: Codex implements, Claude reviews; one fix
round, then ask the owner). Every implementer and reviewer gets
`docs/orca-worker-brief.md`'s Limits and gates (no live model calls without
owner OK, no desktop focus/input, `just fmt` then `just check`). Ignore its
Orca-specific `worker_done`/report mechanics. Owner messages: lead with the
answer, keep it short, put a lettered question first when a decision is needed.

### T1: tighten the `forLearner` wording (prompt only)

Files: the `forLearner` paragraph in
`packages/phases/prompts/learning-prober/10-probe-doctrine.md` (line ~37) and
`packages/phases/prompts/prober/10-probe-doctrine.md` (line ~39), and the
field description in `packages/phases/src/index.ts` if it repeats the text.
This is our own adaptation (the field is already a §19 deviation), so record
the added clauses in the spec §11 row and `decisions.md` §19.

Evidence from the live check (broad goal, 5 strands, 7 bullets):
- Risk: the last bullet read "Your next priority is connecting these pieces
  into complete designs you can explain and defend". The summary, the handoff
  and the plan all start with capacity and guarantees and end with complete
  designs, so the bullet gave the end goal, not where teaching starts.
- Nit: probe-speak and coined names the learner never saw: "Your sampled
  frontend knowledge…" (broad); "in-flight registry", "failed flights"
  (narrow; the learner's code calls it `inFlight`).

Proposed change (reviewer's wording, adjust as needed):
1. "…and what we'll work on first, which must match the first priority in
   your summary, not the end goal."
2. Add to the "No teaching instructions…" sentence: "or words about the probe
   itself (sampled, probe, questions asked); use the learner's own terms, not
   names you coined."

Tests: extend the existing prompt provenance/regression test for the doctrine
sentence (failing first). After review, a live check is optional; it needs the
owner's OK (~$0.20, two runs, act as owner, stop at plan question; harness
notes in T2).

Watch, no fix yet: in the broad run the tutor-only strands were also written
in second person ("You confidently start from…"), which may be the
`forLearner` instruction bleeding into strand voice. If it recurs, add "The
strands and summary stay as tutor notes."

### T2: runbook notes (docs only)

Add to `docs/measured-run-runbook.md`, step 7:
- Restarting or stopping the API while `just tail-api-logs` follows can write
  every line twice; prefer `podman logs --since <start> --until <end>` for the
  evidence window.
- The lab folder name gives compose project `cache-stampede`, which collides
  with the stopped containers from `~/workspace/legacy-labs`. Stop that
  stack first, or set `COMPOSE_PROJECT_NAME`.

Harness notes for anyone scripting a live trial (put them in
`.pi/skills/agent-desktop/app-notes.md` or the runbook's end, wherever
live-harness notes already live):
- Keep the allowed-folders file outside the labs tree; `live-backend.ts`
  makes its directory a protected root, which denies the lab.
- Podman mounts from `/tmp/...` fail; use `/private/tmp/...`.

### T3: record two watch items (docs only)

Add to the handoff "Later → Watch (copy rule)" list, or wherever watch items
are kept:
- Transfer check restated the repair given just before it (trial run), so it
  tested recall, not a new case. The lab fragment already asks for "a new
  case". If it recurs, copy the new-application wording from LearnHarness
  `teacher/30-question-principles.md` after reading that file in full.
- The tutor wrote its own ~20-line shell block instead of the lab's `just`
  recipes (`api-start`, `restart-api-flushdb`, `run-k6`, `tail-api-logs`).
  The possible fix is one clause in our lab fragment
  `packages/phases/prompts/teacher-shared/30-learner-files.md`: "prefer the
  lab's existing recipes when giving run steps", recorded in spec §11.

T2 and T3 can share one docs commit. T1 is its own commit. Each gets a review.

## Still open from before (unchanged)

- Prose width (~70 ch), grouping the reading field with the check
  (`decisions.md` §13), About window: deferred.
- Optional, only if asked: make `~/workspace/software-learning` the default
  labs folder, or `git init` it.
- Watch LearnHarness PR #480 / issue #482.
