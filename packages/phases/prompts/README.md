# Probe prompt

Copied verbatim from LearnHarness (https://github.com/amosblomqvist/learnharness),
commit dc4c398d5167865b84b0ccb3ec809eb88bf8f65f.
LearnHarness is licensed under the GNU Affero General Public License v3.0.
These copies retain that license. See `LICENSE` at the repository root.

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

The prompt still mentions file and research tools. This slice does not add
those tools or rewrite their instructions. The session's saved lab material
supplies the prober's context until course-repo tools arrive.
