# Teach-phase prompt (spike)

Copied verbatim from LearnHarness (https://github.com/amosblomqvist/learnharness),
commit dc4c398d5167865b84b0ccb3ec809eb88bf8f65f, `src/agent/system-prompt.md` and
`src/agent/prompts/`. LearnHarness is licensed under the GNU Affero General Public
License v3.0; these copies are under the same license (see `LICENSE` at the repo root).

Copied: `system-prompt.md` (the shared base), all of `shared/`, and `teacher/`
05, 20, 28 and 30. Not copied: `teacher/10-planning.md` (`plan_init`, `nodeId`),
`teacher/40-jobs.md` (`research`, `pdf`) and `teacher/50-demos.md` (`demo`,
`visual`): the spike has none of those tools. See `docs/spike-results.md`, section 05.

Composition follows LearnHarness's `src/agent/prompt-segments.ts`: the base, then the
phase's numbered files in filename order, then `shared/` as a trailing appendix,
joined with `---` separators. Only numbered files load, so this README never reaches
the model. `src/prompts.ts` puts the base in the leading system message's `content`
and the other two parts in its `phase` and `shared` sections.
