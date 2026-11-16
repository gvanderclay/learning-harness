# Course builder: archive, approve, build and review

`just build-course GOAL SOURCE...` copies local sources, inventories units, then
runs an outline pass and writes `courses/<course>/stop.md`. Read the stop and
edit only its Answer lines: ok or a correction. Run without `--chapter` again
to revise or save approval and build every unfinished chapter, one at a time.
The same command resumes from the first unfinished chapter. To try just one:

```sh
just build-course GOAL SOURCE... --chapter 1
just build-course GOAL SOURCE... --chapter 1 --again
```

The plan must already be approved, with every answer ok. Chapter numbers are
1-based and refer to the approved stop's chapter list. A finished chapter does
no more model work unless `--again` is supplied. The command restores its readable
page and build index from the finished JSON if publication was interrupted.
`--again` replaces that chapter's files; earlier call accounting and transcripts
remain. See “Finishing and review” below for all-chapters resume, joining and publication.

## Storage and models

- Default storage: `~/.learningharness`. Set `LH_LEARNING_DIR` for a separate
  trial. Relative sources and storage paths use the directory you invoked just
  from, not the repository root.
- A non-empty storage folder without `.course-builder-root` refuses without
  writes or permission changes. New/empty roots are marked and made private.
  Marked builder folders retain permission repair.
- Sources cannot contain or be inside storage. Hidden files/folders, imported
  tutor litter/sensitive paths and credential-shaped names are skipped.
  Private-key/credential forms are not ordinary titles such as auth.md or
  secrets-management.md; Keynote .key files are copied. There is no content-secret
  scanner. Files over 128 MiB, unreadable files and vanished entries are skipped
  with reasons, listed at the end of the stop.
- Resume preserves the saved source copy; changes on disk are reported, not
  imported. Invalid unrelated course folders warn and are skipped.
- `--planning`, `--chapters`, `--checker` take `provider/model:thinking`.
  Choices are saved; omitted flags retain them. An explicit change reprices the
  stop before a new chapter run. The checker must differ from chapters and have
  a catalogue price. Only the selected stage resolves runtime credentials.
  Defaults: planning `openai/gpt-6.1-sol:high`, chapters `claude-code/opus:high`,
  checker `openai/gpt-6.1-sol:high`. These are command/build.json choices only;
  models.json/backend Settings integration is deferred to the screen-building slice.
- Claude Code chapters/planning are accepted without a catalogue price. Every
  displayed cost says “no list price; billed through your Claude Code plan”.
  Estimate totals leave those rows out and say they are partial. Calls retain
  raw provider usage (whose CLI costs are placeholders) and an authoritative
  `listPrice: null`; no rate is invented. Other calls save a numeric list price.
- `just build-course status <course>` reads state without inference.
- Cost estimates scale measured writer/checker token, call and elapsed-time ratios
  from three chapter trials (the matching writer subset when available; decision
  §65), plus a separate unmeasured joining allowance. They are arithmetic, not a prediction or spending limit. Input
  includes cache-read/write tokens priced with no cache discount. A plan-billed
  model's list-price equivalent is not an additional charge.
- A change to arithmetic reopens only cost approval, even for an already-approved
  plan, without inference. Other answers and the prior stop revision are retained.
  Reapprove the new cost, then run without `--chapter` to save approval.

PDF units follow sorted top-level destinations, merging same-page titles.
Ranges over 50,000 estimated tokens recursively use children, retain short parent
openings and carry parent titles. Childless ranges over the 100,000 chapter limit
become 20-page blocks; no usable outline also means 20-page blocks. Text files
remain indivisible. Chapters use one book or files from one source, never a PDF
mixed with another book/text; matching material belongs to the later joining pass.

## Chapter writing and checks

The chapter agent receives the approved goal/level/milestones and its complete
material, numbered by physical PDF page or text-file line. It has only a final
submission tool, not web, reads or shell. A lesson has its goal, outcomes,
references, lowest milestone, an application of that milestone's description
(or no line when the milestone has no description), and a lab description or
a reason there is no lab. Titles/goals/outcomes, milestone assignments and labs
carry source/builder origin. Lab continuations name earlier labs in this chapter;
the joining pass will handle cross-chapter links.

Reusable reference types/checks live in `src/references.ts`. Chapter validation
restricts them to that chapter's delivered pages/lines, checks the archived text,
rejects empty-only spans, and requires each unit to be referenced or explicitly
left out with a reason. This counts units, not every paragraph. Web-reference
shapes remain supported in the shared type, but this step refuses them as chapter
teaching material: approved outside pages are not fetched or assigned yet.
The outline's initial excerpts and inventory remain bounded separately.

A web reference names a heading copied from the saved page. The one heading rule
in `src/references.ts` is used both when the plan is finished and by the final
check: the page must have been opened and saved in this build, including an
earlier approval round, and its saved text must contain that heading. A heading
that does not resolve returns the plan to the planning model through the usual
problem list, naming the page, the heading and the headings the page does have
(20 at most, then how many were left off). The final check is not relaxed.

