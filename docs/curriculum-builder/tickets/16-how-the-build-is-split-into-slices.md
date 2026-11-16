---
id: "16"
title: "How the build is split into slices"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 17 November 2026)
map: ../map.md
blocked-by: ["06", "07", "08", "09", "10", "11", "12", "13", "14", "15", "17", "18"]
---

# How the build is split into slices

## Question

In what order is the curriculum builder built, and what does each slice prove on a real goal? Settle the slices, what the first one must show the learner, and the checks that say the design worked.

## Blocked by

- [What a course and a lesson contain](06-what-a-course-and-a-lesson-contain.md)
- [How a source curriculum is cut into lessons](07-how-a-source-curriculum-is-cut-into-lessons.md)
- [How you supply a source curriculum](08-how-you-supply-a-source-curriculum.md)
- [How the app finds and proposes source curricula](09-how-the-app-finds-and-proposes-source-curricula.md)
- [Which model builds a course and where the build runs](10-which-model-builds-a-course-and-where-the-build-runs.md)
- [What a lesson is given when it starts from a course](11-what-a-lesson-is-given-when-it-starts-from-a-course.md)
- [What a lesson reads from your past](12-what-a-lesson-reads-from-your-past.md)
- [What a lesson reports back to the course](13-what-a-lesson-reports-back-to-the-course.md)
- [Where a course is saved](14-where-a-course-is-saved.md)
- [What the course screen and course review look like](15-what-the-course-screen-and-course-review-look-like.md)
- [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md)
- [When the builder proposes hands-on work](18-when-the-builder-proposes-hands-on-work.md)

## Carried in from other decisions

- From [What a lesson reports back to the course](13-what-a-lesson-reports-back-to-the-course.md): the first real trial must check whether DeepTutor's numbers (three right in a row, five after a miss) make lessons too long, together with how many outcomes a lesson has.
- From [Where a course is saved](14-where-a-course-is-saved.md): learning data moves to `~/.learningharness` (archive, courses, lessons). That includes moving the stored PDF text out of the app's private folder, saving lessons there instead of inside a labs folder, and making the tutor's file tools refuse that folder. Verify first that the app is not sandboxed. Old lessons are not carried forward. The spec's "course repo" wording needs renaming.
- From [How you supply a source curriculum](08-how-you-supply-a-source-curriculum.md): new work: the New Course command and form; copying folders and files into the archive on Build, skipping credentials, `.env` files and hidden folders, and reusing files already there; reading a linked page's contents list and fetching the approved pages into the archive. Folders added this way do not touch the Allowed folders list. The first real trial should include a web source, to test whether a contents list can be found.
- From [How the app finds and proposes source curricula](09-how-the-app-finds-and-proposes-source-curricula.md): new work: a search step run by the planning model that opens each candidate's contents list and one unit, a proposals screen, and the last-resort path (the builder's own outline, then material found topic by topic). The first real trial should include one build started with no sources.
- From [When the builder proposes hands-on work](18-when-the-builder-proposes-hands-on-work.md): new work: the chapter agents write a lab description where something can be built and measured, the joining pass links labs that continue one another, and the checker confirms each lab would show the outcomes it names. A lesson is done without its lab, so the course does not wait for the app to run labs well. What counts as hands-on work being done is undecided and belongs to the owner's lesson review.
- From [What the course screen and course review look like](15-what-the-course-screen-and-course-review-look-like.md): new screens: a Courses section in the sidebar, the New Course form, the proposed sources, the stop, the build in progress, the course page (lessons by milestone), a lesson's details page, and reset and delete. The mock in `prototype/course-screens.html` is a browser page and is not ported; each screen is built natively. Six things were decided earlier but never drawn, and each needs a slice to own it: the nothing-found proposals screen, the stop after a revision, coming back to an interrupted build, how the course page shows unbuilt chapters and moved lessons, what the window shows while a course lesson runs, and narrow windows.

## Resolution

Closed 17 November 2026, decided with the owner in seven questions over two rounds. The owner was shown the whole proposed order as a table before the first question.

A slice is one piece that works end to end and that the owner can try.

### The owner's answers

1. **The first slice is a course you can read.** One command builds a course and writes it as a readable page. There are no app screens in it. The owner chose this over the thinnest version of everything inside the app, and over building the lesson side first from a hand-written course.
2. **The first build uses the owner's real goal and source:** "Pass senior system design interviews", from the folder `~/workspace/SDE-Interview-and-Prep-Roadmap`, including its two books.
3. **The owner's review of how a lesson runs comes straight after slice 1,** before any slice that changes how a lesson starts or ends.
4. **The order after slice 1** is: take a lesson from the course, results come back, lessons use your past, build inside the app, links as sources, the app proposes sources.
5. **How the built course is judged in slice 1.** (Changed by decision §70: the evaluator of the builder answers the ten, not the owner.) The command picks ten lessons at random, at least three from each milestone, and shows each beside its source text. The owner also sees every lesson that failed the check. For each of the ten the owner answers four things: do the outcomes belong together, does the material teach them, is the milestone right, would the lab show the outcomes. The slice passes if the owner would take at least eight of the ten as written. Each "no" records which of the four failed.
6. **Whether lessons are too long** is not given a limit now. In slice 3 the app records minutes and question counts for the owner's first five lessons, and the owner says whether they were too long. If they were, the first fix is fewer outcomes per lesson and the second is the copied score numbers.
7. **The paused fix for relative file paths is finished and merged before slice 1.** It owes two tests. The steps are in `docs/handoffs/2026-11-16-paused-work.md` §3.

