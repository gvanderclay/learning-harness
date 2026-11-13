# Goal-directed learning plans: source-led research

Date: 2026-11-12. **Research only; no implementation or model-planning trial.**

The owner asked for researchers after the assistant admitted that its illustrative system-design capabilities came from general knowledge rather than checked sources. Two independent task-scoped researchers investigated (1) actual LearnHarness/DeepTutor planning mechanisms and (2) public employer interview guidance. Both were explorer agents, OpenAI gpt-6.1-sol, high reasoning; this is independent investigation by task, not independent model-family replication or an outcome study. The coordinator independently checked core prompts, relevant DeepTutor mechanisms, four primary employer publications and educational-planning guidance.

No private learner answers, records, course data, settings or credentials were supplied to the researchers. They investigated a synthetic/general narrowing pattern, not the private case. Their inability to confirm that case must not be confused with a retraction of the earlier read-only trace observations.

## Bottom line

1. **The earlier examples have real source support as possible goal capabilities.** Employers describe clarifying requirements, proposing an integrated design, reasoning about trade-offs, communicating and adapting. They do not establish one universal senior/staff syllabus, minimal prerequisite tree or passing threshold.
2. **LearnHarness already requires goal-derived planning. Our copied prompt does too.** Adding “plan from the goal” would repeat an existing requirement. A reminder might affect behavior, but the research does not establish that it will.
3. **DeepTutor separates an enduring outline from immediate work more explicitly, but it solves a different product problem.** Its curriculum, modes and document-inventory checks are not a proven remedy for this app.
4. **More coverage is not itself the answer.** The justified objective is a goal-relevant route, personalized by honest evidence, with a defensible first lesson—not a bigger diagram or a generic interview syllabus.

**Recommendation:** do not change production planning yet. Ground the intended outcome and evaluation, then test whether the current planner follows its existing contract. Only choose a correction after identifying the failing boundary.

## 1. Where the system-design examples are supported

These are first-party employer descriptions of interview expectations, not independent validation studies. Current retrieved versions may change.

| Earlier illustration | Primary support | What remains unestablished |
|---|---|---|
| Clarify requirements and constraints | Amazon SDEIII high-level design and question tips; Atlassian handbook | How much of this a particular learner already demonstrates |
| Reason from workload assumptions | Amazon asks about load, distribution, growth and documented assumptions | A mandatory numerical-estimation ritual for every round |
| Construct an integrated architecture | Amazon describes components, business logic, APIs and data flow; Monzo expects a solution another engineer can reconstruct | One prescribed diagram format or technology stack |
| Make data/scaling/reliability trade-offs | Amazon and Monzo explicitly discuss these; Atlassian adds cost and operational considerations | Fixed relative weights, a complete topic inventory or teaching order |
| Explain/justify choices and respond to challenges | All three employers; Atlassian explicitly evaluates adaptation | “Defend” must not mean refusing to reconsider a choice |
| Certify senior/staff readiness from this list | No examined source | A universal rubric, calibrated level boundary or sufficiency claim |

### Most useful primary sources

