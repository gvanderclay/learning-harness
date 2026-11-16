# Course builder: archive, outline and one chapter

`just build-course GOAL SOURCE...` copies local sources, inventories units, then
runs an outline pass and writes `courses/<course>/stop.md`. Read the stop and
edit only its Answer lines: ok or a correction. Run without `--chapter` again
to revise or save approval. Then build one chapter:

```sh
just build-course GOAL SOURCE... --chapter 1
just build-course GOAL SOURCE... --chapter 1 --again
```

The plan must already be approved, with every answer ok. Chapter numbers are
1-based and refer to the approved stop's chapter list. A finished chapter does
no more model work unless `--again` is supplied. The command restores its readable
page and build index from the finished JSON if publication was interrupted.
`--again` replaces that chapter's files; earlier call accounting and transcripts
remain. There is no all-chapters build, joining pass or final course page yet.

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

PDF pages flagged with `image_count > 0` are rendered by the existing native
renderer at 100 DPI. Labelled PNGs accompany the numbered page text for models
whose catalogue input includes images; the Claude Code adapter carries base64
images too. Each image is at most 2 MiB, with at most 32 per request (or a lower
catalogue limit); over-limit pages retain text only. Each check gets only images
of pages that lesson references. The page lists writer/checker coverage and every
omission, including text-only models. There is no OCR or provider workaround;
the trial DeepSeek checker is text-only, so table-dependent outcomes may still
be rejected even when the writer saw the table.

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
