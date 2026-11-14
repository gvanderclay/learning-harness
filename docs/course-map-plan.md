# Course map: plan for review

Status: **draft for owner review, 2026-11-13. Not approved. Nothing is built.** Approving this plan does not authorize code; each build slice in §12 is approved separately.

This plan adds a layer above learning sessions for goals too broad for one session, such as software architecture or senior system-design interviews. A **course map** splits the broad goal into tracks of facets. Each facet is taught in an ordinary learning session, and what you showed in one session carries into the next. Narrow goals such as "algebra" don't change.

## 1. The problem, from saved sessions

Every broad goal so far tried to plan the whole subject inside one session, and taught almost nothing. All records are in `~/workspace/legacy-labs/.learning-harness/sessions/`.

| Session | Goal | What happened |
|---|---|---|
| `learning_04a990f1…` (2026-11-06) | "orientation across the field first… a balanced learning route… suggest hands-on labs" | 6 strands assessed. `plan_init` drew 27 nodes, then 43 after revision (system-design and coding tracks), then 55 (general SWE interviews). After that: **2 teaching cards on 1 node in 142 minutes.** |
| `learning_91c1ed38…` (2026-11-11) | senior/staff system design, "work on the most important gap first" | 4 strands assessed, a 24-node plan, **no teaching cards** in 37 minutes. |
| `learning_4d7dbc09…` (2026-11-12) | senior/staff system design with book material | The diagnostic brief narrowed from 8 criteria to 2, then 1; repeated empty stops (`.scratch/reports/latest-learning-session-audit.md`). |
| `learning_7156e012…` (2026-11-13) | "algebra" | A narrow goal: an 11-question assessment, a 9-node plan, and about 20 teaching cards. It works without this plan. |

The 6 Nov session shows that you want tracks and a route across the field. The app already tries to build one, but inside a single session's `plan_init`. That plan is meant to be the minimal tree for one session (`teaching-methodology.md` §7b), and nothing saves progress across sessions. LearnHarness's plan is the same: it *"WRITES the map and never tracks progress"* (`../learnharness` `a636647`, `src/agent/tools/plan.ts` 26–36; `src/core/contracts/plan.ts` 48).

## 2. Research basis

Sources opened on 2026-11-13. They support the shape of this plan, not its exact details.

- **Two loops are the standard tutoring-system design.** The outer loop picks each task; the inner loop guides each step and updates a student model that the outer loop uses. There are four common outer-loop designs: the learner picks from a menu, a fixed sequence, mastery learning, or per-skill macroadaptation. VanLehn (2006), *The Behavior of Tutoring Systems*, https://cs.uky.edu/~sgware/reading/papers/vanlehn2006behavior.pdf. This app has only an inner loop.
- **Mastering a unit before moving on helps.** A meta-analysis of 108 controlled evaluations found positive effects on examination performance. Kulik, Kulik & Bangert-Drowns (1990), https://eric.ed.gov/?id=EJ415887.
- **Spacing learning across sessions helps, robustly.** 839 assessments in 317 experiments. Cepeda et al. (2006), https://pubmed.ncbi.nlm.nih.gov/16719566/. These are verbal-recall tasks, not design skill.
- **Who chooses the next task barely matters.** The overall effect of learner control was g = 0.05, "almost zero". Karich, Burns & Maki (2014), https://experts.umn.edu/en/publications/updated-meta-analysis-of-learner-control-within-educational-techn/. So this plan builds no recommendation engine for the next facet.
- **An overview up front has a small benefit.** 135 studies of advance organizers found "a small facilitative effect". Luiten et al. (1980), https://eric.ed.gov/?id=EJ233231.
- **Structure must be enforced by the app, not only by the prompt.** A Harvard AI-tutor trial found *"a system prompt could not reliably provide enough structure"* and built sequencing into the platform. Effect 0.63; 0.73–1.3 after correcting for students scoring at the ceiling. Kestin et al. (2025), https://www.nature.com/articles/s41598-025-97652-6.
- **Tutoring effects depend on alignment.** A median gain of 0.66 SD, but it depended heavily on whether tests matched what was taught. Kulik & Fletcher (2016), https://eric.ed.gov/?id=EJ1090502.

