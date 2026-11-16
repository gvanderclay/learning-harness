---
label: wayfinder:map
title: "Curriculum builder"
status: closed
---

# Curriculum builder

## Destination

An approved design for the curriculum builder: every open decision closed, and the build split into slices. No code. Reaching it means someone can start building the first slice without asking a design question.

**Reached 17 November 2026.** All eighteen tickets are closed. The order of work and what each slice must prove are in [How the build is split into slices](tickets/16-how-the-build-is-split-into-slices.md). The owner lifted the freeze on implementation the same day. The map was written in `.scratch/wayfinder/curriculum-builder/` and copied here, unchanged apart from this paragraph and file paths, so that git tracks it. This copy is the one to keep current.

## Notes

**Domain.** LearningHarness, a macOS learning app. The builder is a general feature for any subject. Senior engineering interviews are the owner's first use of it, and nothing in the design may be specific to interviews.

**Words.**
- *Source curriculum*: outside material people already use to learn a subject (a roadmap, a book, a course site).
- *Labs folder*: the folder the app's spec calls "the course repo". It holds hand-written labs. It is not a course in this map's sense.
- *Course*: what the app saves. Its lessons, the recommended path through them, and the learner's progress.
- *Lesson*: the smallest piece of a course. It runs as an ordinary learning session.
- *Part*: a named group of lessons inside a course. A course has parts, and a part has lessons. There is no deeper nesting.
- *Unit*: a division the source curriculum itself makes (a chapter, a section, a file). One unit can become several lessons, and several units can become one.
- *Outcome*: something a lesson should leave the learner able to do. An ability, not an activity.
- *Lab description*: what the learner would build and what they would measure in a lesson. Short. The full lab is written when the lesson starts.
- *Builds on*: a hint that a lesson relies on an earlier one. It never locks anything.
- *Recommended path*: the order the course suggests. Breadth first: every lesson for the first milestone, then every lesson for the next, in part order within a milestone.
- *Target level*: how well the learner must be able to perform by the end of the course. It is where the learner is going, not where they are now. A course has one only when the learner's goal names one.
- *Level description*: what the builder writes down about the target level and the milestones, from referenced outside material. The learner approves it before any lessons are built.
- *Milestone*: a stage on the way through a course. Every course has milestones, whether or not the goal names a target level. Each lesson is marked with the lowest milestone that needs it.
- *Score*: a number for one outcome, worked out from the learner's recent graded answers on it. The formula and the pass mark are DeepTutor's.
- *Shown*: an outcome whose score has passed the mark, with at least one correct answer in the learner's own words.
- *Claimed*: a lesson the learner has marked as already known without taking it. It moves the learner on and does not count towards a milestone.
- *Archive*: the app's own copy of sources. Every source of every course is copied into it, and builds and lessons read only from it. There is one archive for the app.
- *Builder's own*: the mark on anything in a course that did not come from the source curriculum.
- *The stop*: the one pause in a build, after the builder has read every source's contents and before it builds any lesson. The learner approves or corrects each proposal there. It is the only place the learner asks for changes.
- *Build report*: the note at the top of a newly built course: lessons that failed the check, what was left out, and what the build cost.

**Settled while charting** (16 November 2026, with the owner):
- The builder starts from an existing source curriculum. Path 1: the learner supplies one or more. Path 2: the app researches and proposes candidates and the learner chooses. Path 3, building one from scratch, is a last resort and gets only the simplest design here.
- The build is a bulk step. It turns a source curriculum into ready-to-start lessons. It does not assess the learner and does not tailor the course.
- A course is as large as it needs to be. No cap on the number of lessons.
- A stronger model than the lesson tutor does the build. Taking a long time is acceptable when it improves teaching.
- Each lesson assesses the learner itself, as lessons do today.
- A lesson can read everything the learner has done in the app, not only earlier lessons of the same course.
- The learner chooses the next lesson and can start any of them. The course always shows a recommended path.
- Source curricula come in the forms the app can already read: local folders, PDFs including whole books, and web pages.
- How a single lesson runs is in scope only where the course touches it: what a lesson is given, what it reads from the past, and what it reports back.

