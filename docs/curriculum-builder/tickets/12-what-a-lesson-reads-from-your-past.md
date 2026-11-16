---
id: "12"
title: "What a lesson reads from your past"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 16 November 2026)
map: ../map.md
blocked-by: ["01", "02"]
---

# What a lesson reads from your past

## Question

A lesson can see everything the learner has done in the app (settled while charting). How does it get it, and how may it use it? Settle the mechanism, what one earlier lesson looks like when read back, how the tutor treats it (earlier evidence, not proof), and what stops it from skipping something the learner no longer holds.

## Blocked by

- [How LearnHarness lets a lesson read earlier sessions](01-how-learnharness-lets-a-lesson-read-earlier-sessions.md)
- [What the app already saves about a finished lesson](02-what-the-app-already-saves-about-a-finished-lesson.md)

## Carried in from other decisions

- From [What a lesson is given when it starts from a course](11-what-a-lesson-is-given-when-it-starts-from-a-course.md): the tutor already sees the titles and goals of the other lessons in the course. What it sees of the learner's work in them is this ticket's question.

## Resolution

Closed 17 November 2026, decided with the owner in eight questions.

### The owner's answers

1. **How the tutor gets the learner's past.** It is handed a short digest at the start, covering the lessons this one builds on. It also gets a list of everything else the learner has done, which it can open when it wants.
2. **What one earlier lesson looks like when opened.** Its result first: what the learner showed and missed for each outcome, any misunderstanding found, what was taught, and the date. The learner's actual answers (their words, right or wrong, their confidence) are available when the tutor looks closer. Never the whole transcript.
3. **How the tutor may use it.** As a starting point only. It decides where questions begin. It still measures every outcome of its own lesson.
4. **A lesson it builds on is not done, or went badly.** The tutor says so at the start. The learner chooses to do that lesson first or carry on. If they carry on, the tutor checks those foundations as part of its assessment.
5. **Telling the learner.** The tutor opens by saying what it took from the learner's past, and the learner can correct it.
6. **Recall.** Every lesson that builds on others opens with one or two recall questions about them, answered in the learner's own words, before it turns to its own outcomes. The owner: "I do like the idea of recalling things to help solidify my knowledge."
7. **Age of a result.** No fixed rule. The tutor sees the date beside each result and judges how much to rely on it.
8. **All of the learner's past is treated alike,** whether it comes from this course, another course or a lesson outside any course.

### How the pieces fit

The opening of a lesson that builds on others runs in this order: the tutor says what it took from the past and whether a foundation is missing or weak; the learner corrects it or chooses to do the earlier lesson first; the tutor asks its recall questions; then it assesses the lesson's own outcomes. The recall questions do three jobs: they strengthen what was learned, they check the foundations, and they test the record instead of trusting it.

### Compared with LearnHarness

LearnHarness hands its tutor nothing at the start. During the assessment the tutor may call `list_sessions` (title, a count of points taught, dates) and `list_propositions` (the names of points taught in one session), and only when a setting is on. Nothing the learner did is visible, and the teaching phase has neither tool ([How LearnHarness lets a lesson read earlier sessions](01-how-learnharness-lets-a-lesson-read-earlier-sessions.md)). The owner asked how LearnHarness does it before choosing the digest.

Everything in this decision is therefore new work and a deviation to record under `docs/spec.md` §2 and §11 when it is built. The reason for handing over a digest instead of lookup only: the paused-work handoff records that the tutor read no new material after its first plan in the last two measured runs, even when instructed to. That evidence is about reading sources, not past lessons. It is a parallel, not proof.

### Evidence and its limits

- What a lesson saves today: [What the app already saves about a finished lesson](02-what-the-app-already-saves-about-a-finished-lesson.md). One transcript per lesson, no result object, no completed flag, answer keys inside the transcript. Only two real records exist and neither reached teaching, so nothing here has been tried on real data.
- The app has a question type answered in the learner's own words and graded against an answer the tutor committed to first (`docs/spec.md` §7, `recall`).
- Spacing: a review of 317 experiments found that spreading learning over time helps, on recall tasks and not design skill (Cepeda 2006, as checked in [How other tutoring tools turn source material into a course](05-how-other-tutoring-tools-turn-source-material-into-a-course.md)). The claim that recalling strengthens memory more than re-reading was stated from memory. No source was opened for it.
- Not decided here: how many recall questions, which outcomes they draw on when a lesson builds on several others, and whether they count toward the lesson's length. Left to the first real trial and the owner's lesson review.
