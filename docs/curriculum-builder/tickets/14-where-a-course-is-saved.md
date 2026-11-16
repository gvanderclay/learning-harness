---
id: "14"
title: "Where a course is saved"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 17 November 2026)
map: ../map.md
blocked-by: ["02", "06"]
---

# Where a course is saved

## Question

Where does a saved course live and in what form? Settle app-private record versus a readable file in the course repo, how a lesson is linked to its course, what happens to the link when a session is deleted, and whether sessions made before this feature can join a course.

## Blocked by

- [What the app already saves about a finished lesson](02-what-the-app-already-saves-about-a-finished-lesson.md)
- [What a course and a lesson contain](06-what-a-course-and-a-lesson-contain.md)

## Carried in from other decisions

- From [Which model builds a course and where the build runs](10-which-model-builds-a-course-and-where-the-build-runs.md): a build is saved after every finished chapter, so it can pause on quit, stop on a failed chapter, be stopped by the learner, and resume. Decide where an unfinished build is kept and how it relates to the finished course. The course should record which model built each chapter.
- From [What a lesson is given when it starts from a course](11-what-a-lesson-is-given-when-it-starts-from-a-course.md): decide where the archive lives and how a course points into it. It is one archive for the app, shared by courses. It holds whole sources (folders, PDFs, web pages) and also pages a tutor read during a lesson, labelled as found during a lesson. A course is static for now, so nothing needs to handle a source changing under a built course.
- From [What a lesson reads from your past](12-what-a-lesson-reads-from-your-past.md): each lesson's result must be readable by other lessons without opening its whole transcript, and the app needs a list of everything the learner has done, across courses and outside them.
- From [What a lesson reports back to the course](13-what-a-lesson-reports-back-to-the-course.md): the course needs, for every outcome, the list of graded answers that feed its score, wherever they were given: the lesson's own attempts, retakes, and recall questions in later lessons. Each answer needs its date, whether it was right, whether it followed a hint, whether it was in the learner's own words and whether the question was at the lesson's standard. It also needs each lesson's attempts, the learner's claims, and the day-of result of each attempt. Answer keys must not be stored where another lesson can read them.

## Resolution

Closed 17 November 2026, decided with the owner in six questions.

### The owner's answers

1. **Location.** `~/.learningharness`, a hidden folder in the home folder. The owner proposed it in place of the app's private folder.
2. **What goes there.** The learner's learning data only: the archive (including the stored text of PDFs), courses and lessons. Settings and sign-in details stay in the app's private folder, `~/Library/Application Support/dev.learningharness.app/`.
3. **Lessons saved before this feature** are not carried forward. The owner does not care whether they are deleted. Nothing was deleted in this session.
4. **Deleting one lesson attempt inside a course** is not possible. The learner can reset or delete the whole course.
5. **Resetting a course** deletes every attempt, result, score and claim in it for good, after a confirmation. The course itself, its level description and the archive are untouched. The owner asked for this.
6. **Deleting a course** removes the course, its results and its lesson attempts. Its sources stay in the archive.

### The layout

```
~/.learningharness/
  archive/                 every source, stored once, shared by courses
  courses/
    <course>/              the course, its build, its results, its lesson attempts
  lessons/                 lessons taken outside any course
```

- A lesson is linked to its course by being saved inside that course's folder.
- An unfinished build is saved inside its course's folder, chapter by chapter, so it can pause, stop and resume.
- Lessons outside any course, started by typing a goal as today, still exist and are saved here, so a later lesson can read them.

### Stated to the owner without objection

- The tutor's file tools must refuse to read `~/.learningharness`, as they refuse the hidden lessons folder today. Saved lessons contain answer keys.
- "Course" now means only what the curriculum builder makes. The app's spec calls the labs folder "the course repo" (`docs/spec.md` §5) and the Review inbox "course-local". Those need renaming when this is built. This map calls the old thing the labs folder.

### Not put to the owner

- The file format inside each folder, and the names of the files. Left to whoever builds it.
- Where the Review inbox's file goes. It is saved per labs folder today. See the map's unknown about practice sessions and the Review inbox.
- Whether a course can be exported as a readable document.

### Evidence and its limits

- Checked on this machine: `~/Library/Application Support/dev.learningharness.app/` holds `allowed-folders.json`, `credentials.json`, `models.json`, `debug`, `pdf-models` and `pdf-store`. Lessons are in `.learning-harness/sessions/` inside each of two labs folders (`legacy-labs`, `software-learning`). A saved lesson can be deleted today (`docs/spec.md` §9, §10).
- Not verified: that the app is free to write in the home folder. A sandboxed Mac app cannot. The spec and the decisions log do not mention a sandbox; the app project was not checked.
- Moving the stored PDF text from the app's private folder into the archive changes built code. That is new work to count when the build is split into slices.
