# Slice 1 build plan: a course you can read

Written 17 November 2026 by the coordinator. It turns slice 1 of [How the build is split into slices](tickets/16-how-the-build-is-split-into-slices.md) into steps that can each be run and looked at. The decisions it relies on are in tickets 06, 07, 08, 10, 14, 17 and 18. The code facts come from a read-only survey of the repository (`.scratch/reports/slice-1-code-survey.md` in the main checkout, 17 November); where this plan says "survey", that file gives the file and line.

Nothing in this plan has been run. Everything marked **coordinator's choice** was not put to the owner and is easy to change.

## What the owner gets

One command, given a goal and one or more folders or files:

```
just build-course "Pass senior system design interviews" ~/workspace/SDE-Interview-and-Prep-Roadmap
```

1. The first run copies the sources, reads their contents lists and headings, researches the level, and writes a **stop file**. It then exits.
2. The owner opens the stop file, approves each proposal or types a correction beside it, and runs the command again. Corrections make the builder revise and write the stop file again.
3. Once everything is approved, the command builds the course chapter by chapter, saving after each one, and writes the **course page**.
4. `just build-course review <course>` writes the **review page**: ten lessons picked at random beside their source text, plus every lesson that failed the check.

## Steps

Each step ends with something real to look at. The owner reads a real stop file at the end of step 2, before any lesson is built.

| Step | What is built | What is run on the real source | Who looks |
|---|---|---|---|
| 1 | Storage, the copy into the archive, the list of units. No model. | The copy of the roadmap folder; the unit list | Coordinator |
| 2 | The outline pass and the stop file | One outline pass | **The owner reads the stop file** |
| 3 | One chapter end to end: chapter agent, reference check, checker, two tries | One chapter | Coordinator, then the owner sees its lessons |
| 4 | Every chapter with resume, the joining pass, the three checks, the course page, the review page | The full build, after the owner approves it at the stop | **The owner answers the ten** |

Outline passes and single-chapter runs are cheap and run without asking. A full build is run only after the owner approves the plan and the cost estimate in the stop file.

## Where it lives

- A new package, `packages/course-builder`, with the command in `scripts/build-course.ts` and a `just build-course` recipe. It starts no learning session and does not touch `packages/session`: a build is not a session (survey §1: a session needs a labs folder and a saved record).
- Each stage is a small loop over `completeAssistant`, copied in shape from `runPdfReader` (with tools) and `runVerifier` (no tools). Survey §1.
- Structured results come back as the arguments of one final tool call, checked in code against a TypeBox schema. A result that fails the check is sent back with the list of problems, at most twice, then the stage fails. This is the pattern the question tools already use (survey §1).
- Model text for each stage is in `packages/course-builder/prompts/`. These prompts are this app's own. LearnHarness has no course builder (ticket 08), so there is nothing to copy; the two rules that are copied in spirit are the owner's bias for referenced material over the model's judgement (ticket 17, answer 4) and marking everything that is the builder's own.

## Saved files

Coordinator's choice throughout; ticket 14 left the format to the build.

```
~/.learningharness/
  archive/
    files/<sha256><.ext>          every source file, stored once by its contents
    sources/<source-id>.json      one per folder or file given: where it came from, when it was
                                  copied, and each file's path inside it with its sha256
    pdf-text/<sha256>/text.json   the stored page text of each PDF (same format the app uses today)
    web/<sha256>.md + .json       every web page the builder opened: the text, the address, the time
  courses/<course>/
    build.json                    the state of the build: stage, approved plan, finished chapters,
                                  every model call with its tokens and cost
    stop.md                       the stop file
    chapters/<n>.json             one per finished chapter: its lessons, checks and left-out units
    course.json                   the finished course
    course.md                     the course page
    review.md                     the review page
```

