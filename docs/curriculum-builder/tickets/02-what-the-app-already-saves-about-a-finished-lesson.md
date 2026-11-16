---
id: "02"
title: "What the app already saves about a finished lesson"
label: wayfinder:research
status: closed
assignee: research subagent (done)
map: ../map.md
blocked-by: []
---

# What the app already saves about a finished lesson

## Question

What does this app already save about a learning session that a later lesson could read back: the assessment, strands, the learner-facing summary, every answer with confidence, the plan, teaching checks, review items? For each, where is it stored, in what shape, and how does it differ between older and newer session records? How are all sessions listed today?

Feeds: "What a lesson reads from your past", "What a lesson reports back to the course", "Where a course is saved".
Start from: `docs/spec.md` §8, `packages/record/src`, and real records in `~/workspace/legacy-labs/.learning-harness/sessions/`.

## Resolution

Closed 16 November 2026. Findings: [research/02-what-a-finished-lesson-saves.md](../research/02-what-a-finished-lesson-saves.md).

**Answer.**
- A lesson is one JSON file, `<labs>/.learning-harness/sessions/<id>.json`. It is a transcript. The goal, each graded answer (right or wrong, confidence, the learner's written reasoning), the assessment with its strands, the learner-facing summary, the plan and the position in it can all be derived from it. There is no tidy "result" object.
- Nothing today reads another session on the tutor's behalf. The only thing that crosses sessions is the Review inbox, at the level of single questions.
- There is no stored "completed" flag for a lesson.
- Sessions are listed by reading the directory: id, title, phase, dates, and whether a question is waiting.
- Private and never to be passed on: answer keys and explanations (they also sit verbatim in the saved tool-call arguments, so copying a transcript copies them), criterion expectations and evidence, receipts, practice model solutions, compaction summaries.
- A course record would sit naturally at `<labs>/.learning-harness/courses/<id>.json`, inside the folder the learner-file tools are already refused.

**Limits of the evidence.**
- Only two real records exist on this machine: `learning_bb8d3415…` (legacy-labs) and `learning_f7518da2…` (software-learning). The sessions cited in `docs/course-map-plan.md` §1, including the algebra one, are no longer on disk.
- Neither surviving record reached teaching, so the shapes for teaching checks, practice and review come from code and tests.
- Correction to the findings: they say `learning_bb8d3415…` has one failed `probe_finish_choice` call. The record ends with a second `probe_finish_choice` call that has no saved result, carrying the draft assessment. So a finish choice was pending when the session stopped. There is still no concluded assessment. (Checked with `jq` on the record.)

**Checked by the coordinator:** the two session directories, `listLearning` in `packages/record/src/store.ts`, the last entries of the bb8d record. Not re-checked: the per-fact table's line references.
