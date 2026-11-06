# Probe prompt

Copied from LearnHarness (https://github.com/amosblomqvist/learnharness),
commit dc4c398d5167865b84b0ccb3ec809eb88bf8f65f.
LearnHarness is licensed under the GNU Affero General Public License v3.0.
These copies retain that license. See `LICENSE` at the repository root.

The upstream composed prompt remains verbatim in
`../test/fixtures/learnharness-prober.txt`. Active fragments are unchanged
except for the three adaptations below (`docs/spec.md` §11).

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
  saved read-only assessment. Other labs, research, course edits and teaching
  are deferred; strand reasoning and bracketing are unchanged.
- `shared/25-confidence.md`: probe and record misses rather than directing
  re-teaching during measurement. Confidence interpretation is unchanged.
- `shared/30-learner-files.md`: the whole selected spec plus conversation is
  available, not filesystem/search/execution/PDF/research/persistent-map
  tools. Ask for the necessary excerpt when material is missing.

All other fragments remain verbatim. Static and faux tests check composition,
provenance and request boundaries, not real tutor compliance.
