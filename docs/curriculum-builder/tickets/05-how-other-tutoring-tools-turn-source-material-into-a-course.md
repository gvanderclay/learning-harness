---
id: "05"
title: "How other tutoring tools turn source material into a course"
label: wayfinder:research
status: closed
assignee: research subagent (done)
map: ../map.md
blocked-by: []
---

# How other tutoring tools turn source material into a course

## Question

How do other tutoring tools, open source first, turn source material into a saved course of ordered units: what they store per unit, how units are sized and ordered, how prerequisites are found, and how the result is shown to the learner for approval? Which of those choices have evidence behind them?

Feeds: "What a course and a lesson contain", "How a source curriculum is cut into lessons".
Start from: `~/workspace/DeepTutor` (local clone; `deeptutor/learning/`), `docs/course-map-plan.md` §2 and §3 (re-open the sources it cites before relying on them), then the web.

## Resolution

Closed 16 November 2026. Findings: [research/05-prior-art-course-building.md](../research/05-prior-art-course-building.md). Read: DeepTutor at `60fb3bd` (local clone), and the sources or first-party docs of five other tools (Tutor, OATutor, Oppia, Trivium AI, ClassBuild) plus one page on Math Academy.

**Answer.**
- **What a saved course holds elsewhere.** An ordered tree of units. Each unit has a name, a one-sentence objective and a link back to the source. Lesson prose is not stored up front; it is written when the unit is taught. The most careful example, the tool called Tutor, stores the source section and an exact quote for every unit.
- **How units are sized.** Every number found is a product or cost judgement (2 to 7 objectives per module, 8 or 20 modules, 150 to 300 words per lesson). The only stated reasoning is Tutor's: "one idea teachable in one lesson". Nothing found studies the right size.
- **What a unit builds on.** Where it exists it is set by the model and mostly not enforced. DeepTutor stores it and never reads it when choosing the next unit. Tutor warns and does not block. Math Academy enforces it, with a hand-built graph.
- **Who chooses the next unit.** Tutor and DeepTutor both suggest an order and let the learner jump. The study the earlier draft cites (Karich 2014) does say the overall effect of learner control was almost zero (g = 0.05), but it is about learner control in general across 18 articles, not specifically about who picks the next task. It makes "learner chooses, with a recommended path" defensible as a default. It does not show it beats a fixed path.
- **A different choice from ours.** DeepTutor's current default does not keep the source's structure. Its first tutoring session designs the outline around the learner's goal, accounts for every source, and asks the learner about prior knowledge, level and time first.
- **Approval.** DeepTutor shows an exact preview of each change before committing it. Tutor reports what in the source it could not place.
- **The research the earlier draft cites.** All six sentences are supported by the pages opened, four of them from abstracts only. Two are narrower than the draft implies: Karich (above), and Kestin 2025, where the structure enforced by the app was the order of parts within one physics problem, not the order of a course.

**Limits of the evidence.** No source studies AI-built courses or adult design skill. Paywalled papers were read as abstracts. Commercial course generators were not surveyed.

**Checked by the coordinator:** DeepTutor's commit, the "do not gate learning" note in `objective_relations.py`, the `next_objective` order in `policy.py`, the unit fields in `models.py`, and the Karich abstract on the publisher's page. Not re-checked: the five other tools, the remaining papers.
