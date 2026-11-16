---
id: "11"
title: "What a lesson is given when it starts from a course"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 16 November 2026)
map: ../map.md
blocked-by: ["06", "17"]
---

# What a lesson is given when it starts from a course

## Question

When a lesson is started from a course, what does it receive and how does that change the lesson's first steps? Settle what replaces the typed goal, whether the tutor is limited to the lesson's material or may read beyond it, and whether the lesson carries the source curriculum's statement of the target level.

## Blocked by

- [What a course and a lesson contain](06-what-a-course-and-a-lesson-contain.md)
- [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md)

## Carried in from other decisions

- From [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md): a course can give a lesson the level description, the lesson's own milestone, and its line about what good performance looks like. A lesson under a milestone with no description has no such line and aims at what its material teaches.

## Resolution

Closed 17 November 2026, decided with the owner in seven questions.

### The owner's answers

1. **What the tutor measures.** Exactly the lesson's outcomes. It measures each one and adds or drops none. It still writes how to test each.
2. **Where the tutor reads.** The lesson's material is handed over at the start, so the tutor does not search for it. When that material cannot support a harder question, the tutor may read further: the course's other sources first, then elsewhere as today. Anything from outside the lesson's material is shown as such.
3. **Starting a lesson.** One click, nothing typed. The lesson's goal takes the place of a typed goal. The learner can still message the tutor once the lesson is running.
4. **How much of the course the tutor sees.** Its own lesson in full, plus the titles and goals of the other lessons, so it knows what belongs elsewhere.
5. **Sources that change after the build.** The owner replaced the question with a larger answer: the app keeps an archive of sources. The owner: for websites it is "crucial so we wouldn't have to keep looking stuff up"; for books it is less important, but they want to put folders and documents inside the app so they are not deleted by accident.
6. **What goes into the archive.** Every source of every course, always. Builds and lessons read only the archive.
7. **One archive for the app.** A source is stored once and several courses can use it.

Also from the owner:
- **A course is static for now.** Amending a built course is wanted later and is not designed here.
- **Extra reading is archived too.** When the tutor reads a page beyond the course's sources during a lesson, that page goes into the archive. The owner asked why it would not.

### What the tutor receives

From this and earlier decisions: the lesson's goal, its outcomes, its milestone, the line on what good performance looks like with the sentence of the level description it applies, its material from the archive, its builds-on hints, its lab sketch, and the titles and goals of the other lessons.

### What the owner did not confirm

- **Extra reading is labelled.** The coordinator's proposal: the archive marks such pages "found during a lesson". They are kept and can be reused, and they do not become course material, because the tutor model picked them and nobody reviewed them. The owner asked for them to be archived and has not seen this labelling.
- **Otherwise an ordinary lesson.** After the start it assesses, plans and teaches as lessons do today. Stated, no objection.
- **Outcomes cannot be changed from inside a lesson.** If the learner asks for something else, the tutor points to the lesson that covers it or suggests a separate session. Stated, no objection.
- **The archive does not follow the original.** If the original is updated, the course keeps its archived copy. Stated, and consistent with "keep it static".

### Left for elsewhere

- What the tutor does with the lab sketch: [When the builder proposes hands-on work](18-when-the-builder-proposes-hands-on-work.md) and the owner's lesson review.
- How the tutor uses the line on what good looks like when it chooses questions: the lesson review.

### Evidence and its limits

- Today's start: `packages/phases/prompts/prober-v2/20-sources-and-brief.md` ("Locating, reading and fact-checking permitted material is your work"; "save one to eight observable, goal-relevant criteria"; "Named material is a starting point, not a limit") and `prober-v2/00-common.md` ("no lab or course material is supplied automatically").
- The paused-work handoff records the tutor falling back to easier questions when its material ran out. That is why reading further stays allowed.
- What the app keeps today comes from [How much source material the builder can read](04-how-much-source-material-the-builder-can-read.md) and was not re-verified: indexed PDFs have per-page text stored; fetched web pages are saved inside the session that fetched them; folders are read in place.
- Fixing the outcomes and handing over the material changes the copied method (the tutor works out both itself today, as LearnHarness does). Record the deviation under `docs/spec.md` §2 and §11 when it is built.
- Nothing here has been run. Whether handing over material and fixed outcomes makes lessons start faster and aim better is for the first real trial.
