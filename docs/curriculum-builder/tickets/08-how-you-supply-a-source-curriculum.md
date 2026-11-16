---
id: "08"
title: "How you supply a source curriculum"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 17 November 2026)
map: ../map.md
blocked-by: []
---

# How you supply a source curriculum

## Question

How does the learner hand the app a source curriculum? Settle where the builder is opened from, what can be given (a folder, a PDF, a link, several at once), how that relates to the allowed-folders setting and web access, and what the builder asks before it starts.

## Carried in from other decisions

- From [What a lesson is given when it starts from a course](11-what-a-lesson-is-given-when-it-starts-from-a-course.md): the app keeps one archive of sources. Every source of every course is copied into it, and builds and lessons read only the archive. So supplying a source curriculum means adding it to the archive. The owner wants to put folders and documents inside the app so they are not deleted by accident. The archive does not follow the original after that.
- From [Where a course is saved](14-where-a-course-is-saved.md): the archive lives at `~/.learningharness/archive/`. Supplying a source curriculum copies it there.

## Resolution

Closed 17 November 2026, decided with the owner in four questions. The questions were asked against one example: the goal "Pass senior system design interviews", with the folder `SDE-Interview-and-Prep-Roadmap`, Kleppmann's book as a PDF, and a link to Hello Interview's system design course.

### The owner's answers

1. **Where a course is started.** Its own command, New Course, beside New Learning. It opens a form with a goal box and a list of sources.
2. **What a link means.** That page, plus the pages its own contents list links to. The builder lists those pages at the stop before lessons are built, and fetches them only after the learner approves.
3. **Folders and the Allowed folders list.** A folder does not have to be on the list. Choosing it in the form is the permission. It is copied into the archive, and the Allowed folders list is left alone. That list keeps governing lessons outside a course.
4. **What the builder asks before it starts.** Nothing beyond the goal and the sources. Everything else is asked at the stop, where the builder can show real proposals: the scope, the backbone, the level description and the cost.

### Stated to the owner without objection

- **Any mix, several at once.** Folders, files and links go in one list, added by button or by dragging them in. Sources already in the archive can be picked too.
- **The copy happens when the learner presses Build.** Until then nothing is copied.
- **A folder is copied whole,** except credentials, `.env` files and hidden folders, which the app already refuses to read.
- **A file already in the archive is reused,** not stored twice.
- **An empty list is allowed.** The app then proposes sources ([How the app finds and proposes source curricula](09-how-the-app-finds-and-proposes-source-curricula.md)).
- **A link to a code repository is not cloned.** The learner clones it and gives the folder.
- **Links need the web tool.** Pages behind a login are out of scope, as the map says.

### What follows

- The outline pass must fetch the linked page itself before the stop, to read its contents list. Only that page is fetched before approval.
- At the stop the learner can remove pages from the list. Adding pages the builder did not list was not discussed.

### Not put to the owner

- How the builder tells a contents list from other links on a page. Left to the build, and to the first real trial.
- What happens when a link cannot be fetched, or a page in the approved list fails later. The failed-chapter rule from [Which model builds a course and where the build runs](10-which-model-builds-a-course-and-where-the-build-runs.md) probably covers the second case.
- Whether the form shows a size or a warning for a very large folder before it is copied.

### Evidence and its limits

- Today: sources reach the tutor through Settings › Allowed folders, with a file picker (`app/Package/Sources/Session/AllowedFoldersView.swift`), and through the web tools. A session starts from File › New Learning (`app/App/LearningCommands.swift`). Both files were searched, not read in full.
- DeepTutor starts a course from a two-step form: a goal, then materials chosen from a library filled earlier (`web/components/space/learning/CreateTopicWizard.tsx`, read; `TopicWizardSteps.tsx`, searched only). Its form asks nothing else. It asks about prior knowledge, level and time later, in conversation.
- LearnHarness has no course builder. Not rechecked in this session.
- A course site of 100 pages is about 750,000 tokens by arithmetic ([How much source material the builder can read](04-how-much-source-material-the-builder-can-read.md)). No site was measured for this ticket.
- Nothing here has been tried. Whether a contents list can be found reliably on real course sites is unknown; [How existing curricula are structured](03-how-existing-curricula-are-structured.md) found one site whose contents are drawn by script and could not be listed.
