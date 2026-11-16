---
id: "09"
title: "How the app finds and proposes source curricula"
label: wayfinder:grilling
status: closed
assignee: owner with coordinator session 01a1df16 (claimed 17 November 2026)
map: ../map.md
blocked-by: ["03"]
---

# How the app finds and proposes source curricula

## Question

When the learner has no source curriculum, how does the app find candidates and present them? Settle how it searches, what it must read before proposing one, what it shows for each candidate, how the learner chooses, and the simplest thing it does when nothing suitable is found.

## Blocked by

- [How existing curricula are structured](03-how-existing-curricula-are-structured.md)

## Carried in from other decisions

- From [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md), the owner on 16 November 2026: anonymous posts and forums are never used as material. They may be used as evidence of how well regarded something is. A course should not be built from a Reddit thread, but many people there recommending a book, a repository or a site is a reason to rate that source highly.
- From [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md): when material stops below the learner's target, the builder says which milestone it reaches. A proposed source curriculum should say the same.
- From [How a source curriculum is cut into lessons](07-how-a-source-curriculum-is-cut-into-lessons.md): when a supplied source names a topic and says nothing about it, the builder looks for legitimate outside material for that topic. That search follows the same rules as proposing a source curriculum.
- From [What a lesson is given when it starts from a course](11-what-a-lesson-is-given-when-it-starts-from-a-course.md): a source the learner chooses from the app's proposals is copied into the archive before the build reads it. Web pages matter most here: the owner does not want the app to keep looking the same things up.
- From [How you supply a source curriculum](08-how-you-supply-a-source-curriculum.md): a course is started from a New Course form with a goal box and a list of sources. Leaving the list empty is how the learner asks the app to propose sources. A link means that page plus the pages its own contents list links to, shown at the stop and fetched only after approval; a proposed web source follows the same rule. The builder asks nothing before it starts beyond the goal and the sources.

## Resolution

Closed 17 November 2026, decided with the owner in four questions. The questions were asked against one example: the goal "Learn Rust well enough to contribute to an open-source project" with an empty sources list, and a search that turns up the official Rust book, a free exercises repository, a well-known paid book and a popular tutorial blog. Apart from the Rust book, the example sources were illustrative and named from memory.

### The owner's answers

1. **What the app reads before proposing a source.** It opens each candidate and reads its contents list and one unit. A candidate it could not open is not proposed as readable.
2. **A well-regarded source it cannot read,** such as a paid book. It is listed separately as something the app cannot read, with the evidence that it is well regarded, and an invitation to add the PDF if the learner owns it. The app never goes looking for a copy.
3. **Ranking.** The app recommends one source as the backbone and orders the rest. Each reason points at evidence on the screen: what kind of source it is, how much of the goal its contents list covers, and how well regarded it is.
4. **Nothing suitable found.** The app says so and shows what it searched for. The learner can add a source or change the goal. The app also offers the last-resort path: the builder drafts its own outline, marked as its own, which the learner approves at the stop. It then finds referenced material topic by topic, and a topic with no material is left out.

### Where it sits in a build

The learner presses Build with an empty sources list. The app searches and shows its proposals. The learner chooses. The chosen sources are copied into the archive, and the build carries on to the outline pass and the stop. So this path has one pause before the stop.

### Stated to the owner without objection

- **Each proposal shows:** title, author or publisher, and link; which kind of source it is; its contents list; the level it states for itself; its size; and who recommends it.
- **Forum threads count only as evidence of regard,** shown with links. A blog is proposed only if it has a named author and standing. Anonymous material is never proposed.
- **The learner ticks any number** of proposals and can add their own sources at the same screen.
- **The planning model does the search,** following the method of LearnHarness's researcher: several search angles, and a list of what it kept and dropped with reasons.
- **Which milestone a source reaches is said at the stop,** not at the proposals. The level description does not exist yet when sources are proposed.

### What follows

- The ranking is the builder's own judgement. It is marked as such, and every reason points at something the learner can open.
- A proposed web source follows the link rule from [How you supply a source curriculum](08-how-you-supply-a-source-curriculum.md): the page and the pages its contents list links to, approved at the stop before they are fetched. The proposal step fetches only the contents list and one unit.
- The last-resort path is the map's path 3 in its simplest form. Only the outline is the builder's own. Finding material topic by topic reuses answer 2 of [How a source curriculum is cut into lessons](07-how-a-source-curriculum-is-cut-into-lessons.md). Path 3 gets no further design here.

### Not put to the owner

- How many candidates the app opens, and how many it proposes.
- What "standing" means for a named author, beyond the order of legitimacy in [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md) answer 8.
- How the app judges that nothing is suitable. It is the builder's judgement, shown with what it searched.
- Whether the search has a cost shown before it runs. The learner sees the build's estimate only at the stop.

### Evidence and its limits

- LearnHarness's researcher: `src/agent/subagents/researcher.ts` and `src/agent/prompts/teacher/40-jobs.md` in the local clone at `cb25c8e`, both read in full. It answers one question for the tutor with a brief, searches two to four angles, opens the two or three most promising pages and is limited to 12 turns. Its rule: "Official docs and primary sources outweigh blog posts and forum threads." It does not propose sources for a course, so proposing them is new work and not a copy.
- This app has no research step (`docs/spec.md` §6.5). It has `web_search`, which returns titles, addresses and descriptions, and `web_fetch`, which returns a page.
- DeepTutor: its course code was searched for anything that proposes materials or handles an empty materials list. Nothing was found. The files were not read.
- Nothing here has been tried. Whether a search finds good source curricula for a real goal, and whether "how well regarded" can be shown with honest evidence, are unknown. In [Where a course's target level comes from](17-where-a-course-s-target-level-comes-from.md) a search was judged from summaries alone and that was recorded as a limit; answer 1 here exists to prevent the same thing.
- [How existing curricula are structured](03-how-existing-curricula-are-structured.md) found one site whose contents are drawn by script and could not be listed. Such a source would fail answer 1 and not be proposed as readable.
