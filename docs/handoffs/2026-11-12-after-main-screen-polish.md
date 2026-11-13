# Handoff: after the main screen polish (as of 2026-11-12)

Resume in `~/workspace/learning-harness`. Read `AGENTS.md`,
`docs/spec.md` and `docs/decisions.md` §31–§37 first. Earlier handoffs were
removed on 2026-11-12. They are in git history at `1483a67`; their Orca workflow
is retired.

## State

- `main` at `8659f3b`: the polish, this handoff, and the mockup-matching fixes
  (toolbar hairline, Lab label, plain … menu, disabled Send, reading/writing
  status; §37 last paragraph). No other worktrees. `just check` exit 0 on the
  merged tree `16ad861`.
- Merged on 2026-11-12, newest first:
  - Main screen polish after Hermes Desktop and Paseo, owner-approved
    (decisions §37). Toolbar, learner strip, composer card with Stop, working
    line, paced streaming, process rows, Jump to latest, neutral Mermaid. Two
    repairs came with it: native follow provenance (decisions §2, "Native
    correction provenance") and single-PDF label fitting.
  - Live practice (§36), queued learner steering (§35), checked static figures
    (§34), Review later bank (§33), teaching-aware compaction (§32): pulled in
    from LearnHarness and DeepTutor.
  - Stalled-turn nudge and the relaxed copy rule (§31, spec §2).
  - Orca workflow retired from `AGENTS.md` and `.pi/prompts/`; research notes
    added under `docs/research/`.
- Untracked: `.impeccable/critique/`, an old pre-polish critique the owner
  hasn't decided to keep.

## In flight

Nothing. No delegates or app instances of ours are running.

## Waiting on the owner

- A real lesson on the restarted app. Nothing below has run against the real
  model: the stalled-turn nudge, the polish motion (dot beat, shimmer, paced
  reveal, Jump to latest), the "…" menu, light mode, Review later, queued
  steering, Practice, checked figures and compaction.
- After that lesson shows no stalls: delete the debug captures in
  `~/Library/Application Support/dev.learningharness.app/debug/`.

## Next

The owner picks one:

- Blind fairness checker for practice problems (spec §3; deferred in §36).
- A lasting 3–5 objective learning path (DeepTutor slice 2,
  `.scratch/reports/deeptutor-progress-port-plan.md`), possibly seeded from a
  premade curriculum (`docs/research/system-design-curricula-research-2026-11-12.md`,
  `docs/research/goal-directed-planning-research-2026-11-12.md`).

Small fixes: wide lesson tables overflow the column to the right.

## How work runs

- One coordinator Pi session delegates with Pi's `delegate` tool:
  `implementer` in a managed worktree under
  `../learning-harness__worktrees/<branch>`, `reviewer` and `explorer`
  read-only. Workers commit on their branch and never merge. The coordinator
  reviews, merges `--no-ff` and runs `just check` on the result.
- Workers never launch the app or take focus, and verify UI with the offscreen
  hosts. Live app checks follow `.pi/skills/agent-desktop/SKILL.md`.
- Task state lives in Pi notes (`.pi/notes/`); reports in `.scratch/reports/`.
