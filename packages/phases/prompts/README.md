# Prompts

Copied from LearnHarness (https://github.com/amosblomqvist/learnharness),
commit dc4c398d5167865b84b0ccb3ec809eb88bf8f65f.
LearnHarness is licensed under the GNU Affero General Public License v3.0.
These copies retain that license. See `LICENSE` at the repository root.

The upstream composed prober prompt remains verbatim in
`../test/fixtures/learnharness-prober.txt`. The base and six shared
fragments are copied from it unchanged:

- `src/agent/system-prompt.md`.
- `src/agent/prompts/shared/10-voice.md`.
- `src/agent/prompts/shared/15-accuracy.md`.
- `src/agent/prompts/shared/16-mental-model.md`.
- `src/agent/prompts/shared/20-question-tools.md`.
- `src/agent/prompts/shared/25-confidence.md`.
- `src/agent/prompts/shared/40-formatting.md`.

Upstream's `shared/30-learner-files.md` has no unchanged copy: each agent
composes its own adapted variant (`learning-shared/` for the prober,
`teacher-shared/` for the teacher) under that name, so it sorts into the
same place. The prober doctrine is `learning-prober/10-probe-doctrine.md`.
Both are described below. The lab-first probe's adapted doctrine and
learner-files fragment were removed with that flow.

Composition follows `src/agent/prompt-segments.ts`,
`src/core/prompt-segments.ts`, and `composeInstructions` in
`src/agent/teacher-agent.ts`. The shared base precedes the sorted phase
fragments and then the sorted shared appendix. Each fragment is trimmed.
Empty fragments are omitted. The separator is `"\n\n---\n\n"`.
Static and faux tests check composition, provenance and request boundaries,
not real tutor compliance.

## Goal-first learning (increment 1)

`learning-prober/10-probe-doctrine.md` copies
`src/agent/prompts/prober/10-probe-doctrine.md` at upstream
`713377f366771e3e4730e6acd1bc290e0ebc6d6e` (AGPL-3.0).
The original source is pinned in
`../test/fixtures/learnharness-goal-prober.txt`.
Goal clarification, dependency reasoning, bracketing and evidence requirements
remain verbatim, except that the doctrine names this app's graded tools
(`probe`/`recall`) where upstream said `quiz`/`explain` (spec §11). The upstream conditional persistent-map paragraph is
retained: its tools are absent, so the prober just probes.

Historical (increment 1 only, superseded by increment 2 and the later PDF step,
`docs/spec.md` §11):
the doctrine then added an assessment-only stopping point and dropped file, PDF
and research access, and `learning-shared/30-learner-files.md` described
conversation/excerpts only, with no file access.

Current layout: the goal prober composes the shared base, its doctrine, the six
copied `shared/` fragments, and `learning-shared/30-learner-files.md`
appended under the name `30-learner-files.md`, so it sorts between
`25-confidence.md` and `40-formatting.md` where upstream's learner-files
fragment sat.

## Goal-first learning (increment 2): the teacher

Copied from upstream `713377f366771e3e4730e6acd1bc290e0ebc6d6e` (AGPL-3.0):
`src/agent/prompts/teacher/{05-method,10-planning,20-teaching,28-predictions,30-question-principles}.md`.
The upstream composed teacher prompt (`composeInstructions("teacher")`) is pinned
in `../test/fixtures/learnharness-teacher.txt`. Teacher composition is the
shared base, the sorted `teacher/` fragments, then the six copied `shared/`
fragments plus `teacher-shared/30-learner-files.md`, appended under the name
`30-learner-files.md` so it sorts into upstream's learner-files position.

Adaptations (reasons for `docs/spec.md` §11):

- `50-demos.md` and `55-images.md` are not copied: their demo, visual and
  show_image tools do not exist here. `40-jobs.md` was likewise omitted in
  this increment; the PDF step later copied only its learner-source
  paragraph, with a synchronous `pdf` result (`docs/spec.md` §11, PDF
  step 4 row). Research remains unarmed.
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
  stop is removed, since the teacher follows. The PDF step later restored the
  `pdf` clause; `research` stays dropped.
- `learning-shared/30-learner-files.md` (prober): no lab at the start; a lab the
  learner chooses arrives as a message; the same restricted learner-files
  paragraph as the teacher (read-only `read`/`ls`/`find`/`grep` over allowed
  folders, text only); no execution/PDF/image/web/research or cross-session
  knowledge-graph tools. The PDF step later added `pdf` for PDFs to both
  learner-files variants.

`probe_done` keeps upstream's description; its acknowledgment describes
the learner’s starting point and the full teacher assessment separately.

## Separate learner-facing starting point (owner, 2026-11-08)

The probe doctrine always requests `assessment.forLearner`: a short markdown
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
entry, not live model compliance. The `probe_done` schema's field description
says “what to work on first”; the doctrine says “what we'll work on first”.

## Separate practice sessions

`practice/10-doctrine.md` copies LearnHarness `a636647`'s corresponding file verbatim (AGPL-3.0). `practice/00-base.md` copies it with the capability claims this app lacks removed (graph starts, free-form entry, dismissal synthesis, background fact checks, map readers, PDF jobs; spec §11); a test rebuilds the upstream bytes from those documented edits. Composition has no teaching system base: sorted practice fragments, then the existing shared voice, accuracy, mental-model and formatting fragments, matching upstream `src/agent/prompt-segments.ts` 37–43/73–97 except for the unavailable side-helper fragment. Question/confidence mechanics do not compose.

`practice/20-local-material.md` is the explicit local adaptation: saved-plan entry and its on-demand source-material reader rather than graph/free-form entry; existing always-restricted files and synchronous PDF rather than research/jobs; no graph, helper conversations or Esc/dismiss synthesis. It overrides the copied base's unavailable capabilities without editing the doctrine. The material reader and plan-node target normalization, original-solution reveal, hint/retest outcome metadata and learner-paced pause are described in spec §11 and decisions §36. Prompt/lifecycle tests establish composition/mechanics, not live model compliance.

## Built course lesson attempts

`course-lesson.md` is an app-specific suffix, not an upstream copy. `Sessions` appends it to prober and teacher instructions only when the record has an immutable course-lesson packet. It narrows preparation to the packet’s exact ordered outcomes and supplied copied material while retaining adaptive probing and the existing checker/receipt contract. Typed-goal composition and upstream fixtures are unchanged. `docs/spec.md` §§2/11, decision §74 and `docs/course-lesson-attempt-trial.md` record the reason, the first two live question runs and the whitespace-only quote-repair evidence.