**Standing preferences.**
- The owner wants to avoid taking the model's word for anything in a course. Prefer legitimate, referenced material. Where the builder must use its own judgement, mark it and tie it to something the owner approved.
- Ask questions against a small concrete example. Abstract options lost the owner twice.
- The owner's original aim for the app is a lab course: they learn best by building. Treat hands-on work as central, not optional.
- All implementation was frozen until this map was done. Paused work is recorded in `docs/handoffs/2026-11-16-paused-work.md`.
- Before proposing anything based on LearnHarness or another outside source, read the relevant files in full and cite them (`AGENTS.md`, `docs/learnharness-notes.md`). Say which claims are unchecked.
- Changes to the teaching method follow the copy rule in `docs/spec.md` §2. Deviations are recorded in §11 and `docs/decisions.md`.
- Do not read `private study notes`.
- Read first: `docs/spec.md`, `docs/teaching-methodology.md`, `docs/course-map-plan.md` (earlier draft, unapproved), `.scratch/reports/curriculum-builder-flow.html` (the end-to-end picture drawn before the tickets were worked; untracked, and out of date where a ticket decided otherwise).
- Skills for every session: `grilling` and `domain-modeling`. For the screen ticket: `prototype`, and `docs/macos-design-guidance.md`.

**How this map is kept.** The repo has no issue tracker, so the map and tickets are markdown files here. A ticket is a file in `tickets/`. Its front matter holds the label, `status` (open or closed), `assignee` (the claim) and `blocked-by`. A ticket's answer is added to its file under `## Resolution` when it closes. Research findings go in `research/` and are linked from the ticket. There is no git remote. Paths under `.scratch/` in these files point at untracked working files that may no longer exist.

## Decisions so far

<!-- one line per closed ticket -->

