# Probe prompt

Copied from LearnHarness (https://github.com/amosblomqvist/learnharness),
commit dc4c398d5167865b84b0ccb3ec809eb88bf8f65f.
LearnHarness is licensed under the GNU Affero General Public License v3.0.
These copies retain that license. See `LICENSE` at the repository root.

The upstream composed prompt remains verbatim in
`../test/fixtures/learnharness-prober.txt`. Active fragments are unchanged
except for the two adaptations below (`docs/spec.md` §11).

PDF reading is approved but not built (`docs/decisions.md` §20). The "no PDF"
wording below and in the prompt fragments stays until the `pdf` tool lands.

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
The legacy loader and all legacy prompt files are unchanged.

## Goal-first learning (increment 2): the teacher

Copied from upstream `713377f366771e3e4730e6acd1bc290e0ebc6d6e` (AGPL-3.0):
`src/agent/prompts/teacher/{05-method,10-planning,20-teaching,28-predictions,30-question-principles}.md`.
The upstream composed teacher prompt (`composeInstructions("teacher")`) is pinned
in `../test/fixtures/learnharness-teacher.txt`. Teacher composition is the
shared base, the sorted `teacher/` fragments, then the seven shared fragments
with `teacher-shared/30-learner-files.md` in place of the learner-files one.

Adaptations (reasons for `docs/spec.md` §11):

- `40-jobs.md`, `50-demos.md`, `55-images.md` are not copied: their research,
  pdf, demo, visual and show_image tools do not exist here.
- `10-planning.md`: "dispatch research to check it" becomes settle the doubt or
  flag it plainly (no research tool). Every other line is verbatim. The
  "demo" mention in `20-teaching.md` is illustrative and kept verbatim.
- `teacher-shared/30-learner-files.md`: the conversation, the bounded
  `lab_list`/`lab_read` course tools, the explicit Use this lab choice, then
  upstream's "Learner files" paragraph adapted to read-only `read`/`ls`/`find`/
  `grep` over the learner's allowed folders only (text only; outside or no
  folders → ask him to add one in Settings or paste an excerpt), and no
  execution/PDF/image/web/research/cross-session knowledge-graph tools
  (`plan_init` is the session map). Its "Working in a chosen lab" section applies
  `docs/teaching-methodology.md` §§12–13: Crux hints → wrong-belief question →
  one-sentence answer only when asked; direct tooling help; a complete numeric
  or yes/no outcome/confidence %/because before running; private tutor numbers;
  learner gap explanation before one tagged applied check, repairing misses.
  The bounded experiment (`docs/decisions.md` §17) uses existing code, external
  commands and learner-written Predictions/Results, with no tutor code or file
  edits. Evidence is pasted summary/logs or existing allowed-folder `read` of a
  learner-named run file, with run identity/time window requested; missing
  evidence, historical Results and filenames cannot establish a fresh outcome.
  A denied read keeps the paste/Settings fallback. Conversational run forecasts
  use ungraded `ask_user_question`, not the copied conceptual prediction cycle.
  Tests check this instruction contract and unchanged upstream bytes, not live
  tutor compliance, durable hidden commitments or learning quality.
- `learning-prober/10-probe-doctrine.md` restores upstream’s conclusion, with the
  learner-list addition below, and adapts its grounding section, which keeps
  upstream's `read` sentence and drops the
  unarmed `pdf`/`research` clauses: the temporary assessment-only
  stop is removed, since the teacher follows.
- `learning-shared/30-learner-files.md` (prober): no lab at the start; a lab the
  learner chooses arrives as a message; the same restricted learner-files
  paragraph as the teacher (read-only `read`/`ls`/`find`/`grep` over allowed
  folders, text only); no execution/PDF/image/web/research or cross-session
  knowledge-graph tools.

Learning `probe_done` keeps upstream's description; its acknowledgment describes
the learner’s starting point and the full teacher assessment separately. The
legacy probe’s acknowledgment keeps its assessment-only stopping point.

## Separate learner-facing starting point (owner, 2026-11-08)

Both probe doctrines always request `assessment.forLearner`: a short markdown
bullet list in second person, scaled to the assessment (roughly one or two
bullets per strand, without a fixed cap). Each bullet is one short plain sentence;
grouping by strand with short bold labels is fine. Cover what you have solid,
where it got shaky and what comes first, matching where the summary says teaching
should enter (without a summary, the strand teaching starts from), not the end goal.
Its required authoring field follows summary and carries the same limits: no
teaching instructions, confidence numbers, floor/ceiling jargon or words about
the probe itself (sampled, probe, questions asked); use the learner's own terms,
not coined names. Existing strands and summary remain unchanged for the teacher;
the native reader puts them behind a collapsed “What the tutor was given” disclosure. Old
records without the field retain their original presentation; record/contract/wire
schemas stay optional, while new tool calls missing it receive a correctable error.
The owner’s reason and full upstream citations are in `docs/spec.md` §11 and `docs/decisions.md` §19.
Provenance fixtures remain untouched; tests check the exact doctrine addition and
all other upstream schema bytes after removing the property and its required-list
entry, not live model compliance. Legacy wording says “what to work on first”
without promising a teacher turn.