Gaps: the evidence comes from school and college maths, physics, recall and DBMS-style courses. Nothing found studies AI-generated course maps or adult design skill. An earlier bounded search also found *"no direct comparative outcomes study"* of system-design curricula (`.scratch/reports/system-design-curricula-open-and-evidence.md`).

## 3. What the reference projects do

| | Course or curriculum layer | Carry-forward between sessions |
|---|---|---|
| LearnHarness `a636647` | None. Searching for curriculum, learning path, roadmap, study plan, track and next session in `src/`, the prompts and the README found nothing. | A knowledge graph of taught propositions. The prober reads it through `list_sessions` and `list_propositions`: names, levels and dates only (`src/agent/tools/graph.ts` 9–26). *"a strand held solid needs no re-probing"* (`src/agent/prompts/prober/10-probe-doctrine.md` 9). |
| DeepTutor `60fb3bd` | A mastery path: modules → knowledge points with prerequisites (`deeptutor/learning/models.py` 81–112; `LearningProgress` 736+). `next_objective` chooses an unanswered question, then a due review, then the first unmastered point, otherwise the path is complete (`policy.py` 281–294). Knowledge types include DESIGN, with a qualitative gate (`models.py` 25–29, `policy.py` 74–80). | Mastery levels, evidence and reviews stored on the path. |
| This app | None. `spec.md` §3 lists "course catalog" and "knowledge graph" under Later. | The Review inbox spans sessions for saved questions only (`spec.md` §8, "Course review aggregate"). |

This plan takes the outer loop's **shape** from DeepTutor (facets with prerequisites, one at a time) and the **carry-forward** idea from LearnHarness, in reduced forms. It copies neither DeepTutor's mastery scoring and next-objective policy nor LearnHarness's proposition graph.

## 4. Principles

1. **One facet per session.** Inside a session nothing changes: goal check, probe, a minimal plan for that facet, then teaching with predict and check.
2. **The map is saved state the app owns,** not a long `plan_init` diagram inside one session.
3. **The learner picks the next facet.** The map shows the suggested order and prerequisites; there is no recommender (Karich 2014).
4. **Status is evidence, not a score.** A facet shows what happened and links to its sessions. There are no mastery percentages (see `app/README.md`: *"plan-node position is not a mastery score"*).
5. **The start screen stays goal-first.** The map is a destination you open, not a dashboard you must pass through (`docs/experience-map.md`, "Learning entry"; see §11).
6. **Narrow goals are unaffected.**

## 5. Learner experience

### 5.1 Starting a broad goal

1. You type a goal on the start screen, as today.
2. The prober clarifies the goal with `ask_user_question` (target, background, time available), as it already does.
3. **New:** if the clarified goal clearly needs more than one session, the prober asks with a card instead of probing everything:
   > *This goal is bigger than one session. Build a course map first, or focus on one part now?*
   > - **Build a course map** (Recommended)
   > - **Focus on one part now:** the prober continues as today, scoped to one facet you name or choose.
4. If you choose the map, the tutor drafts it (§6) and shows it in the session as a diagram, using the same renderer as plan maps today. Below it is a short list: the tracks, and each facet's one-line reason. One facet is marked **Start here**, with the reason.
5. A card asks: **Accept the map** / **Change it**. Changes work like plan revisions today: you say what to change, and it redraws.
6. When you accept, the map is saved (§7), and the session continues as the **first facet's** session. The goal narrows to that facet and the normal probe runs, scoped to it. You don't need to open a new window.

### 5.2 The course screen

- A new **Course** destination, reached from the toolbar like **Review**. It's available from the start screen and from a facet session, and it never starts a tutor run.
- It shows the course goal, then each track as a short ordered list of facets. Each facet row has:
  - the title and a one-line reason;
  - prerequisites ("after: Replication basics");
  - a status: **Not started**, **In progress** (with a link to the session) or **Covered** (with the date and a link). Facets whose prerequisites aren't covered yet are shown, not hidden or locked;
  - for a covered facet, the assessment's learner bullets (`assessment.forLearner`) from that session, folded under "What you showed".
- Actions:
  - **Start**: a not-started facet creates a learning session for it.
  - **Resume**: an in-progress facet opens its session.
  - **Edit map…**: opens a session turn that revises the map (§5.5).
- If you have several courses, the screen opens on the most recently used one, with a chooser.

### 5.3 A facet session