- [How LearnHarness lets a lesson read earlier sessions](tickets/01-how-learnharness-lets-a-lesson-read-earlier-sessions.md): its tutor sees only session titles and the names of points taught there. Nothing about answers or assessments. Reading what the learner did is new work here, not a copy.
- [What the app already saves about a finished lesson](tickets/02-what-the-app-already-saves-about-a-finished-lesson.md): everything is in one transcript file per lesson; nothing reads another lesson for the tutor today; there is no "completed" flag; answer keys sit in the transcript and must be filtered out. Only two real records remain, and neither reached teaching.
- [How existing curricula are structured](tickets/03-how-existing-curricula-are-structured.md): every source has named units and nearly all state an order. Almost none says what a unit builds on, few state outcomes per unit, and none gives a usable target level. Most units in books and course sites are bigger than one lesson.
- [How much source material the builder can read](tickets/04-how-much-source-material-the-builder-can-read.md): one run sees about 150,000 tokens whatever the model. A roadmap folder just fits; a book or large site needs a staged read. Rough cost $0.05 to $10 per source, by arithmetic.
- [How other tutoring tools turn source material into a course](tickets/05-how-other-tutoring-tools-turn-source-material-into-a-course.md): they save an ordered tree of units, each with a one-sentence objective and a link to its source, and write the lesson itself later. Unit sizes are judgement calls everywhere. Two tools suggest an order and let the learner jump; the evidence makes that defensible, not proven.
- [What a course and a lesson contain](tickets/06-what-a-course-and-a-lesson-contain.md): a course has parts and a part has lessons. A lesson holds a goal, its outcomes, exact references to its material, hints about what it builds on, and optionally a lab description. Anything not from the source is marked as the builder's own. The course lists what it left out. (The recommended path was later changed to breadth first by milestone.)
- [Where a course's target level comes from](tickets/17-where-a-course-s-target-level-comes-from.md): the learner names the level and the builder researches what it means from legitimate, referenced material. The learner approves that description before any lessons are built. Every course has milestones, each lesson is marked with one and gets a line saying what good looks like, and the recommended path goes milestone by milestone. The builder's own judgement enters only where the learner accepts it for a named gap.
- [How a source curriculum is cut into lessons](tickets/07-how-a-source-curriculum-is-cut-into-lessons.md): a lesson is a few outcomes that belong together, cut by what it teaches and split by depth. One source is the backbone. The builder reads everything in scope, one agent per chapter, with a joining pass and a second model checking each lesson. Scope, backbone and found material are approved at the stop before lessons are built.
- [Which model builds a course and where the build runs](tickets/10-which-model-builds-a-course-and-where-the-build-runs.md): three model settings (planning, chapters, checker). The build holds the app, reads one chapter at a time, and is saved after each chapter, so it can pause, stop and resume. A failed chapter stops the build. A lesson that fails the check twice stays in, marked. The learner sees a cost estimate at the stop and the actual cost afterwards.
- [What a lesson is given when it starts from a course](tickets/11-what-a-lesson-is-given-when-it-starts-from-a-course.md): a lesson starts with one click. The tutor measures exactly the lesson's outcomes and is handed its material, so it does not search. It may read further when the material runs out, and that is shown. The app keeps one archive of every source, and builds and lessons read only from it.
- [What a lesson reads from your past](tickets/12-what-a-lesson-reads-from-your-past.md): the tutor is handed a digest of the lessons this one builds on and can open anything else the learner has done. It sees results first and answers behind them. The past only sets where questions begin. A lesson that builds on others opens by saying what it took from the past and asking a recall question or two.
- [What a lesson reports back to the course](tickets/13-what-a-lesson-reports-back-to-the-course.md): each outcome gets a score from the learner's graded answers, using DeepTutor's formula and pass mark, and needs one correct answer in the learner's own words. A lesson is done when every outcome is shown, and a milestone is reached when every lesson in it is done. Later recall answers feed the same scores, so results can go backwards. A lesson can be claimed as known or taken again.
- [Where a course is saved](tickets/14-where-a-course-is-saved.md): learning data lives in `~/.learningharness`: one archive, a folder per course holding its build, results and lesson attempts, and lessons outside any course. Settings and sign-in details stay in the app's private folder. A course can be reset or deleted as a whole; single attempts cannot be deleted.
- [How you supply a source curriculum](tickets/08-how-you-supply-a-source-curriculum.md): a course is started from its own New Course form, with a goal box and one list of folders, files and links. A link means that page plus the pages its contents list links to, approved at the stop before they are fetched. Sources are copied into the archive on Build and need no entry on the Allowed folders list. The builder asks nothing else before it starts.
- [How the app finds and proposes source curricula](tickets/09-how-the-app-finds-and-proposes-source-curricula.md): with no sources given, the app searches, opens each candidate's contents list and one unit, and proposes a ranked list with a recommended backbone and reasons the learner can check. Sources it cannot read are listed separately. When nothing suitable is found it shows what it searched and offers the last-resort path: its own outline, approved at the stop, with referenced material found topic by topic.
- [When the builder proposes hands-on work](tickets/18-when-the-builder-proposes-hands-on-work.md): a lesson gets a lab description wherever the builder can name something to build and something to measure that shows its outcomes, and a lesson without one says why. A lab can continue an earlier lesson's lab. Lab descriptions come only from the course's sources or, marked, from the builder. A lesson is done without its lab; the course shows whether the hands-on work was done.
- [What the course screen and course review look like](tickets/15-what-the-course-screen-and-course-review-look-like.md): courses get their own section at the top of the sidebar, and a course is one page in the main column. The page leads with the next recommended lesson, then lists every lesson by milestone in path order, with its part as a label. A built course is not a draft: it opens with a build report, and changes are asked for only at the stop. A clickable mock of all seven screens is in `prototype/course-screens.html`.
- [How the build is split into slices](tickets/16-how-the-build-is-split-into-slices.md): seven slices. The first builds a course from a command and writes it as a page to read, for the owner's senior system design goal from the roadmap folder. It passes if the owner would take at least eight of ten sampled lessons as written. The owner's lesson review comes next, then: take a lesson, results, the past, building inside the app, links, proposed sources. The paused path fix is merged first. The steps for building slice 1 are in [Slice 1 build plan](slice-1-build-plan.md).

## Not yet specified

- **Looking after the archive.** Seeing what is in it, removing things, and disk space. Decide after slice 6.
- **How a course meets practice sessions and the Review inbox.** Lessons now open with recall questions of their own, so decide what the Review inbox is still for. Decide before slice 4.
- **A glossary file.** Whether the words above go into a tracked `GLOSSARY.md`.
- **What counts as hands-on work being done.** Left to the owner's lesson review.

("The first real trial" was listed here. It is now the checks on each slice.)

## Out of scope

- How a single lesson runs inside (finding where the learner is, the plan, teaching). The owner plans a separate review.
- How a lab runs inside a lesson: who writes what, where the code lives, what the tutor may do. It belongs to the same review. The app can run only a narrow slice of a lab today, so a course may list lab descriptions before the app runs them well.
- Making questions get harder after a correct answer. Paused; see the handoff.
- Amending a course after it is built: adding, removing or reordering lessons, or rebuilding when a source changes. The owner wants this later. For now a built course is static.
- Designing path 3 in full.
- Video courses and platforms behind a login.
- Tailoring the course to the learner at build time; scheduling lessons over time. (A score per outcome was out of scope when the map was drawn. The owner brought it in on 17 November 2026.)