### The order

| # | Slice | What the owner can do at the end | What it proves |
|---|---|---|---|
| 0 | The paused path fix | Nothing new; a branch is merged | Nothing about this design |
| 1 | A course you can read | Run one command with a goal and a folder, approve or correct the plan, and read the built course as one page | Whether the cut gives a course worth taking; whether a level description can be found in legitimate material; real cost and time |
| | *The owner's lesson review* | *Not a slice and not in this map* | |
| 2 | Take a lesson from the course | See the course in the sidebar, open its page, read a lesson's details, press Start | Whether fixed outcomes and handed-over material make the tutor's questions reach the level |
| 3 | Results come back | See scores, the six lesson states and milestone counts; mark a lesson as known; take one again; reset or delete the course | Whether the scoring rule makes lessons too long |
| 4 | Lessons use your past | A lesson opens by saying what it took from earlier ones and asks recall questions | Whether the digest and recall work on real records |
| 5 | Build inside the app | The New Course form, the stop screen, the progress screen, the build report | That a course can be built without the command |
| 6 | Links as sources | Add a link and approve its page list at the stop | Whether a contents list can be found on real sites |
| 7 | The app proposes sources | Start with no sources and pick from proposals | Whether search finds legitimate candidates |

### What is in each slice

The owner chose the order and the first slice. The division of work below is the coordinator's, read out of the earlier tickets. The owner saw only the table and the assumptions listed further down.

**Slice 1: a course you can read.**
- **Started by** one command, given a goal and one or more folders or files. No links and no build without sources yet.
- **Where it saves.** It creates `~/.learningharness` with `archive/` and `courses/<course>/`. Sources are copied into the archive when the build starts, skipping credentials, `.env` files and hidden folders, and reusing files already there. Builds read only the archive.
- **Reading books.** A PDF's stored page text is handed to the builder page by page. The tutor's PDF tool returns a brief and cannot be used for this.
- **Three model settings:** Course planning, Course chapters, Course checker.
- **The stages,** as decided in [How a source curriculum is cut into lessons](07-how-a-source-curriculum-is-cut-into-lessons.md): the outline pass; the stop; one chapter agent at a time; the joining pass; one check per lesson, with two tries to fix a rejected lesson before it is kept and marked.
- **The stop is a text file** holding the seven proposals from the mock's stop screen: the level description and milestones with their references, the backbone, what is in and left out, topics the backbone names but says nothing about and what was found for them, pages to fetch, how far the material reaches, and the cost estimate. The owner approves each or types a correction beside it. The builder revises and writes the file again.
- **The level description** is researched by the planning model from legitimate material, under the rules in [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md).
- **Lab descriptions** are written by the chapter agents, linked by the joining pass and checked by the checker.
- **Saved after every chapter.** Running the command again resumes from the last finished chapter. A chapter that fails stops the build with three choices: try again, skip, end.
- **What the owner reads at the end:** one page listing lessons by milestone in the order of the recommended path. Each lesson shows its outcomes, its references, the line on what good looks like with the sentence it applies, what it builds on, and its lab description or the reason there is none. Anything that is the builder's own is marked. The page also lists what was left out and why, lessons moved out of the source's order, gaps found after the stop, lessons that failed the check with the reason, chapters not built, which model built each chapter, and the actual cost and time beside the estimate.
- **Checks the command runs itself:** every reference points at real text; every unit of the source in scope is in a lesson or on the left-out list; every sentence of the level description has a reference to a page that was opened.
- **The owner's check:** answer 5.
- **Also recorded,** for later slices: how many lessons, and how many outcomes each has.

**Slice 2: take a lesson from the course.**
- **Lessons move** to `~/.learningharness`: inside the course's folder for course lessons, and `lessons/` for the rest. Old lessons are not carried forward. The stored PDF text the tutor uses moves into the archive. The tutor's file tools refuse the whole folder. The spec's "course repo" wording is renamed.
- **Screens:** the Courses section in the sidebar; the course page with the next lesson at the top, the build report, and every lesson by milestone; a lesson's details page; Start.
- **What the tutor is given:** the list in [What a lesson is given when it starts from a course](11-what-a-lesson-is-given-when-it-starts-from-a-course.md). It measures exactly the lesson's outcomes. Reading outside the lesson's material is shown, archived and labelled.
- **Lesson states in this slice:** not started and in progress. The rest arrive with slice 3.
- **Undrawn screens it owns:** how the course page shows chapters that were not built and lessons that were moved; what the window shows while a course lesson runs; narrow windows.
- **Check:** the owner takes one lesson at each milestone. The saved record must show that the tutor measured exactly the lesson's outcomes and did not search before its first question. The owner judges whether the questions were at the level.
- **Needs** one `just live-drive` run, because the tutor's instructions change.