PDF pages flagged with `image_count > 0` are rendered by the existing native
renderer at 100 DPI. Labelled PNGs accompany the numbered page text for models
whose catalogue input includes images; the Claude Code adapter carries base64
images too. Each image is at most 2 MiB, with at most 32 per request (or a lower
catalogue limit); over-limit pages retain text only. Each check gets only images
of pages that lesson references. The page lists writer/checker coverage and every
omission, including text-only models. There is no OCR or provider workaround;
a text-only checker may reject table-dependent outcomes even when the writer
saw the table. If planned PDF chapters have images and the selected checker is
text-only, the stop cost section and command line say so without refusing.
The default checker now supports images; the earlier DeepSeek trials saw none.

A no-tools checker sees each lesson and exactly its reference text and eligible
page images. It judges each outcome and the lab's named outcomes, not learner
attainment. Checks run four at a time; abort or a failed call cancels in-flight
siblings and waits for their accounting. Each round collects all rejected lessons
into one writer request for numbered replacements; accepted lessons stay fixed.
At most two such semantic repair rounds run, rechecking only replacements.
A third rejection is kept
as **failed check**, with the reason. Initial chapter submissions and replacements
each allow two code/schema repairs; a malformed checker reply allows one
structural repair, like the existing verifier. Exhaustion/provider failure saves
calls and the transcript but no finished chapter; rerun to try that chapter
again. Existing three transient provider retries still apply.

`chapters/<n>.json` is version 1, saved atomically after the readable
`chapters/<n>.md`. JSON is the finished-chapter commit point. The page shows all
lessons, an origin key with only source exceptions marked, numbered lab outcomes,
readable references, failed checks, omissions, models, calls, tokens, cost and
elapsed time. `build.json` records every call and the
finished chapter index. `chapter-<n>-<run>.json` keeps the agent conversation
and each checker packet/reply, including failures.

Source data uses labelled JSON escaping and random run delimiters. The outline
has guarded public web tools; source text can still influence queries/addresses
sent to web services (decision §64). Chapter/checker stages have no outbound
tools. No tutor prompt, access policy or session behavior is changed.

## Finishing and review

A failed chapter stops with its reason and three choices: run again,
`--skip-chapter <n>`, or `--end` to finish with what is built. Ctrl-C preserves
finished chapters, accounting and the interrupted transcript; that unfinished
chapter restarts, not its partial draft. A skipped chapter is not built on resume.
`--chapter <n>` can explicitly build it later and removes the skip. `--end` is
sticky: subsequent all-chapters runs republish the partial course rather than
silently spending on the remaining chapters. Explicit single-chapter runs can
still add material, invalidating the joining fingerprint.

After the last chapter or `--end`, the planning model joins the finished lessons.
Code applies ID-only operations: same-milestone repeats need a mapping for every
removed outcome to a kept outcome; all original references are retained or copied
to the kept lesson, and no outcome wording can be changed. A lesson with any
uncovered outcome stays. Matching material can also be attached without removal.
Dependency/lab hints, attachments, repeats and justified moves are the builder’s
own. Earlier checked support stays intact; extra supporting material is the
joining model’s judgment, not a fresh semantic verdict. Failed donor checks stay
visible when material is attached; a failed-check lesson cannot be removed as a repeat.

Unmatched extra lessons retain approved source parts after the backbone parts;
matching extras can go in a backbone part. Moves must preserve milestone/part
grouping and follow a later prerequisite in the same milestone. One complete
joining packet goes to the planning model: when its estimated tokens (UTF-8 bytes
/ 4) exceed that model's context window less its largest reply, joining refuses
rather than truncating or chunking. Two repairs are allowed. Joining is saved with a fingerprint of the
plan, finished chapter records, skips and end state; resume reuses it.

`course.json` and `course.md` are published after three code checks: references
resolve to archived text, in-scope units are taught or explicitly left out, and
level sentences have opened/saved support or exact separate own-judgment approval.
A failure is named on the page and returns a nonzero exit after publication.
Unbuilt units are explicitly left out with the skip/end reason, not reported as
covered. Pages show the milestone path, lesson details in the chapter-page
format, omissions, moves, post-stop gaps, failed checks, unbuilt chapters, chapter
models, cost/time beside the estimate, and counts. Every reference on a course or
review page is printed by the one label function in `src/chapter-page.ts`, so a
web reference shows its heading wherever it appears. The left-out list prints each
distinct reason once, marked as the builder's own, with every unit it covers
beneath it; a unit whose title is its own path is named once. JSON retains the
source, chapter/checker and accounting records too.

```sh
just build-course review <course>
just build-course review <course> --seed repeatable-seed
```

Review uses no model: ten distinct randomly selected lessons, at least three per
milestone (all when fewer), exact numbered reference text and four answer spaces;
then every failed-check lesson, including repeats of selected failures. The seed
is printed. A course with fewer than ten shows all lessons. If the per-milestone
minimum itself exceeds ten, review refuses with that conflict rather than
silently violating either rule.
