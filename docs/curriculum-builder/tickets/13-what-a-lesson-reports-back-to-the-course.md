---
id: "13"
title: "What a lesson reports back to the course"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 17 November 2026)
map: ../map.md
blocked-by: ["02", "06"]
---

# What a lesson reports back to the course

## Question

What does a finished or interrupted lesson change on the course? Settle the lesson states the learner sees, what makes a lesson count as covered, what summary is kept, and whether a covered lesson can be done again.

## Blocked by

- [What the app already saves about a finished lesson](02-what-the-app-already-saves-about-a-finished-lesson.md)
- [What a course and a lesson contain](06-what-a-course-and-a-lesson-contain.md)

## Carried in from other decisions

- From [What a lesson reads from your past](12-what-a-lesson-reads-from-your-past.md): a later lesson's tutor reads an earlier lesson's result: what the learner showed and missed for each outcome, any misunderstanding found, what was taught, and the date, with the learner's actual answers behind it. So a lesson must report at least that. A recall answer given at the start of lesson 1.2 about lesson 1.1's material is new evidence about 1.1; decide whether and how it updates 1.1's result. Answer keys must not travel with a result.

## Resolution

Closed 17 November 2026, decided with the owner in nine questions.

### The owner's answers

1. **What makes an outcome count as shown.** A score per outcome with a pass mark, built from the learner's graded answers. The owner chose it over a plain shown-or-not rule: "I think I like the rigor of C."
2. **The deciding answer must be in the learner's own words.** A multiple-choice answer cannot pass an outcome alone, because it can be guessed.
3. **When a lesson is done.** When every outcome is shown. A lesson that ends earlier is "finished with gaps" and lists them.
4. **A later recall answer about an earlier lesson.** The earlier lesson's result stays as the record of that day. The later answer is added beside it with its date, and the course shows the latest evidence for each outcome.
5. **When a milestone is reached.** When every outcome of every lesson in it is shown. On the way, the course shows counts.
6. **Where the numbers come from.** DeepTutor's formula, copied as it is and cited. Revisit after the first real trial.
7. **How own-words fits the score.** Every answer feeds the score. To pass, at least one of the correct answers must also be in the learner's own words.
8. **Marking a lesson as already known.** Allowed. It moves the learner on and is displayed as their claim. It does not count towards a milestone. The owner asked what the difference was before choosing.
9. **Taking a lesson again.** Allowed. Every attempt is kept and its answers feed the same scores.

### The formula

From `deeptutor/learning/mastery.py` and `policy.py` in the local clone at `60fb3bd`, both read by the coordinator:
- The score uses the last five answers on an outcome, weighted oldest to newest 0.5, 0.7, 0.85, 0.95, 1.0.
- With one answer the score is capped at 0.5. With two it is capped at 0.8.
- The pass mark is 0.9.

Worked through: with no misses, three right in a row pass. After a miss, five right in a row are needed, because a miss followed by four right answers scores 0.875.

DeepTutor uses this formula for facts and procedures only. For concepts and design it uses a pass or fail judged by the tutor model on the learner's explanation. Using the score for every outcome, plus the own-words rule, is this app's combination and not a copy.

### What follows, stated to the owner without objection

- **Only some answers count.** An answer counts if it was given without a hint, on a question at the lesson's standard. It can come from the opening assessment, the teaching, or a later lesson's recall question. So three right answers in the opening assessment pass an outcome with no teaching.
- **Results can go backwards.** A wrong recall answer in a later lesson lowers that outcome's score. A lesson can go from done to needing review, and a reached milestone can become unreached.
- **Lessons get longer.** Every outcome needs at least three graded questions.

### Not put to the owner

- **The states a lesson can show:** not started, in progress, finished with gaps, done, needs review, claimed. These follow from the answers above.
- **What else a result holds:** any misunderstanding found, what was taught, the date, and the tutor's own summary alongside the scores. [What a lesson reads from your past](12-what-a-lesson-reads-from-your-past.md) needs these.
- **A lesson left part-way** stays in progress and can be resumed, as sessions can today. Its scores are real, because they come from answers and not from a closing summary.

### Scope change

The map listed "mastery scores" as out of scope. The owner's first answer reverses that for a per-outcome score. The map is amended.

### Evidence and its limits

- LearnHarness has no such concept. It deleted its "understanding levels" in September and its plan never tracks progress ([How LearnHarness lets a lesson read earlier sessions](01-how-learnharness-lets-a-lesson-read-earlier-sessions.md)). So this is a deviation to record under `docs/spec.md` §2 and §11 when it is built.
- Today the app has no finished state for a lesson (`docs/spec.md` §6.6: "There is no saved course-complete state").
- Nobody has studied these numbers. DeepTutor's own comment says the 0.9 "mirrors Alpha School's '90% before you advance'".
- Three judgements stay with the tutor model: grading an own-words answer (against an answer it committed to first), deciding whether a question is at the lesson's standard, and deciding what counts as a hint. The evidence is displayed beside every result so the learner can check it.
- Whether three or more questions per outcome makes lessons too long is unknown. It interacts with how many outcomes a lesson has, which is also waiting for the first real trial.
