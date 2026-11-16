---
id: "10"
title: "Which model builds a course and where the build runs"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 16 November 2026)
map: ../map.md
blocked-by: ["04"]
---

# Which model builds a course and where the build runs

## Question

Which model builds a course, and what kind of run is the build? Settle whether it has its own model setting, whether it is a new kind of saved session or a background job, how the learner sees progress on a long build, whether it can be stopped and resumed, and what cost the learner is shown.

## Blocked by

- [How much source material the builder can read](04-how-much-source-material-the-builder-can-read.md)

## Carried in from other decisions

- From [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md): every build stops before any lessons are built. The builder shows the level description, its milestones and its references, what it could not find, and which milestone the material reaches. The learner corrects or approves, then the build continues. The research for the level description searches the web even when the learner supplied the source.
- From [How a source curriculum is cut into lessons](07-how-a-source-curriculum-is-cut-into-lessons.md): a build has five stages: an outline pass, the stop, one agent per chapter, a joining pass, and one checker per lesson. The owner asked whether stages should use models of different strength; decide that here. The checker is a second model. The builder must read everything in scope, and the PDF tool does not return page text today, so reading a book in full needs new work. Decide also whether chapters run at the same time, and what a build costs and how long it takes when measured.

## Resolution

Closed 16 November 2026, decided with the owner in eight questions and three follow-ups.

### The owner's answers

1. **Model settings.** Three new ones. **Course planning** runs the outline pass and the joining pass. **Course chapters** runs the chapter agents. **Course checker** runs the check on each lesson.
2. **Correcting things at the stop.** A review screen lists each proposal. The learner approves it or types a correction beside it. The builder revises and shows the screen again.
3. **Quitting the app mid-build.** The build pauses. It resumes from the last finished chapter when the app is reopened.
4. **Cost.** An estimate at the stop, before the expensive stages, and the actual amount afterwards. No spending limit.
5. **Chapter agents run one at a time.**
6. **A chapter that fails** after the app's automatic retries stops the build, which waits for the learner.
7. **A lesson the checker rejects.** The builder gets the checker's reason and revises, up to two tries. If it still fails, the lesson stays in the course marked "failed check", with the reason shown.
8. **While a build runs, the app is busy.** No lessons can be taken until it ends. The owner: it is simpler to start with, and they see no reason to take a lesson while lessons are being planned.

### Follow-ups

- **Stopping a build.** The learner can stop a build at any time. Finished chapters are kept and the build can resume later. The owner: "that would be ideal".
- **What a failed chapter looks like.** The owner expects the usual cause to be running out of usage, fixed by waiting or by switching models and starting again. That works with today's behaviour: model choices are read at the start of each run (`docs/spec.md` §6.4), so a changed setting applies to the next chapter. Other causes: a provider outage that outlasts the three automatic retries (`docs/spec.md` §6.6), an expired sign-in, a source file or page that has gone, or a chapter the model cannot cut into valid lessons.
- **Choices when the build has stopped on a chapter.** Try again (after waiting or changing the model), skip the chapter and list it as not built, or end the build and keep what is finished. Skipping is for the cases where trying again cannot help.

### What the owner did not confirm

- The app refuses a Course checker that is the same model as Course chapters. Stated twice, no reply.
- Skip as one of the three choices. The owner answered about retrying and did not mention skipping.
- A course records which model built each chapter, since the model can change mid-build. Not put to the owner.

### What this means for the build

- No background-job machinery is needed for the first version. The build holds the app.
- A build is saved after every finished chapter. Pausing, stopping, a failed chapter and quitting all rely on that one mechanism.
- New work: three model settings; a way to hand a PDF's stored page text to the builder (the text is already stored per page with no model involved, per [How much source material the builder can read](04-how-much-source-material-the-builder-can-read.md); the tutor's PDF tool returns a brief instead); the review screen at the stop; the cost estimate.

### Evidence and its limits

- Today: three per-task settings (Tutor, Question checker, Reading and figures), two providers (ChatGPT sign-in, Mistral), no background jobs (`docs/spec.md` §6.4, §6.5). The backend is started by the app as a child process (`docs/spec.md` §13).
- Catalogue prices and the per-book estimate (1 to 2.5 hours, $0.40 to $10) come from [How much source material the builder can read](04-how-much-source-material-the-builder-can-read.md) and are arithmetic. No build has been timed or priced.
- Not checked: the ChatGPT plan's usage limits, either provider's rate limits, and which model is strongest. `gpt-6-astra` is the most expensive in the catalogue.
- Which stage needs which strength is the coordinator's view, not a measurement: planning and chapters strong, the checker a different model.
