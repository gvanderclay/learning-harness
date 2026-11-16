# Course builder: archive and outline

`just build-course GOAL SOURCE...` copies local sources, inventories units, then
runs an outline pass and writes `courses/<course>/stop.md`. Read the stop and
edit only its Answer lines: ok or a correction. Run the command again to revise
or approve. Chapter/lesson writing is not built yet.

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
  stop. The checker must differ from chapters.
- `just build-course status <course>` reads state without inference.
- Only the outline and corrections spend model tokens in this step. Cost is
  arithmetic using chapter-assigned units and explicit output/repair allowances.
  A plan-billed model's list-price equivalent is not an additional charge.

PDF units follow sorted top-level destinations, merging same-page titles.
Ranges over 50,000 estimated tokens recursively use children, retain short parent
openings and carry parent titles. Childless ranges over the 100,000 chapter limit
become 20-page blocks; no usable outline also means 20-page blocks. Text files
remain indivisible. Chapters use one book or files from one source, never a PDF
mixed with another book/text; matching material belongs to the later joining pass.

Reusable reference types/checks live in `src/references.ts`: PDF pages, text
lines, or web address/heading. Local ranges must exist and have been delivered
to the model in this build, including previous rounds. This is not semantic
support verification. The initial contents excerpts have per-file/total caps,
and an inventory too large for the named packet limit refuses before inference.

The model has archive reads and guarded public web tools, not shell/write tools.
JSON-escaped source data uses random run delimiters. Source text can still
influence queries/addresses sent to web services; decision §64 records this risk.
No tutor prompt, access policy or session behavior is changed.
