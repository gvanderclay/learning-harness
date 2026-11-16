---
id: "01"
title: "How LearnHarness lets a lesson read earlier sessions"
label: wayfinder:research
status: closed
assignee: research subagent (done)
map: ../map.md
blocked-by: []
---

# How LearnHarness lets a lesson read earlier sessions

## Question

How does LearnHarness, at the commit in the local clone, let the tutor read what the learner did in earlier sessions? Name the tools, what each returns, what is stored and when, how the prober is told to use the results, and what it costs. Then say which claims in `.scratch/reports/knowledge-graph-port-plan.md` and `docs/course-map-plan.md` §3 and §8 still hold.

Feeds: "What a lesson reads from your past".
Start from: `~/workspace/learnharness` (local clone, `cb25c8e`), `docs/learnharness-notes.md`, `.scratch/specs/context-prompt-plan/F-graph.md`.

## Resolution

Closed 16 November 2026. Findings: [research/01-learnharness-earlier-sessions.md](../research/01-learnharness-earlier-sessions.md) (LearnHarness at `cb25c8e`; GitHub main was at the same commit).

**Answer.** LearnHarness's tutor sees very little of the learner's past. During the assessment it has two tools:
- `list_sessions`: one line per earlier session that had something extracted from it, with title, kind, a count and dates.
- `list_propositions`: for one session, the **names** of the points that were taught there. No statements, no levels.

It sees nothing the learner did: no answers, no confidence, no assessments, no practice results. The data is extracted from the teacher's own prose only, by a background job after a turn. The teaching phase has neither tool.

The copied instruction says these tools "show what he already holds from earlier sessions — a strand held solid needs no re-probing". That overstates what the tools return: they cannot tell a point the learner holds from a point that was mentioned once.

**What this means for the map.** A lesson that reads what the learner *did* before (answers, assessments) is not something to copy from LearnHarness. It is new here, and a deviation to record under `docs/spec.md` §2 and §11.

**Corrections owed to tracked docs** (not made; implementation and docs are frozen):
- `docs/course-map-plan.md` §3 says upstream returns "names, levels and dates only". It returns no levels.
- `docs/learnharness-notes.md` says the probe "judges from the evidence there". There is no evidence there, only names and dates.

**Checked by the coordinator against the source:** `src/agent/tools/graph.ts` (tool descriptions and the names-only output), `src/agent/prompts/prober/10-probe-doctrine.md` line 9 (the quoted sentence), `src/core/coverage.ts` lines 1 to 50 (teacher prose only). Not re-checked: extraction cost figures, the claim that practice writes nothing to the graph, the review of the port plan's other claims.