- `LH_LEARNING_DIR` replaces `~/.learningharness` for tests and trial runs.
- Every file is written by writing a temporary file and renaming it, and carries a version number that is checked on load (the pattern in `packages/record/src/store.ts`, survey §7).
- Skipped when copying: `.env` files, credential files, hidden folders (including `.git`), and the operating-system and vendor litter the tutor's tools already skip (survey §4).
- A file whose sha256 is already in `archive/files` is not copied again. A PDF whose page text is already in the app's own store is not read again: its `text.json` is copied.
- The builder reads **only** the archive, with plain file reads inside its own package. It does not go through the tutor's allowed-folders policy, and that policy is not changed in this slice. Making the tutor's tools refuse `~/.learningharness` is slice 2's work (ticket 16); the survey (§4) found that today one folder cannot be both readable by the builder and refused to the tutor through the same policy object, which is why the builder does not use it.

## Units

A **unit** is the smallest piece of a source that the "nothing is silently dropped" check counts:

- a text file (Markdown, code, plain text), and
- one top-level entry of a PDF's own contents list. A PDF with no contents list is cut into blocks of 20 pages.

Step 1 lists every unit with its size, and for text files every heading with its line range (headings inside code fences do not count). This list is made by code, with no model.

## The stages

**Outline pass** (Course planning model). It is given the goal, the unit list, each file's headings, each PDF's contents list, and any file that is itself a contents list (a README) in full. It is not given the body of the material. It can read any part of the archive, search the web and open pages. Every page it opens is saved in `archive/web`. It returns one plan:

1. the level description and the milestones below the target, each sentence with its references and the kind of each reference (a body that sets or assesses the level; an established book or course by a named author);
2. the backbone source;
3. which top-level parts are in scope and which are left out, with reasons;
4. topics the backbone names but has nothing written about, and what was found for each;
5. outside pages it wants to use for those topics (fetched only after approval);
6. which milestone the material reaches;
7. the chapters: the pieces of work for the next stage, each a list of units that fits in one run (at most about 100,000 tokens of material, counted by the app).

The app adds the cost estimate: the size of everything in scope, priced for the chosen models, plus a stated allowance for the builder's own output and the checks. It is arithmetic and says so.

**The stop file.** One section per proposal, each ending with a line the owner fills in: `Answer: ok` or `Answer: <a correction in their own words>`. The command refuses to continue while any answer is empty. With corrections, the planning model is given the plan and the corrections, revises, and the file is written again with the changed parts marked. The app checks, before writing the file, that every sentence of the level description has a reference to a page that was opened and saved; a sentence without one is shown as "the builder's own judgement" and needs its own approval (ticket 17, answer 9).

**Chapter agents** (Course chapters model), one at a time. Each is given the goal, the approved level description and milestones, and its chapter's material in full with line numbers and page numbers. It returns lessons and the units it leaves out with reasons. A lesson has: a title; a one-sentence goal; its outcomes, each marked as the source's or the builder's own; references (file and lines, PDF and pages, or web page and heading); the lowest milestone that needs it, marked as the source's or the builder's own; the line on what good looks like, with the sentence of the level description it applies; and a lab description (build, measure, which outcomes it shows, where it comes from) or the reason there is none.

**Reference check** (code). Every reference must point at a file in the archive and at lines or pages that exist and hold text. A lesson with a bad reference goes back to the chapter agent with the problem named.

**Checker** (Course checker model, no tools), one call per lesson. It is given the lesson and the text its references point at. It says, for each outcome, whether that text teaches it, and whether the lab would show the outcomes it names. A rejected lesson goes back to the chapter agent with the checker's reason, at most twice; after that it is kept and marked "failed check" with the reason (ticket 10, answer 7).

**Joining pass** (Course planning model). It is given every lesson's title, goal, outcomes and milestone. It removes repeats, attaches matching material from the other sources, sets what each lesson builds on, links labs that continue one another, and moves a lesson only when it builds on one listed later, marking the move as its own (ticket 07, answer 7).

**Final checks** (code): every reference resolves; every unit in scope is in a lesson or on the left-out list; every sentence of the level description has a reference to an opened page or an approval as the builder's own.

## Resume, stopping and failure

