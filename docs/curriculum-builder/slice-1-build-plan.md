# Slice 1 build plan: a course you can read

Written 17 November 2026 by the coordinator. It turns slice 1 of [How the build is split into slices](tickets/16-how-the-build-is-split-into-slices.md) into steps that can each be run and looked at. The decisions it relies on are in tickets 06, 07, 08, 10, 14, 17 and 18. The code facts come from a read-only survey of the repository (`.scratch/reports/slice-1-code-survey.md` in the main checkout, 17 November); where this plan says "survey", that file gives the file and line.

Steps 1–2 have been run and the owner accepted the real stop file. Step 3 implements one-chapter writing/checking; its first evidence is in `.scratch/reports/course-builder-step-3.md` in the chapter worktree. The follow-up batching, image delivery, page cleanup and measured estimate are recorded in decision §65 and `.scratch/reports/course-builder-step-3b.md` in the chapter-2 worktree. Step 4 now implements all-chapter resume, joining, final checks and course/review publication (decision §66). Its bounded real trial and unchecked acceptance criteria are in `.scratch/reports/course-builder-step-4.md` in the full-build worktree. Everything marked **coordinator's choice** was not put to the owner and is easy to change.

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
| 4 | Every chapter with resume, the joining pass, the three checks, the course page, the review page | The full build, after the owner approves it at the stop | **The evaluator answers the ten** (decision §70; the owner is not asked to judge lessons) |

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
    chapters/<n>.md               the readable chapter trial, including models, usage, cost and time
    chapter-<n>-<run>.json         agent transcript and each checker packet/reply, including failure
    course.json                   the finished course
    course.md                     the course page
    review.md                     the review page
