# questions

Question tools for the probe and teacher phases: schemas, argument repair, shuffling, grading and the model-facing answer.

## Copied from LearnHarness

Copied under the copy rule in `docs/spec.md` §2. Paths are in [LearnHarness](https://github.com/amosblomqvist/learnharness); check them against the current upstream before relying on an exact match.

- `src/core/question-core.ts`: the probe, recall and ask schemas, refinements, normalization, seeded shuffle, lenient grading, confidence and compact-answer rules.
- `src/core/argument-heal.ts`, `src/core/value-debris.ts` and `src/agent/tools/heal.ts`: schema-directed argument repair and the common preparation pattern.
- `src/agent/tools.ts`: option preparation, mechanical descriptions and the escaped LaTeX example.
- `src/agent/tool-execute.ts`: placeholder wording and termination behaviour.
- `src/agent/teacher-agent.ts`: the question-only error check when stopping a mixed batch.
- `tests/question-core.test.ts`, `tests/question-tools.test.ts` and `tests/tool-heal.test.ts`: the planet, slope, calculus punctuation, Whitehead debris and example fixtures, adapted to this package's API.

## Goal-first teacher continuation (increment 2)

Teacher schema pair (`quiz` / `explain`), required `type`/`nodeId` authoring
order, mechanical descriptions and node lookup errors copy LearnHarness
`src/core/question-core.ts` and `src/agent/tools.ts` at
`713377f366771e3e4730e6acd1bc290e0ebc6d6e`. The required-pair source excerpt
is retained in `test/fixtures/learnharness-teacher-schemas.txt`.
Prober declarations/descriptions remain unchanged.

`questionTools(mechanics, {nodeIds})` arms the teacher names. Omit the context
for prober names. `questionFromCall` accepts optional fourth argument
`{nodeIds}` so record save-time validation and correctable execution errors
share one check. Face kinds remain `probe`/`recall`, with `face.nodeId` and
`face.type` tags, so authoritative grading/answer/reveal machinery is unchanged.
The record owns which map prefix supplies those node ids.

## Source-grounded probe support

`gradedQuestionTools(mechanics)` declares the same authored `probe`/`recall`
payload plus a required `supportReceipt` reference; the baseline
`questionTools` declarations remain byte-identical for historical sessions.
`candidateOf` normalizes a proposed question with the existing authoring path,
and `candidateFingerprint` is the shuffle-independent contract (all option
label/value pairs, stem/details/explanation, correct-value set, multiSelect,
recall commitment, tool and mode). `probe_source_gap` is an internal question
tool whose schema names only a saved gap/target; `sourceGapQuestion` builds the
fixed single-select `ask` face with fixed values. `generalPracticeConsent`
accepts only one `general-practice` value with no `dontKnow` and no nonblank
Other. `questionIdentity` is the shared saved-call identity; `supportReceiptOf`
reads the receipt reference. These are private tool/protocol contracts, not a
new public QuestionFace kind.

## Adaptations

- Question IDs encode the assistant message and call ordinal as a JSON tuple string, and shuffles are seeded from that ID rather than the provider's call ID (`docs/decisions.md` §4).
- Answers store selected values rather than LearnHarness's option-label/index snapshots, and grading runs on the backend (`docs/spec.md` §11).
- Biome's key sorting is off only in files whose copied authoring order matters, and its bitwise rule only for the copied PRNG (`biome.jsonc`).