- `build.json` is saved after the outline pass, after each approval round, after each chapter and after the joining pass. Running the command again continues from the last saved point.
- A chapter that fails after the app's three automatic retries stops the build. The command prints the reason and the three choices: run again to try again, `--skip-chapter <n>`, or `--end` to finish with what is built (ticket 10).
- `--chapter <n>` builds one chapter only. It is for trying a chapter before a full build.

## Models

- Three choices: Course planning, Course chapters, Course checker. The command refuses a checker that is the same model as the chapters model (ticket 10; the owner did not reply to this, so it is the coordinator's rule).
- Steps 1 to 3 take them from command options (`--planning`, `--chapters`, `--checker`, each `provider/model:thinking`), the way `just live-drive start` takes a model today. Step 4 adds the three choices to `models.json` and the backend's settings, so the app keeps them when it saves; the Settings screen rows come with slice 5. This order keeps the settings code free while the Claude Code provider is being added in another branch.
- Starting choices for the trials: planning and chapters `openai/gpt-6.1-sol` (high), checker `mistral/deepseek-v4-1-flash-1017`. Claude through the Claude Code provider is added to the one-chapter trial in step 3 once that provider is merged, and the owner compares the same chapter built by each.
- The course records which model built each chapter.

## What the course page shows

Lessons by milestone in the order of the recommended path, each with its outcomes, references, the line on what good looks like with the sentence it applies, what it builds on, and its lab description or the reason there is none. Anything that is the builder's own is marked. Then: what was left out and why, lessons moved out of the source's order, gaps found after the stop, lessons that failed the check with the reason, chapters not built, which model built each chapter, and the actual cost and time beside the estimate. Also the number of lessons and the number of outcomes in each.

## The review page

Ten lessons picked at random, at least three from each milestone (all of a milestone's lessons if it has fewer than three), each shown beside the text its references point at, with the four questions from ticket 16 answer 5 and a place to answer. Then every lesson that failed the check. The seed of the random pick is printed so the same ten can be shown again.

## Tests

Offline, with scripted model replies (`faux`, survey §8), a small fixture folder of Markdown files, an existing PDF fixture, and a temporary learning folder: the copy and its skip rules; reuse of a file already stored; the unit list; the stop file written, answered, refused while unanswered, and revised; a bad reference sent back; a rejected lesson retried twice and then kept and marked; save and resume after each point; a failed chapter and the three choices; the three final checks each failing on a prepared fault; the pick of ten. No test opens the web or starts a real model.

Offline tests show the plumbing works. They do not show the course is any good; steps 2, 3 and 4 on the real source do that.

## What this slice does not do

- No app screens, no links as sources, no build without sources (ticket 16).
- It does not move saved lessons or the app's stored PDF text, and does not change what the tutor can read. Slice 2.
- It does not change the tutor, its prompts or its tools, so nothing is recorded under `docs/spec.md` §11 yet. Fixing a lesson's outcomes at build time and writing a level description become changes to the copied method when slice 2 hands them to the tutor (tickets 06 and 17).

## Known facts about the first source

From the survey (§9): the roadmap folder has 46 topic files, a README, 3 Python files and 2 books (269 and 613 pages), about 84,000 words of text besides the books. Ten of its fifteen domains have no files at all, the README links one file that does not exist, and four topic files are linked from nowhere. So the first stop file should show a long list under "topics the backbone names but has nothing written about". The goal is system design, so most of the folder (Agentic AI is 45% of its text) should be proposed as out of scope.

## Not decided or not checked

- Whether the low-level PDF text store can be used on an archive file without the tutor's access policy. If not, the page text is read from `text.json` directly.
- How long reading a 613-page book takes, and what a build costs. Step 2's estimate and step 4's actual numbers answer this.
- Whether the planning model can find and open a published description of "senior" for system design interviews. Step 2 answers this.
- The limit of about 100,000 tokens of material per chapter is the coordinator's number, from the size one run holds today (ticket 04).
- Cost for a model billed to a plan (ChatGPT sign-in, Claude Code) is shown at list price and labelled as not a charge.
