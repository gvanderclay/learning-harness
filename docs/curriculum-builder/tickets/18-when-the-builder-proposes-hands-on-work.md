---
id: "18"
title: "When the builder proposes hands-on work"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 17 November 2026)
map: ../map.md
blocked-by: []
---

# When the builder proposes hands-on work

## Question

A lesson can carry a lab sketch: what the learner would build and what they would measure. Which lessons get one? Settle whether the builder proposes a sketch wherever building would teach something or only in certain cases, how a source curriculum's own exercises and projects are used, the least a sketch must say to be worth reviewing, and what the course shows for a lesson with no sketch.

Context: the owner's original aim for the app is a lab course. How a lab runs inside a lesson is out of scope for this map. See [What a course and a lesson contain](06-what-a-course-and-a-lesson-contain.md).

## Carried in from other decisions

- From [How a source curriculum is cut into lessons](07-how-a-source-curriculum-is-cut-into-lessons.md): lessons are cut by what they teach and split by depth, so one topic can have several lessons at different milestones. The builder reads everything in scope, so it sees a source's own exercises and projects when it cuts.
- From [How the app finds and proposes source curricula](09-how-the-app-finds-and-proposes-source-curricula.md): a proposed source can be an exercises repository. Decide whether hands-on material found this way feeds lab sketches.

## Resolution

Closed 17 November 2026, decided with the owner in four questions. The questions were asked against the Caching part of a system design course: 1.1 What a cache is for, 1.2 When a popular entry expires, 1.3 Choosing what to evict.

### A word changed

The owner did not know what "sketch" meant, and said so. From here on it is a **lab description**: the short description of a lesson's lab that the builder writes into the course. "Lab sketch" in earlier tickets means the same thing. The map and the open tickets are renamed.

### The owner's answers

1. **Which lessons get a lab description.** Any lesson where the builder can name something to build and something to measure that would show the lesson's outcomes. A lesson without one says why.
2. **A lab can continue another.** A lab description can say it continues an earlier lesson's lab. This is a hint and never locks anything.
3. **The lab does not have to be done for the lesson to be done.** A lesson is done when its outcomes are shown by the learner's answers, as decided in [What a lesson reports back to the course](13-what-a-lesson-reports-back-to-the-course.md). The course shows beside the lesson whether the hands-on work was done. The owner first chose the opposite, then took it back after seeing what followed: no testing out of a lesson with a lab, milestones waiting on labs, and the course depending on lab running, which the app barely does today.
4. **Where a lab description can come from.** Only the course's sources, including an exercises repository the learner chose when the app proposed sources. Where the sources have nothing, the builder writes its own, marked as its own. The builder does not search the web for exercises lesson by lesson.

### What a lab description looks like

```
Lesson 1.2  When a popular entry expires

Lab (the builder's own)
  Build:      a small service that reads products through a cache
  Measure:    response time when a popular entry expires under load,
              before and after a fix
  Shows:      outcome 1 (predict what happens)
              outcome 2 (two fixes and what each costs)
  Continues:  nothing
```

The owner saw this picture and did not change answers 1 and 2, which were given before it.

### Stated to the owner without objection

- **A lab description says five things:** what the learner builds, what they measure or observe, which outcomes it shows, where it comes from, and which lab it continues, if any.
- **Hands-on work is not only code.** In an algebra course it is the book's own exercises. In a language course it is a speaking or writing task. The rule is the same: something the learner does, with a result that can be checked.
- **A question collection with printed answers is not hands-on work.** It is material the tutor can draw on.
- **The checker covers lab descriptions too.** It confirms that a lab would show the outcomes it names.

### Not decided

- **What counts as the hands-on work being done.** The coordinator asked and the owner did not answer, having withdrawn the answer that made it urgent. The coordinator's proposal: the learner brings back the result of each measured run and answers the tutor's question about it, as `docs/teaching-methodology.md` §13 already asks. It belongs to the owner's review of how lessons run.
- **What the tutor does when a lab continues one the learner has not done.** Same review.
- **Whether a lab should later be required for a lesson to be done.** The coordinator suggested revisiting this in the same review, once the app runs labs well.

### Evidence and its limits

- Already decided in [What a course and a lesson contain](06-what-a-course-and-a-lesson-contain.md) answers 5 and 6: the description comes from the source's own project or exercise where one exists, the full lab is written when the lesson starts, and running labs is outside this map.
- `docs/teaching-methodology.md` §11 to §15, read: a lab is a session whose understanding is shown by building something and measuring it. The learner predicts before every measured run and answers one graded question after it, so a lab that is run feeds the outcome scores.
- The app runs one narrow kind of lab today (`docs/spec.md` §4.5 and §4.6): the learner runs commands in their own terminal and the tutor writes no code. One lab exists, cache-stampede, and it spans several lessons' worth of runs (`docs/course-repo-plan.md`).
- LearnHarness's prompts and two of DeepTutor's prompt files were searched for labs, exercises and projects. Only quiz and problem generators were found. The files were not read in full. Labs are this app's own method.
- [How existing curricula are structured](03-how-existing-curricula-are-structured.md): of 13 sources, 5 give the learner work to do, 4 are question collections with printed answers, and 3 have none. So for many sources most lab descriptions will be the builder's own.
- Nothing shows the builder can judge well where building would teach something. Answer 1 rests on its judgement, which is why each description is marked and each missing one gives a reason.
