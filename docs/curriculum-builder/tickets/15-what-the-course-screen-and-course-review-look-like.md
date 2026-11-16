---
id: "15"
title: "What the course screen and course review look like"
label: wayfinder:prototype
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 17 November 2026)
map: ../map.md
blocked-by: ["06", "13"]
---

# What the course screen and course review look like

## Question

What does the learner see when reviewing a draft course and when working through a saved one? Make a rough, clickable or static mock of both and settle the layout, how the recommended path and what each lesson builds on are shown, and how the learner asks for changes.

## Blocked by

- [What a course and a lesson contain](06-what-a-course-and-a-lesson-contain.md)
- [What a lesson reports back to the course](13-what-a-lesson-reports-back-to-the-course.md)

## Carried in from other decisions

- From [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md): the course screen shows lessons under their parts, each lesson's milestone, and where each milestone is reached. The recommended path runs breadth first by milestone, not down the list. There is also a screen for the stop before lessons are built, where the learner approves the level description. Anything that is the builder's own is marked, and each lesson's line links to the sentence it applies.
- From [How a source curriculum is cut into lessons](07-how-a-source-curriculum-is-cut-into-lessons.md): the stop before lessons are built also shows the proposed backbone source, which parts of each source fit the goal, and what the builder found for topics the source names but says nothing about. The finished course lists what was left out and why, lessons the builder moved out of the source's order, and gaps found after the stop.
- From [Which model builds a course and where the build runs](10-which-model-builds-a-course-and-where-the-build-runs.md): the stop is a review screen listing each proposal, with approve or a typed correction per item, shown again after the builder revises. It also shows a cost estimate. While a build runs the app is busy, so there is a build-in-progress screen: the stage, the chapter being read, a way to stop, and, when a chapter fails, the choices try again, skip, or end. The finished course marks lessons that failed the check, with the reason, and chapters that were not built. It shows what the build actually cost.
- From [What a lesson is given when it starts from a course](11-what-a-lesson-is-given-when-it-starts-from-a-course.md): starting a lesson is one click from the course screen. When the tutor reads outside the lesson's material, the lesson shows that. The learner may want a way to see what is in the archive; not yet decided.
- From [What a lesson reads from your past](12-what-a-lesson-reads-from-your-past.md): a lesson that builds on others opens by saying what the tutor took from the learner's past and whether a foundation is missing or weak, with the choice to do that lesson first. The course screen can show the same thing before the lesson is started.
- From [What a lesson reports back to the course](13-what-a-lesson-reports-back-to-the-course.md): a lesson shows one of: not started, in progress, finished with gaps, done, needs review, claimed. Each outcome shows its score against the pass mark and the answers behind it. A milestone shows counts on the way ("22 of 30 done, 4 with gaps, 2 claimed") and is marked reached only when every outcome in it is shown. Results can go backwards after a wrong recall answer, so the screen must make a lesson that needs review easy to find. The learner can mark a lesson as already known and can take a lesson again.
- From [Where a course is saved](14-where-a-course-is-saved.md): the learner can reset a course (every attempt, result, score and claim is deleted for good, after a confirmation) and delete a course (its sources stay in the archive). A single lesson attempt inside a course cannot be deleted. Lessons outside any course still exist and need a place in the sidebar beside courses.
- From [How you supply a source curriculum](08-how-you-supply-a-source-curriculum.md): New Course is its own command beside New Learning. Its form has a goal box and one list of sources: folders, files and links, added by button or by dragging in, or picked from the archive. The stop before lessons are built must show, for each link, the list of pages to be fetched, and let the learner remove pages.
- From [How the app finds and proposes source curricula](09-how-the-app-finds-and-proposes-source-curricula.md): a build started with no sources pauses at a proposals screen before the stop. It shows a recommended backbone and the other candidates in order, each with title, author or publisher, link, kind of source, contents list, the level it states for itself, size, who recommends it, and the reasons for its place. Sources the app cannot read are listed separately with an invitation to add the PDF. The learner ticks any number and can add their own. When nothing suitable is found, the screen shows what was searched and offers: add a source, change the goal, or let the builder draft its own outline.
- From [When the builder proposes hands-on work](18-when-the-builder-proposes-hands-on-work.md): the word is "lab description", not "sketch". A lesson with one shows: what the learner builds, what they measure or observe, which outcomes it shows, where it comes from (a source, or the builder's own), and which lab it continues. A lesson without one shows the reason. The course shows beside each lesson whether its hands-on work was done; that does not affect whether the lesson is done.

## Resolution

Closed 17 November 2026, decided with the owner in two rounds: three questions asked in text, then three asked against a clickable mock.

The mock is [prototype/course-screens.html](../prototype/course-screens.html). It is one throwaway file, opened in a browser. It walks through seven screens: the New Course form, the proposed sources, the stop, the build in progress, the course page, one lesson's details, and reset and delete. The course page was drawn three ways. The example course is "Senior system design interviews": 74 lessons in 12 parts, with the milestones Junior, Mid-level and Senior. Every course, source, number and reference in it is made up.

### The owner's answers

1. **Where a course lives in the window.** The sidebar gets a Courses section at the top, with one row per course. Choosing a row shows the course page in the main column. Lessons are opened from the course page and are not sidebar rows. Lessons outside any course stay in the sidebar's date list.
2. **What the course page leads with.** The next recommended lesson, with one button to start it. The whole course follows below.
3. **What happens when a build finishes.** There is no approval step and no draft. The course opens with a build report at the top: lessons that failed the check, what was left out, and what the build cost. The learner asks for changes only at the stop, before lessons are built, by typing a correction beside a proposal. A learner who dislikes the built course deletes it and builds again.
4. **How the course page lists its lessons.** By milestone. Each milestone is a heading with its counts and the sentence from the level description that says what it means. Its lessons follow in the order of the recommended path, each with its number, title, part, lab mark and state. The owner chose this over a list by part and over a grid of parts against milestones.
5. **Five smaller choices the coordinator made in the mock. The owner was asked about each and kept all five:**
   - **The lesson offered at the top** is the one the learner is part-way through. If there is none, it is the next lesson not yet started on the recommended path.
   - **Lessons that need review or finished with gaps** are listed directly under it.
   - **The build report** can be dismissed. Its contents stay reachable from the course's "…" menu.
   - **A lesson's details** are a full page in the main column with a button back to the course. They are not a panel or a pop-up.
   - **Reset and Delete** are in the course's "…" menu, each behind a confirmation that says what is deleted.

### What the course page looks like

```
┌ Sidebar ──────────────┬ Main column ─────────────────────────────────────────────┐
│ COURSES               │ Senior system design interviews                          │
│ ▸ Senior system       │ Your goal: "Pass senior system design interviews"        │
│   design interviews   │ [ Built today from 3 sources for $7.40. 2 lessons failed │
│   Mid-level · 8 of 30 │   the check. 8 topics and 3 parts were left out.     x ] │
│ TODAY                 │                                                          │
│   Why does my query…  │ Isolation levels in practice                 [Carry On]  │
│ PREVIOUS 7 DAYS       │ You are part-way through · Databases · Mid-level         │
│   How TLS session…    │                                                          │
│                       │ 2 lessons need another look                              │
│                       │  ◐ 1.3  When a popular entry expires   Finished with gaps│
│                       │  ↻ 11.1 Availability as a number       Needs review      │
│                       │                                                          │
│                       │ Junior   18 of 20 done · 1 claimed · 1 needs review      │
│                       │ Explains what each common building block is for…         │
│                       │  ✓ 1.1  What a cache is for        Caching       Done    │
│                       │  ✓ 1.2  Reading through a cache    Caching       Done    │
│                       │  ✓ 2.1  Tables, keys and indexes   Databases     Done    │
│                       │  …                                                       │
│                       │ Mid-level   8 of 30 done · 1 with gaps · 1 in progress   │
│                       │  …                                                       │
└───────────────────────┴──────────────────────────────────────────────────────────┘
```

### What follows from these answers

- **A part is a label on each lesson, not a heading.** An earlier note carried into this ticket said the course screen shows lessons under their parts. The owner's choice of the by-milestone list replaces that. Lessons of one part are spread across the milestones, and there is no view that gathers a part in one place. The lesson number (1.3) still says which part a lesson belongs to and where it sits in it.
- **The question asked about "reviewing a draft course".** There is no draft. The review happens at the stop, on the plan, before any lesson is built.
- **The other two layouts are rejected**, not kept as alternative views. They remain in the mock file only as a record.

### Shown in the mock without objection

The owner was asked whether anything was wrong or missing on the other screens and answered "I don't think so". That is not a line-by-line approval. These screens carry decisions from earlier tickets, and the mock is one way of laying them out:

- **The New Course form:** a goal box, one list of sources (folder, file, link), buttons to add each kind or pick from the archive, and Build.
- **The proposed sources:** each candidate with a tick box, what it says its level is, its size, who recommends it, and why it is ranked where it is. The recommended backbone is marked. Sources the app cannot read are listed separately with "Add the PDF…". A closed line opens to show what was searched, kept and dropped.
- **The stop:** one page listing seven proposals, each with Approve and a box for a typed correction. They are: the level description and milestones, the backbone, what is in and left out, topics the backbone names but says nothing about, the web pages to fetch (each removable), how far the material reaches, and cost and time. Build Lessons is disabled until every proposal is approved.
- **The build in progress:** the stages in order, the chapters with the current one marked, money and time spent so far against the estimate, and Stop the Build. When a chapter fails: the reason, and Try Again, Skip This Chapter, End the Build.
- **A lesson's details:** the goal; each outcome with its state, its score against the pass mark, and the answers behind it; what good looks like at the lesson's milestone, linked to the sentence it applies; the lab description or the reason there is none; what the lesson builds on; exact references to its material; past attempts. The buttons are Start (or Carry On, or Take Again) and Mark as Already Known. A lesson that failed the check shows the reason at the top.
- **State marks:** each of the six lesson states has its own mark and its own words. "Needs review" is the only one in bold.
- **"Builder's own"** is written in italics beside anything that did not come from a source.

### Not drawn, so not settled

Each of these was decided in an earlier ticket but has no picture yet. Whoever builds the screen designs it then, following `DESIGN.md` and `docs/macos-design-guidance.md`.

- The proposals screen when nothing suitable is found.
- The stop shown again after the builder revises a proposal.
- Coming back to a build that was stopped or interrupted.
- How the course page shows chapters that were not built, lessons moved out of the source's order, and gaps found after the stop. The mock's build report names only failed lessons and what was left out.
- What the toolbar and sidebar show while a lesson from a course is running.
- A window narrower than the one the mock was checked at.

### What the mock does not prove

- **It is a web page.** It shows layout and wording, not Mac controls, focus, menus or window behaviour. Nothing in it is to be ported; the app's screens are built natively.
- **It has 74 lessons.** A real course may have 150 to 250. The by-milestone list was not looked at that long.
- **Every lesson page shows the same cache example** whichever lesson is opened.
- **It was checked only by screenshots** at one window size (1296 points wide), in light and dark. Whether the owner opened every screen and state is not known.
- **It draws a few bordered boxes** (the build report, the failure notice) that `DESIGN.md` does not list among its approved exceptions. `DESIGN.md` wins.
- **The design tool treated the project as a website.** It does not recognise macOS. `docs/macos-design-guidance.md` expects that, and the Mac guidance was followed instead.