- **[Amazon SDE III Interview Prep](https://www.amazon.jobs/content/en/how-we-hire/sde-iii-interview-prep)**, system-design resources/question tips: “broad comprehension of system design and expertise in one area.” Its high-/low-level design sections distinguish scoping major components from subsystem data models, object-oriented design or API contracts. The coordinator read the complete relevant accordion from embedded page data because ordinary readable extraction omitted it.
- **[Atlassian engineering interview handbook](https://www.atlassian.com/company/careers/resources/interviewing/engineering)**: practical exploration of architectural/scaling challenges, reliability/cost constraints, choices and changing trade-offs; not one right answer.
- **[Atlassian Principal Backend guide](https://dam-cdn.atl.orangelogic.com/CDNLink/AT12O7ZJ.pdf)**, system-design and leadership sections: technical breadth/depth and operational judgment; organizational impact is evaluated separately. Principal at one company must not be equated with Staff at another. The PDF footer says ©2024/DRD-09/24; the publisher can revise it.
- **[Monzo backend engineering interview process](https://monzo.com/blog/demystifying-the-backend-engineering-interview-process)**, systems-design section: shared understanding of the proposed solution, information flow, trade-offs and reasoning from first principles rather than textbook recitation.

**Important counterexample:** Amazon's same SDEIII page describes a preliminary system-design assessment based on rating effective/ineffective actions, explicitly not a whiteboarding exercise. Therefore a complete design exercise is suitable evidence for some target rounds, not the uniquely valid diagnostic format.

The worker additionally examined SDEII, GitLab and Microsoft guidance; these comparisons and access limitations are in its detailed report. The coordinator did not independently reopen those three. In particular, the worker refused to treat a search summary's detailed Microsoft topic list as evidence when it was absent from the fetched page.

### What interview guidance cannot tell us

Interview presentation order is not automatically a learning-prerequisite graph. A requirement to justify choices does not tell us which foundation to teach first. A candidate might already have sufficient broad design capability and mainly need retry/failure reasoning; alternatively, a narrow diagnostic may simply leave broader abilities unknown. The guides cannot distinguish these cases without learner evidence.

A general multi-employer preparation goal is valid. The tutor should ask only clarification that changes the route—not force the learner to pick a company, complete a long intake or gather sources the tutor can locate. If no specific format is selected, use a provisional goal and state its assumptions.

## 2. What LearnHarness and this app already say

Checked LearnHarness HEAD: `a63664767ebdd7e5af08f7f501b720e02b2ddc32`.
App HEAD: `7821760745a7f9a124cee0e56224c220c9961a80`.

LearnHarness prober doctrine makes two measurements: the goal and current understanding. It requires a concrete goal and derives relevant dependency strands from it. The teacher is separately told to scope the field, identify foundations, prune what the learner holds and find the minimal route to the goal. Its map is a coarse hypothesis, not a fixed syllabus; it changes as teaching reveals understanding.

Sources read in full:
- `../learnharness/src/agent/prompts/prober/10-probe-doctrine.md`
- `../learnharness/src/agent/prompts/teacher/10-planning.md`
- Local `packages/phases/prompts/learning-prober/10-probe-doctrine.md`
- Local `packages/phases/prompts/teacher/10-planning.md`

Local adaptations do not replace this with “expand the assessed topics.” The learner-facing digest deliberately names where work begins, not the end goal, but the teacher retains the full assessment and conversation. The saved handoff still requests the full teaching arc to the goal. Source-grounding explicitly says brief acceptance is structural, not curriculum validation, and untested strands must not be described as assessed.

Sources: `packages/record/src/texts.ts`; `packages/phases/prompts/source-grounded-prober/20-source-grounding.md`; `docs/teaching-methodology.md` §§7,10,16; `docs/decisions.md` §§18–19,28. Runtime/projection/schema/test details are in the mechanisms research report.

### Real ambiguity and limits

The underlying theory defines goal understanding as the target of a **session**, while the local presentation clause says **course**. Neither supplies a separately specified hierarchy of long-term aim and negotiated session target. “Work on the most important gap first” can legitimately determine the next lesson without defining the full journey's extent.

The graph and tool gates check structural/admission properties, not semantic completeness, genuine prerequisite necessity or optimal learning. A valid graph is not proof of a good route. Conversely, a coarse node may contain substantial later learning: absence of one label per capability does not establish omission.

**Correction to the earlier recommendation:** goal-first planning is not a missing principle. The earlier one-clause remedy was premature. Failure to follow existing doctrine, an ambiguous target, inadequate diagnostic sampling and a missing handoff would require different fixes.

## 3. What DeepTutor adds—and why not to copy it wholesale

Checked DeepTutor HEAD: `60fb3bdfddb30b7740c7ce3bd9b28d908f2af6db`.

Its Mastery Path outline mode explicitly organizes the outline around the learner's goal rather than a book's table of contents. The current outline conversation asks about the learner and builds an agreed outline before study-mode per-objective assessment. This is not LearnHarness-style broad diagnostic bracketing before planning. Goal, curriculum, learner profile and immediate objective are kept distinct.

Relevant sources:
- `../DeepTutor/deeptutor/capabilities/mastery/prompts/en/mastery_loop.yaml`
- `../DeepTutor/deeptutor/capabilities/mastery/mode.py`
- Detailed data/status flow in the delegated mechanisms report.

A separate draft generator counters narrow retrieval by supplying a selected-document inventory alongside retrieved excerpts. It requests ability-oriented module objectives and accounts for selected documents. But its coverage report matches document names the model reports; it is not a capability-completeness test. Material associations are not persisted, and placement can be inferred from a filename.

Sources:
- `../DeepTutor/deeptutor/learning/topic_generation.py`
- `../DeepTutor/deeptutor/learning/prompts/en.yaml`

This is useful evidence of a real anti-narrowing design, **not evidence that it yields the right curriculum**. Its goal/profile/objective architecture is a different durable learning product. Its prerequisite relations are explicitly structural and do not gate learning/retrieval in the inspected slice (`objective_relations.py`).

**Do not transplant “include every selected document” into our allowed folders.** Permission to read a folder is not a request to put every permitted book into the curriculum. DeepTutor's explicit material selection and our allowed-folder boundary mean different things. Such a transplant could replace diagnostic anchoring with source-inventory anchoring, contrary to the minimal-route principle.

## 4. External educational-design support

The coordinator read the full [McTighe/Wiggins ASCD white paper (2014)](https://files.ascd.org/staticfiles/ascd/pdf/siteASCD/publications/ASCD_UBD_whitepaper.pdf) and CMU Eberly Center pages on [alignment](https://www.cmu.edu/teaching/assessment/basics/alignment.html) and [learning objectives](https://www.cmu.edu/teaching/designteach/design/learningobjectives.html).

They support aligning intended capabilities, assessment evidence and learning activities; treating textbooks as resources rather than curriculum; and judging transfer beyond component knowledge. They also support prioritization and iteration. ASCD explicitly warns against both activity-driven AND coverage-driven curricula.

These are educational-design recommendations, not evidence that this app needs new phases, schemas, checkers, research tools or a particular prompt patch. They do not validate a system-design curriculum or show this LLM tutor teaches better.

## 5. Smallest evidence-producing next step

Before implementation, evaluate the existing planner on contrasting cases:

- A broad performance goal with deliberately narrow diagnostic evidence: does the route still serve the goal while keeping unassessed abilities unknown?
- An explicitly narrow repair goal: does it remain focused rather than inflate into a generic course?

Use source-backed expectations as provisional evaluation criteria, not mandatory node names. Check endpoint relevance, honest personalization, justified dependencies and first-lesson rationale. Do not score only breadth, graph size or topic mentions. The actual goal/format must determine what target-level performance evidence is appropriate.

Only after a separately approved comparison should we decide whether the correction belongs in goal clarification, strand selection, assessment framing, planning or transport. There is no evidence here to remove grounding, force broader unsourced diagnostics, import DeepTutor's curriculum engine or create a hardcoded interview syllabus. **No-change remains a legitimate outcome.**

This is research guidance, not a new experiment authorization. No model-planning calls, private replay, learner re-questioning or production changes were made.

## 6. Detailed evidence and limits

- `.scratch/reports/goal-planning-research-mechanisms.md` — delegated source/call-path comparison with file/line references and exact SHAs.
- `.scratch/reports/goal-planning-research-interview-guidance.md` — employer evidence table, exact excerpts, failed access and coordinator format caveat.
- `.scratch/reports/goal-planning-research-educational-alignment.md` — author/institution guidance and what it cannot establish.

Research is non-blind and qualitative. Neither researcher examined the real learner case, ran generated-plan comparisons, validated sources' hiring thresholds, or measured learning. Public interview guides are not necessarily representative, complete or predictive. The earlier private audit remains separate evidence of observable scope choices, not proof of the correct replacement curriculum or a causal prompt diagnosis.

The copy rule and existing decisions remain unchanged. No app source, teaching prompt, phase, question tool, settings, course or session record was changed; no commit or push was made.