**Slice 3: results come back.**
- **The score** per outcome, the own-words rule and which answers count, as in [What a lesson reports back to the course](13-what-a-lesson-reports-back-to-the-course.md).
- **A saved result** per attempt: scores, any misunderstanding found, what was taught, the date, and the tutor's summary.
- **Screens:** the six states; counts and "reached" on each milestone; the list of lessons that need another look; score, pass mark and the answers behind each outcome; Mark as Already Known; Take Again; Reset Course and Delete Course.
- **Check:** answer 6.

**Slice 4: lessons use your past.**
- **Before it starts,** decide what the Review inbox is still for.
- **The digest** of the lessons this one builds on, and the list of everything else, opened result first with the answer keys filtered out.
- **The opening:** what the tutor took from the past, the choice when a foundation is missing or weak, then one or two recall questions. Recall answers feed the earlier lesson's scores.
- **Check:** a wrong recall answer moves the earlier lesson to "needs review". The owner judges whether the opening statement matches what they did.

**Slice 5: build inside the app.**
- **Screens:** the New Course command and form; the stop; the build in progress, with Stop and the three choices on a failed chapter. The app is busy while a build runs. Quitting pauses the build and reopening resumes it.
- **Undrawn screens it owns:** the stop shown again after a revision; coming back to an interrupted build.
- **Check:** the owner builds a course start to finish without the command, including one stop and resume.

**Slice 6: links as sources.**
- **A link** means that page plus the pages its contents list links to. The list is shown at the stop, pages can be removed, and approved pages are fetched into the archive.
- **Check:** the page list for the owner's Hello Interview link matches the site's own contents.
- **After it,** decide how the archive is looked after.

**Slice 7: the app proposes sources.**
- **The search step,** the proposals screen, the list of sources the app cannot read, and the last-resort path.
- **Undrawn screen it owns:** the proposals screen when nothing suitable is found.
- **Check:** a build started with no sources proposes at least one source the owner would accept.

### Stated to the owner without objection

The second round opened with these, headed "What I'm assuming unless you object". The owner answered the four questions and did not mention them.

- What slice 1 shows the owner: the stop file, the course page and the build's own notes.
- The three checks the command runs itself.
- Which slice owns each of the six undrawn screens.
- Three open items are decided when a slice reaches them: the Review inbox before slice 4, looking after the archive after slice 6, and a glossary file at any time.
- The checks for slices 2, 4, 6 and 7.

### Not put to the owner

- **What happens when slice 1 fails.** The coordinator's view: each "no" names what failed, the builder is fixed, and the course is built again. If the failure is one an earlier ticket decided, such as cutting chapter by chapter, that ticket is reopened with the evidence.
- **The check for slice 5.**
- **When the stored PDF text and old lessons move.** Slice 1 only adds to `~/.learningharness`. Slice 2 moves what exists.
- **When "hands-on work done" appears.** A lesson shows that it has a lab from slice 2. Showing the lab as done waits for the owner's lesson review, which decides what counts.
- **A developer debugs on one chapter before a full build.** Mentioned to the owner inside a recommendation.
- **Each slice records its changes to the copied method** in `docs/spec.md` §11 and `docs/decisions.md` when it is built.

### What this ticket took over from the map

The map listed "the first real trial" as not yet specified. It is now spread across the slices:
- **The goal and the source:** answer 2.
- **What counts as success:** the check on each slice.
- **How many outcomes make a lesson:** slice 1 records the numbers and slice 3 says whether lessons are too long.
- **Whether the line on each lesson makes questions reach the level:** slice 2.
- **Whether the copied score makes lessons too long:** slice 3.
- **A web source:** slice 6. **A build with no sources:** slice 7.

### Evidence and its limits

- **Nothing in this design has been run.** The order puts the largest untested claim first for that reason.
- **Checked by the coordinator:** the project has no `.entitlements` file and `app/project.yml` does not mention a sandbox, so nothing in the project stops the app writing to `~/.learningharness`. That was a search, not a test.
- **Checked:** the roadmap folder exists. `docs/spec.md` §3 says web search and page fetching are built and that there are no background jobs.
- **Not checked:** how long a full build takes, what it costs, or whether the planning model can find and open an employer's published ladder.
- **Eight of ten** is the coordinator's number. No study or earlier run stands behind it.
