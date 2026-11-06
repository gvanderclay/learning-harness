# Probe prompt

Copied from LearnHarness (https://github.com/amosblomqvist/learnharness),
commit dc4c398d5167865b84b0ccb3ec809eb88bf8f65f.
LearnHarness is licensed under the GNU Affero General Public License v3.0.
These copies retain that license. See `LICENSE` at the repository root.

The upstream composed prompt remains verbatim in
`../test/fixtures/learnharness-prober.txt`. Active fragments are unchanged
except for the two adaptations below (`docs/spec.md` §11).

The source files are:

- `src/agent/system-prompt.md`.
- `src/agent/prompts/prober/10-probe-doctrine.md`.
- `src/agent/prompts/shared/10-voice.md`.
- `src/agent/prompts/shared/15-accuracy.md`.
- `src/agent/prompts/shared/16-mental-model.md`.
- `src/agent/prompts/shared/20-question-tools.md`.
- `src/agent/prompts/shared/25-confidence.md`.
- `src/agent/prompts/shared/30-learner-files.md`.
- `src/agent/prompts/shared/40-formatting.md`.

Composition follows `src/agent/prompt-segments.ts`,
`src/core/prompt-segments.ts`, and `composeInstructions` in
`src/agent/teacher-agent.ts`. The shared base precedes the sorted prober
fragments and then the sorted shared appendix. Each fragment is trimmed.
Empty fragments are omitted. The separator is `"\n\n---\n\n"`.

## Probe-only adaptations

- `prober/10-probe-doctrine.md`: use supplied evidence, check the current aim
  against the selected lab before graded probing (clarify only when needed,
  propose trimming/refocusing when useful, learner decides), and stop at a
  saved read-only assessment, with no planning or teacher phase afterward.
  Other labs, research and course edits are deferred; strand reasoning,
  bracketing and ordinary within-probe corrective feedback are unchanged.
- `shared/30-learner-files.md`: the whole selected spec plus conversation is
  available, not filesystem/search/execution/PDF/research/persistent-map
  tools. Ask for the necessary excerpt when material is missing.

All other fragments remain verbatim. Static and faux tests check composition,
provenance and request boundaries, not real tutor compliance.

## Goal-first learning (increment 1)

`learning-prober/10-probe-doctrine.md` copies
`src/agent/prompts/prober/10-probe-doctrine.md` at upstream
`713377f366771e3e4730e6acd1bc290e0ebc6d6e` (AGPL-3.0).
The original source is pinned in
`../test/fixtures/learnharness-goal-prober.txt`.
Goal clarification, dependency reasoning, bracketing and evidence requirements
remain verbatim. Only the assessment-only stopping point and absent
file/PDF/research access are adapted. The upstream conditional persistent-map
paragraph is retained: its tools are absent, so the prober just probes.

`learning-shared/30-learner-files.md` describes conversation/excerpts only:
no selected lab, automatic material, or host/course access. Learning composition
uses that replacement and the goal prober with the existing base and six
unchanged shared fragments; it does not refresh legacy prompt copies.
The legacy loader and all legacy prompt files are unchanged. The existing
assessment-only `probe_done` description/result and terminal gate are reused
until increment 2; no teacher or lab association capability is armed.