- **Toolbar:** the title is the facet, and the subtitle is the course and phase: *Caching and invalidation*, then *Software architecture · Probe*.
- **The probe starts from earlier evidence.** It receives what earlier facet sessions in the same course found (§8). It doesn't re-probe strands they showed as solid, and it says so in one sentence: *"From your replication session: you've shown X. I'll start from Y."*
- **The plan stays small.** `plan_init` covers this facet's minimal tree only. If it needs another facet's material, it names the prerequisite instead of absorbing it into this plan.

### 5.4 Ending a facet

- When the facet's goal is reached, the teacher's closing `ask_user_question` (added on 2026-11-13, decision §41) offers, in a course session:
  - **Next facet: <title>** (the next one in suggested order whose prerequisites are covered);
  - **Review this facet**;
  - **Go deeper on this facet**;
  - **Stop here**.
- **Marking a facet covered is your choice.** It happens when you choose **Next facet** or **Stop here** at the close, or **Mark covered** on the course screen. The app never infers it from scores. **Mark not covered** reverses it.
- Choosing **Next facet** creates that facet's session and opens it.

### 5.5 Changing the map

- **Edit map…** on the course screen, or asking in any facet session ("add a security track"), revises the map. The tutor redraws it and asks you to confirm with a card.
- Each accepted revision is a new map revision. Facets keep their IDs, and sessions keep their links. Removing a facet that has sessions archives it rather than deleting it.

### 5.6 Review

**Review later** works as today. The Review screen gains a course filter and shows the facet as each item's source. Spacing stays per question (§8 of the spec); this plan adds no facet-level scheduling.

### 5.7 Narrow goals

If the prober judges that the goal fits one session, nothing in §5.1 step 3 happens: no card, no map. "Algebra" behaves exactly as on 2026-11-13.

## 6. What the map contains

Proposed bounds; open to review:
- 1–4 **tracks**, each with 2–8 **facets**, and no more than 20 facets in total. The 6 Nov session's 55 nodes and "AI engineering deferred" show why a hard cap is needed.
- Each facet has:
  - a stable `id`;
  - a `title`;
  - a one-line `why` tied to your goal;
  - a `goal`: one sentence, used as the facet session's opening goal;
  - `after`: prerequisite facet IDs, which must not form a cycle;
  - an optional `kind`: `concept` | `procedure` | `design` (§10, open question 3).
- The course has:
  - a `goal`;
  - `context` (target, time, background, from the clarifying answers);
  - a **Start here** facet ID and its reason;
  - `sources`: optional evidence handles from your allowed folders that informed the map, for example the System Design Primer, which are already allowed folders. A map built without sources is labelled general, like consented-unsourced practice today (`teaching-methodology.md` §16).

The map tool validates these bounds and the prerequisite graph, refuses invalid input with a reason, and never truncates silently.

## 7. Storage

- **Course file:** `<labs-directory>/.learning-harness/courses/<course-id>.json`, an app-private record next to `sessions/` and `progress.json`, protected from learner-file tools by the same private namespace (`spec.md` §8). It holds:
  - the map revisions, append-only, with the current revision;
  - facet status events (covered and uncovered, with time and source);
  - links from facets to sessions.
- **Session link:** a learning session started for a facet is stamped at creation with an immutable `course: {courseId, facetId, mapRevision}`, the same way the probe policy is stamped. Unstamped sessions are ordinary learning. Existing records are not changed and get no backfill.
- **Writes** use the existing store lease and atomic rename. A course mutation and a session creation are two files, so creation records the course reference first, and the course file's link is written after the session exists. Reopening repairs a missing link from session stamps. There are no multi-file transactions.
- **Later, not now:** export to `course/` in the planned `software-learning` repo (`docs/course-repo-plan.md`) as readable markdown.

## 8. Carry-forward to the next facet's probe

- **Input:** a bounded catalog of earlier sessions in the same course:
  - facet title and date;
  - the saved `probe_done` strands (name and assessment text) and `forLearner`;
  - the last plan node reached;
  - counts of teaching checks right and wrong, with confidence.

  It is limited to roughly the 5 most recent facet sessions and a fixed character budget. All learner and file text is JSON-escaped inside a data delimiter, the same way the evidence catalog already does it (`spec.md` §6.3, new-policy prober tool composition).
