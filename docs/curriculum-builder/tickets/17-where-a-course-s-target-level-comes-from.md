---
id: "17"
title: "Where a course's target level comes from"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 16 November 2026)
map: ../map.md
blocked-by: []
---

# Where a course's target level comes from

## Question

Source curricula do not state a usable target level: none attaches a level to a unit, and none uses a word like "senior". When the learner's goal names a level, where does the course get it? Settle whether the learner states it, the builder researches it, or it is left to each lesson; what form it takes (a sentence per course, or a description per lesson of what performance at that level looks like); and how it is marked when it is the builder's own judgement.

Evidence: [How existing curricula are structured](03-how-existing-curricula-are-structured.md).

## Resolution

Closed 16 November 2026, decided with the owner in fourteen questions.

### Words

- **Target level:** how well the learner must be able to perform by the end of the course. It is where they are going, not where they are now.
- **Level description:** what the builder writes down about the level and its milestones, from referenced outside material.
- **Milestone:** a stage on the way through a course. Every course has milestones, whether or not the goal names a target level.

### The owner's answers

1. **Who says what the level means.** The learner names the level in the goal. The builder, using the stronger model, researches what it means and writes the level description.
2. **Goal names no level.** The course has no target level, and each lesson aims at what its source material teaches. Revised by answer 14: such a course still has milestones.
3. **Form.** One level description for the course, plus one line on each lesson saying what good performance looks like for that lesson's topic.
4. **Where the description comes from.** Outside material that describes the level, referenced the same way lesson material is. The owner's words: "strong strong strong bias for legitimate material and strong strong strong bias against its own judgement".
5. **Goal names several levels.** The course aims at the highest. The owner's words: "I want to be able to do some of the course and ace easy interviews, a majority of the course and have the skills for most interviews, and if I do all of the course, I'm a badass." This is the requirement that milestones exist.
6. **When the learner sees the description.** Before any lessons are built. The builder shows it, the learner corrects or approves it, and the build continues.
7. **Milestones are named.** The level description lists the milestones below the target, taken from the same material's own ladder. Each lesson is marked with the lowest milestone that needs it. The mark is the builder's own unless the material states it. The course shows where each milestone is reached.
8. **What counts as legitimate.** First the bodies that set or assess the level (an exam board, a standards body, an employer's published ladder or interview guide). Then established books and courses by named authors. The course shows which kind each reference is. Anonymous posts and forums are never material. The owner added that they may be used as evidence of how well regarded a book, repository or site is.
9. **Nothing legitimate found.** At the stop before lessons are built, the builder shows what it searched and what is missing. The learner chooses: point it at material, accept the builder's own judgement for that gap, or build with no level. The owner's words: "I want to avoid just taking the model's word for it in almost all cases."
10. **The line on each lesson.** The builder writes it, by applying a milestone's sentence to the lesson's topic. Each line shows which sentence of the level description it applies.
11. **The recommended path is breadth first.** Every lesson for the first milestone, then every lesson for the next. Within a milestone, lessons go in part order. Lessons are still displayed under their parts, and the learner can still start any lesson. The owner's picture: intro courses in every subject before the advanced course in any. This replaces answer 7 of [What a course and a lesson contain](06-what-a-course-and-a-lesson-contain.md).
12. **Material stops below the target.** At the stop before lessons are built, the builder says which milestone the material reaches. The learner adds material or goes ahead knowing that.
13. **Published descriptions disagree.** The builder uses one, names it, and lists where the others differ. The learner can switch at the stop. The builder does not blend them.
14. **Milestones when the goal names no level.** Every course has milestones. If the source curriculum states its own stages, the course uses those. If it does not, the builder researches stages under the same rules as a named level and shows them before lessons are built.

### What follows

- Every build has the stop before lessons are built, not only builds where the goal names a level.
- A milestone taken from a source's own stage names can have a name and no description ("Core"). Lessons under it get the mark and no line about what good looks like. They aim at what their material teaches.
- Each lesson's line is written for that lesson's own milestone, not for the target level.
- A level never removes anything from a course. Material that only lower levels need gets an earlier milestone.

### What the owner did and did not confirm

The fourteen answers are the owner's explicit choices. Of "What follows": the owner was asked about the last two and raised no objection; the first two were stated alongside question 14 and the owner chose (b) without comment.

### Evidence and its limits

- [How existing curricula are structured](03-how-existing-curricula-are-structured.md): 6 of 13 sources state a level, always for the whole source, in six vocabularies. None attaches a level to a unit. MDN groups modules into Getting started, Core and Extensions; the SDE roadmap tags topics P0, P1, P2; the Rust book states an order and no stages; the Android folder labels sample interview scripts Junior and Middle.
- Today's tutor instructions: `packages/phases/prompts/source-grounded-prober/20-source-grounding.md` line 41 ("Do not claim a level, a rubric or interview calibration the material cannot establish") and `packages/phases/prompts/prober-v2/10-probing.md` line 13 ("Enter a strand near the hardest material the goal needs"). The paused-work handoff records an upper limit measured on 1 of 7 and 0 of 5 topics in the last two runs.
- A web search suggested published level descriptions exist (the Council of Europe's language grid; engineering ladders from Dropbox and Monzo) and that engineering ladders differ by company. Only search summaries were read. The pages were not opened.
- Nothing here shows that a line per lesson will make the tutor's questions reach the level. That is a judgement to test in the first real trial.
- Assigning a milestone to each lesson will mostly be the builder's judgement, because sources do not attach levels to units. This pulls against the owner's bias, and the owner accepted it with the mark and the link back to an approved sentence.
- Building the level description changes the copied method: the tutor is told today not to claim a level. Record the deviation under `docs/spec.md` §2 and §11 when it is built.
