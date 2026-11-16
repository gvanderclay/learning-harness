---
id: "07"
title: "How a source curriculum is cut into lessons"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 16 November 2026)
map: ../map.md
blocked-by: ["03", "04", "06"]
---

# How a source curriculum is cut into lessons

## Question

What rule does the builder follow to turn a source curriculum into lessons? Settle how big one lesson is, when the source's own units are kept and when they are split or merged, how the recommended path is set when the source gives no order, and what the builder does with a source too large to read in one pass.

## Blocked by

- [How existing curricula are structured](03-how-existing-curricula-are-structured.md)
- [How much source material the builder can read](04-how-much-source-material-the-builder-can-read.md)
- [What a course and a lesson contain](06-what-a-course-and-a-lesson-contain.md)

## Carried in from other decisions

- From [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md): the builder marks each lesson with the lowest milestone that needs it, and writes one line per lesson saying what good performance looks like, naming the sentence of the level description it applies. The recommended path is breadth first by milestone, so how a source is cut decides how evenly each part is spread across milestones.

## Resolution

Closed 16 November 2026, decided with the owner in nine questions. The questions were asked against one real source, the folder `SDE-Interview-and-Prep-Roadmap`: a README listing 15 domains and 699 topics, 46 topic files of 242 to 7,349 words, and two whole books as PDFs.

### The owner's answers

1. **What makes one lesson.** What it teaches, not length and not the source's units. A lesson is a few outcomes that belong together and can be taught and checked in one sitting. Small units are merged. Large units are split along the source's own headings.
2. **A topic the source names but says nothing about.** The builder looks for material: first in the learner's other sources, then in legitimate outside material. It shows what it found at the stop before lessons are built. A lesson is created only where material was found. Otherwise the topic is listed as left out.
3. **A source that covers more than the goal.** The builder proposes which top-level parts fit the goal. The learner approves at the stop. The rest is listed as left out.
4. **Several sources on one topic.** One source is the backbone and gives the course its parts and order. Matching material from the others is attached to the same lessons. Material in the others that matches nothing becomes extra lessons. The learner confirms the backbone at the stop.
5. **How much the builder reads.** Everything in scope, before it writes any lesson.
6. **A unit that mixes easy and hard material.** It is split by depth so each lesson sits at one milestone. The owner: several lessons on one topic at different levels is fine, like 100-level and 200-level classes.
7. **Order when the source states none.** The order the source lists things in. The builder moves a lesson only when it builds on one listed later, and marks the move as its own.
8. **How the cut is checked.** The app checks that every reference points at real text and that every unit of the source is in a lesson or on the left-out list. A second model then confirms that each lesson's material teaches the outcomes listed.
9. **The stages of a build.** (1) An outline pass: one agent reads the contents and headings of every source and proposes the backbone, the scope and the level description. (2) The stop, where the learner corrects or approves. (3) One agent per chapter reads its chapter in full and cuts it into lessons. (4) A joining pass across every lesson's title and outcomes removes repeats, attaches matching material from other sources, and sets what builds on what and the order. (5) One checker per lesson.

### What the owner did not confirm

Two things were stated to the owner as assumptions and drew no reply:
- **No size numbers yet.** How many outcomes make "a few" is decided after real lessons have run.
- **One stop only.** A gap found after the learner approved the plan does not stop the build again. The finished course lists it.

### Raised by the owner, not decided here

The owner asked whether different steps should use models of different strength. Probably yes. It belongs to [Which model builds a course and where the build runs](10-which-model-builds-a-course-and-where-the-build-runs.md).

### Evidence and its limits

- Sizes: `docs/course-map-plan.md` §1 records one narrow session that worked (an 11-question assessment, a 9-step plan, about 20 teaching cards) and sessions with 24 to 55 plan steps that taught almost nothing. Those records are no longer on disk. [How other tutoring tools turn source material into a course](05-how-other-tutoring-tools-turn-source-material-into-a-course.md) found no study behind any sizing number.
- Reading: [How much source material the builder can read](04-how-much-source-material-the-builder-can-read.md). One run sees about 150,000 tokens. A book costs roughly one to two hours and $0.40 to $10, by arithmetic only. The PDF tool returns a brief with page numbers, not page text, so reading a book in full needs new work.
- Whether most of the roadmap's 699 topics have nothing written about them was not verified. There are 46 files, and one file may cover several topics.
- Nothing shows the chapter-by-chapter split produces a consistent course. The joining pass and the checker are the safeguards, and both are untested.