- **Delivery:** request system text, like the evidence catalog. It is not a tool and not a schema change.
- **Prompt (prober):** strands shown solid in earlier course sessions are not re-probed; bracket only the facet's new strands and any earlier strand marked shaky. Adapted from LearnHarness `prober/10-probe-doctrine.md` 9.
- **Limits:** this is earlier evidence, not proof of current knowledge. If the facet relies heavily on an earlier strand, one confirming question is allowed. Nothing crosses between courses in this plan.

## 9. Changes by area

| Area | Change |
|---|---|
| Prompts | Prober "make the goal concrete": the breadth card (§5.1). A course-drafting section with the map bounds. Facet scoping for probe and plan. Teacher closing choices in course sessions. Carry-forward rule (§8). |
| Tools | `course_propose {map}`: validates and shows the map, prober only, before a probe target exists. `course_revise`. Course status changes come from saved learner choices, not from a model tool. |
| Record | `course` stamp on learning sessions; new course store; reducers, invariants and crash points following the existing record patterns. |
| Session | Carry-forward catalog builder; facet session creation from a course; closing choices mapped to status events. |
| Contract | Course list, open and status endpoints; a course reference in session summaries and snapshots; Review filter. OpenAPI and generated Swift. |
| App | Course toolbar destination and screen (§5.2); course and facet in the toolbar title; Next facet opens the new session. |
| Docs | `spec.md` §3, §5.2, §8 and §11; `decisions.md` new entry; `experience-map.md` amendment (§11); `teaching-methodology.md` adaptation note for the outer loop. |

## 10. Open questions for the owner

1. **Where the map is drafted.** In the first session (§5.1, proposed: no new session kind), or in a separate "course planning" session kind?
2. **Map bounds.** Are 4 tracks, 8 facets per track and 20 total right?
3. **Design facets.** DeepTutor gates DESIGN knowledge qualitatively. Should design facets end with a short design exercise (you explain a design; the tutor critiques it) instead of only multiple-choice checks? That changes the teaching method (`teaching-methodology.md` §9) and would be its own decision.
4. **Labs.** Should a facet be able to point to a lab, such as cache-stampede for caching, through the existing explicit **Use this lab** choice?
5. **Existing sessions.** Leave them unlinked (proposed), or allow linking an old session to a facet by hand?
6. **Sources for the map.** Require grounding in allowed folders where available (proposed), or allow general maps freely?

## 11. Changes to approved decisions

- `docs/experience-map.md`, "Learning entry": *"Do not turn this into a course dashboard."* The start screen stays unchanged. The Course screen is a separate destination like Review, so this needs an amendment recording that a course destination exists and the entry stays goal-first.
- `spec.md` §3 lists "course catalog" and "knowledge graph" as Later. This plan brings forward a small part of each, and needs a scope decision.
- Copy rule (`spec.md` §2): LearnHarness has no course layer. Every part of this plan is an adaptation and needs recording in `spec.md` §11, with this plan's evidence.

## 12. Build slices

Each slice needs its own approval, a red-first test plan, `just check`, and a live owner check where stated.

1. **Map and course screen.**
   - Breadth card, `course_propose`, map validation and storage.
   - Read-only Course screen with Start.
   - Facet session stamping, and the first facet continuing in the drafting session.
   - Live check: you enter a broad goal again. Pass if the map is accepted within about 10 minutes, it stays within bounds, and the first facet session reaches teaching cards.
2. **Ending and moving on.** Closing choices in course sessions, covered and uncovered status, Next facet, Edit map.
3. **Carry-forward.** Catalog, prompt rule and tests. Live check: a second facet session asks no questions on strands the first one showed solid.
4. **Review by course.** Filter and source facet.

## 13. Not in this plan

Mastery scores or percentages; automatic choice of the next facet; scheduling facets over time; a cross-course knowledge graph; web research for curricula; drag-and-drop map editing; changes to how a single session teaches.

## 14. How we will know it works

Measured from saved records after slices 1–3, on your next broad goal:
- the map is drafted and accepted, with the first facet's teaching starting, in one sitting;
- facet plans stay small (the algebra plan had 9 nodes, versus 24–55 in the broad sessions);
- teaching cards per hour in facet sessions are comparable to the algebra session;
- second and later facet sessions spend fewer assessment questions on strands already shown.

These are the owner's judgements on a few sessions, not a controlled study.
