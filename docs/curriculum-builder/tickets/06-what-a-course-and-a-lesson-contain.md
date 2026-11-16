---
id: "06"
title: "What a course and a lesson contain"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 16 November 2026)
map: ../map.md
blocked-by: ["03", "05"]
---

# What a course and a lesson contain

## Question

What exactly does a course hold, and what does each premade lesson hold? Settle the parts (goal, the part of the source curriculum it covers, its place in the recommended path, what it builds on), how a lesson points at its material, how inferred parts are marked, and how one course can draw on several source curricula.

## Blocked by

- [How existing curricula are structured](03-how-existing-curricula-are-structured.md)
- [How other tutoring tools turn source material into a course](05-how-other-tutoring-tools-turn-source-material-into-a-course.md)

## Resolution

Closed 16 November 2026, decided with the owner in nine questions.

### The owner's answers

1. **Grouping.** One level: a course has named parts, and each part has lessons. Parts come from the source's top level. No deeper nesting.
2. **Outcomes.** Every lesson lists what the learner should be able to do afterwards, as many as it needs. Copied from the source where the source states them; otherwise written by the builder and marked as its own.
3. **Material.** Exact references the app checks at build time: file and lines, page range, or web page and heading. A lesson can point at several places, in more than one source curriculum.
4. **Builds on.** A lesson records the earlier lessons it relies on, as hints marked as the builder's own. They are shown to the learner and never lock anything. No reason text is required per link.
5. **Hands-on work.** Outcomes stay abilities, not activities. A lesson can also carry a lab sketch: what the learner would build and what they would measure. It comes from the source's own project or exercise where one exists; otherwise the builder proposes it and marks it as its own. The full lab is written when the lesson starts.
6. **Running labs is not in this map.** The map decides what a course records about hands-on work. How a lab runs inside a lesson belongs to the owner's planned review of how lessons run.
7. **Recommended path.** It is the listed order: parts in order, lessons in order within each part.
8. **Left out.** A course lists the units of each source that are in no lesson, each with a reason.
9. **No time estimate** on a lesson.

### The resulting shape

**Course:** the learner's goal in their words; its source curricula (what each is, where it is, when it was read); how it was built (which path, which model, when); its parts in order; what was left out of each source, with reasons.

**Part:** a name, a one-line description, its lessons in order.

**Lesson:** a title; a one-sentence goal, which the lesson starts from in place of a typed goal; its outcomes; its material references; the lessons it builds on; optionally a lab sketch.

**Across all of it:** anything that did not come from a source curriculum is marked as the builder's own. A lesson holds no teaching and no questions; both are written when the lesson starts.

### What the owner did and did not confirm

The nine answers above are the owner's explicit choices. The owner did not comment on the summary shape. Three things in it were proposed by the coordinator and never put as a question:
- the course-level fields (sources with place and date, how it was built);
- a part having a one-line description;
- a lesson having both a title and a one-sentence goal.

They are small and easy to change. Raise them again if a later decision depends on them.

### Context for later decisions

- The owner's original aim for the app is a lab course, because they learn best by building. Hands-on work is not an extra.
- Fixing a lesson's outcomes at build time changes where the probe's targets come from. Today the tutor works them out fresh in each session, as LearnHarness does. That is a change to the copied method and must be recorded under `docs/spec.md` §2 and §11 when it is built.
- Evidence used: [How existing curricula are structured](03-how-existing-curricula-are-structured.md) (units always, order usually, outcomes rarely, prerequisites never) and [How other tutoring tools turn source material into a course](05-how-other-tutoring-tools-turn-source-material-into-a-course.md) (an ordered tree of units with an objective and a source link; lessons written later).
- Lab facts checked: `docs/teaching-methodology.md` §11 to §13; `docs/spec.md` §3 (one bounded lab milestone is built; scaffolding by the tutor, write and shell tools, and writing new lab specs are all later work). One lab exists: cache-stampede.

### Amended 16 November 2026

Two later answers in [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md) change this ticket:
- **Recommended path (answer 7).** It is no longer the listed order. It goes milestone by milestone: every lesson for the first milestone, then every lesson for the next, in part order within a milestone. Lessons are still displayed under their parts.
- **A lesson also holds** the lowest milestone that needs it and, where that milestone has a description, one line saying what good performance looks like for the lesson's topic. **A course also holds** its level description with references.