```

- `LH_LEARNING_DIR` replaces `~/.learningharness` for tests and trial runs.
- Every file is written by writing a temporary file and renaming it, and carries a version number that is checked on load (the pattern in `packages/record/src/store.ts`, survey §7).
- Skipped when copying: `.env` files, credential-shaped names, every hidden file and folder (including `.git`), and the operating-system and vendor litter the tutor's tools already skip (survey §4). The stop file lists skips by reason. Files over 128 MiB, unreadable files and files that disappear are skipped with reasons; hashes and copies use streams. Ordinary security topic titles and Keynote `.key` decks are not credential names.
- A file whose sha256 is already in `archive/files` is not copied again. A PDF whose page text is already in the app's own store is not read again: its `text.json` is copied.
- The builder reads **only** the archive, with plain file reads inside its own package. It does not go through the tutor's allowed-folders policy, and that policy is not changed in this slice. Making the tutor's tools refuse `~/.learningharness` is slice 2's work (ticket 16); the survey (§4) found that today one folder cannot be both readable by the builder and refused to the tutor through the same policy object, which is why the builder does not use it.

## Units

A **unit** is the smallest piece of a source that the "nothing is silently dropped" check counts:

- a text file (Markdown, code, plain text), and
- a PDF contents-list range, using the following **coordinator's choice** after the first outline trial:
  1. Take top-level entries with usable pages in page order. Entries starting on the same page become one unit, with titles joined by " / ". Pages before the first entry are "Front matter".
  2. Replace a range over **50,000 estimated tokens** with its child entries, recursively by the same rule. Pages between a parent's start and its first child's start remain a unit under the parent's title.
  3. A childless range still over the **100,000-token chapter limit** becomes 20-page blocks titled "<entry title>, pages a-b".
  4. With no usable top-level contents list, use 20-page blocks.
  Split titles carry their parents, for example "Part II. Distributed Data: Chapter 5. Replication". The first trial's duplicate last-page destinations had incorrectly discarded an entire book's outline; its large Parts also needed splitting into chapters, not page-number matching against another book.

Step 1 lists every unit with its size, and for text files every heading with its line range (headings inside code fences do not count). This list is made by code, with no model.

## The stages

**Outline pass** (Course planning model). It is given the goal, the unit list, each file's headings, each PDF's contents list, and bounded excerpts of files that are themselves contents lists (READMEs). The initial request includes at most 24,000 characters per contents file and 96,000 total, on whole lines; omitted text is labelled and remains available through the read tool. The inventory packet has a 512,000-byte ceiling and refuses before inference if it cannot fit. It is not given the body of the material. It can read any part of the archive, search the web and open pages. Every page it opens is saved in `archive/web`. It returns one plan:

1. the level description and the milestones below the target, each sentence with its references and the kind of each reference (a body that sets or assesses the level; an established book or course by a named author);
2. the backbone source;
3. which top-level parts are in scope and which are left out, with reasons;
4. topics the backbone names but has nothing written about, and what was found for each;
5. outside pages it wants to use for those topics (fetched only after approval);
6. which milestone the material reaches;
7. the chapters: pieces of work for the lesson-writing stage, not lessons. Each holds units of one book only, or one group of files from the same source, in that source's order; the backbone's chapters precede each other source's chapters. Matching material across sources belongs to the later joining pass. Titles carry no numbers (the app numbers them). Each fits in one run (at most about 100,000 tokens of material, counted by the app).

The app adds the cost estimate: chapter-assigned material scaled by the measured writer/checker input/output and call/time ratios of three trials, priced for the chosen models with no cache discount, plus a separate unmeasured joining allowance. The stop names the trial models and warns that these few chapters are not a prediction. Unpriced rows stay partial. Changed arithmetic clears only cost approval, including on an already-approved plan, before any inference (decision §65).

**The stop file.** One section per proposal, each ending with a line the owner fills in: `Answer: ok` or `Answer: <a correction in their own words>`. The command refuses to continue while any answer is empty. With corrections, the planning model is given the plan and the corrections, revises, and explains what changed or why not for every corrected section. The file shows "Your correction" and "What changed" there. Every corrected answer is cleared even when its proposal stays unchanged; changed proposals also clear their answers. Search/read records and skipped files are information-only sections outside all answered sections. The app checks, before writing the file, that every sentence of the level description has a reference to a page that was opened and saved; a sentence without one is shown as "the builder's own judgement" and needs its own approval (ticket 17, answer 9).

**Chapter agents** (Course chapters model), one at a time. Each is given the goal, the approved level description and milestones, and its chapter's material in full with line numbers and page numbers. It returns lessons and the units it leaves out with reasons. A lesson has: a title; a one-sentence goal; its outcomes, each marked as the source's or the builder's own; references (file and lines, PDF and pages, or web page and heading); the lowest milestone that needs it, marked as the source's or the builder's own; the line on what good looks like, with the sentence of the level description it applies; and a lab description (build, measure, which outcomes it shows, where it comes from) or the reason there is none.

**Reference check** (code). Every reference must point at a file in the archive and at lines or pages that exist, hold text and lie wholly inside this chapter's delivered material. Blank lines within a nonempty span are allowed. Every chapter unit must be referenced by a lesson or left out with a reason. A lesson with a bad reference or missing accounting goes back to the chapter agent with the problem named.

**Checker** (Course checker model, no tools), one call per lesson, four in flight at a time. It is given the lesson and the text its references point at, plus eligible images of those pages. It says, for each outcome, whether that material teaches it, and whether the lab would show the outcomes it names. All rejected lessons go back together in one writer request for numbered replacements, at most two rounds; only replacements are rechecked. After that a rejection is kept and marked "failed check" with the reason (ticket 10, answer 7). A failed call or external abort cancels siblings and settles accounting before returning.

**Figures and tables — coordinator's choice (decision §65).** Each PDF page flagged by stored `image_count > 0` uses the existing native renderer at 100 DPI; each PNG is bounded to 2 MiB and each request to 32 images or a lower catalogue limit. Writer images accompany labelled numbered-page material; checker images are restricted to referenced pages. Text-only models and over-limit pages retain text only, with exact omitted pages and reasons shown in the chapter page. No provider workaround or new OCR is introduced. GPT and Claude Code writers received images; the assigned DeepSeek checker's catalogue is text-only, so it still cannot verify table-only content. Repairs remove/change unsupported claims rather than adding defensive prose. Origin is explained once with only source exceptions marked; lab "Shows" lists outcome numbers.

**Joining pass** (Course planning model). It is given every lesson’s title, goal, outcomes, milestone, chapter, source, references and lab. One complete final tool call returns only ID-based decisions; code applies them without rewriting outcomes or inventing references. A repeat requires every removed outcome mapped to a kept outcome at the same milestone; otherwise the lesson stays. All removed references attach to the kept lesson. Additional matching material can attach while the donor stays. The pass sets builds-on and cross-chapter lab links and justified moves, all marked the builder’s own. Kept original support is never replaced; failed donor checks remain visible. Every removal and move has a reason. Two code/schema repairs, then refusal. The complete packet has a 320,000-byte UTF-8 limit and refuses before inference if larger; there is no truncation or chunked joining. Approved backbone-file scope parts lead; unmatched extra lessons retain their own approved source parts. Moves must preserve milestone/part grouping and follow a later prerequisite in the same milestone. Decision §66 records these worker choices.

**Final checks** (code): every reference resolves; every unit in scope is in a lesson or on the left-out list; every sentence of the level description has a reference to an opened page or an approval as the builder's own.

## Resume, stopping and failure

- `build.json` is saved after the outline pass, after each approval round, after each chapter and after the joining pass. Running the command again continues from the last saved point.
- A chapter that fails after the app's three automatic retries stops the build. The command prints the reason and the three choices: run again to try again, `--skip-chapter <n>`, or `--end` to finish with what is built (ticket 10).
- `--chapter <n>` builds one chapter only, after a run without that flag saved approval. It refuses an unapproved plan or a nonexistent chapter. A finished chapter does no more inference unless `--again` is supplied.
- Step-3 publication uses atomic Markdown first, version-1 JSON as the completion point, then a build index. Repeating repairs missing readable output/index from finished JSON without inference. Rebuilds retain older calls/transcripts.
- An approved command without `--chapter` now builds each unfinished chapter with the same chapter runner. A failure or Ctrl-C retains finished chapters and restarts only the unfinished chapter on resume. `--skip-chapter <n>` records a skip and continues. `--end` is sticky: the unbuilt chapters and their units are explicitly left out with the end reason; reruns reuse joining and republish, not silently resume spending. Explicit `--chapter` can add material later and invalidate joining. Two schema/code repairs remain separate from two semantic lesson repairs; a malformed checker response has one structural repair.
- Joining is saved in build.json with an input fingerprint before course publication. Resume repairs course.md/course.json without repeating a matching joining result. Final-check failures still write both pages and return nonzero.

## Models

- Three choices: Course planning, Course chapters, Course checker. The command refuses a checker that is the same model as the chapters model (ticket 10; the owner did not reply to this, so it is the coordinator's rule).
- All command stages take them from `--planning`, `--chapters`, `--checker` (`provider/model:thinking`), saved in build.json. The owner explicitly deferred models.json/backend integration and Settings rows to the screen-building slice; step 4 adds no settings keys.
- Defaults now: planning `openai/gpt-6.1-sol:high`, chapters `claude-code/opus:high`, checker `openai/gpt-6.1-sol:high`. The owner’s follow-up trials showed both selected models received 28/28 page images and retained table-dependent content, while the earlier text-only checker saw 0/28. A text-only checker on a plan with PDF images prints a nonblocking notice in the stop cost section and command line. Measured estimate calibration remains the earlier sample and says the changed checker is unmeasured.
- The course records which model built each chapter.

## What the course page shows

Lessons by milestone in the order of the recommended path, each with its outcomes, references, the line on what good looks like with the sentence it applies, what it builds on, and its lab description or the reason there is none. Anything that is the builder's own is marked. Then: what was left out and why, lessons moved out of the source's order, gaps found after the stop, lessons that failed the check with the reason, chapters not built, which model built each chapter, and the actual cost and time beside the estimate. Also the number of lessons and the number of outcomes in each.

## The review page

Ten lessons picked at random, at least three from each milestone (all of a milestone's lessons if it has fewer than three), each shown beside the text its references point at, with the four questions from ticket 16 answer 5 and a place to answer. Then every lesson that failed the check. The seed of the random pick is printed so the same ten can be shown again with `--seed <seed>`. There is no model call. If the whole course has fewer than ten lessons all are shown; if the milestone minima alone require more than ten, the command names the impossible constraint and refuses rather than silently dropping a milestone.

## Tests

Offline, with scripted model replies (`faux`, survey §8), a small fixture folder of Markdown files, an existing PDF fixture, and a temporary learning folder: the copy and its skip rules; reuse of a file already stored; the unit list; the stop file written, answered, refused while unanswered, and revised; a bad reference sent back; a rejected lesson retried twice and then kept and marked; save and resume after each point, including saved joining and interrupted page publication; a failed chapter and the three choices; skip/end accounting; joining applied, repaired and refused for missing lesson accounting or rewritten outcomes; earlier dependency/lab links and justified moves; over-limit joining refusal; the three final checks each failing on a prepared fault and written before nonzero exit; the fixed-seed pick of ten with per-milestone minima and failed lessons; text-only checker notice. No test opens the web or starts a real model.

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
- Cost for a model billed to a plan is shown at catalogue list price when available and labelled as not an extra charge. Coordinator's choice for step 3: Claude Code has no catalogue price, so its tokens remain but cost is unknown, with “no list price; billed through your Claude Code plan”. Estimates and actual totals leave unpriced rows/calls out and explicitly say partial; no rate is invented. The checker stays priced.
