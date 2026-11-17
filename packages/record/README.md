# record

The root public API owns v2 learning records, explicit phase/handoff facts,
receipt replay, save-time question validation, repair, contained course reads and
atomic file storage. Records retain their identity and neutral storage path after
optional lab use. Version 1 records are unsupported, never migrated or rewritten;
the retired per-lab sessions namespace is not traversed. The lab catalog exposes
only IDs and contained specs, not historical records.

`openStore(labsDirectory, learningDirectory)` requires an existing admitted learning
folder. Its kernel lease locks that folder, not labs. Typed-goal/practice records
live at `<learning>/lessons/<session>.json` (0600), and the unchanged Review
aggregate at `<learning>/review/progress.json`. Lookup, validation and deletion
retain each record's canonical owning path; only top-level `lessons/` is registered
now. `<labs>/.learning-harness` is neither read nor written and old records are
not listed or opened by ID. There is no migration.

## Copied plan substrate

`src/mermaid-plan.ts` and `src/plan-tree.ts` copy LearnHarness
`src/agent/tools/mermaid-plan.ts` and `src/core/plan-tree.ts` at
`713377f366771e3e4730e6acd1bc290e0ebc6d6e` (AGPL-3.0).
Full original sources are retained under `test/fixtures/`; the parity test
executes their type-stripped versions and compares parser/DAG results.
Adaptations are type imports, local formatting/lint-safe syntax, and removal
of the unused upstream `edgeKey` helper. No size ceiling or progress ledger
has been added. `PlanTree.version` stays 1 per rewritten tree; transcript
occurrences distinguish saved revisions.

`planFromMermaid` returns a validated result. The caller saves it as the
matching `plan_init` tool result. `savedPlans`, `RecordView.plans` and
`currentPlan` derive maps from successful results; a dangling call alone is
not a map. Teacher question tags validate against the saved prefix before
their assistant message, never retroactively against a newer map.

`learningPhase(entries)` copies the sequential native LearnHarness fold:
probe until the durable conclusion; plan until the first raw nonempty
nodeId-tagged quiz/explain call after it; teach thereafter (including a failed
or aborted tagged call). Discovery and session projection share this fold.

## Handoff

Settlement creates a durable pending intent for new learning. Only a successful
still-running prober may consume its automatic intent via `teacher-handoff`;
consumption and the fresh unfinished ticket are atomic. Internal tickets choose an
unused deterministic suffix and stay reserved against later learner command IDs.
Opening only repairs:
it disables automatic delivery and restores explicit continuation. A consumed
ticket interrupted before its first request is never automatically replayed.
Explicit learner input consumes a pending intent through the normal receipt
lane. Same-current-turn complete settlement can be amended to aborted/failed
when cancellation arrives during its fsync; an older turn cannot be rewritten.

## Answer-evidence conclusion policy

New source-grounded choice learning additionally stamps
`probeConclusionPolicy: {kind:"answer-evidence",version:1}`. Absence preserves
the original conclusion contract, including already-open source-grounded sessions;
recall is unstamped. No migration/backfill occurs. Successful stamped
`ProbeConcluded.completion` is optional private record state outside the public
assessment: canonical brief/revision, strand-to-criterion rows, canonical saved
question occurrence IDs for floor/ceiling, verified boolean outcomes, omissions,
unmeasured/superseded limits and (for partial) the canonical approval occurrence.
Omitted and superseded limits have a canonical human `label` copied only from
the criterion ability. Public limitation prose uses that label, never a private
criterion ID, expectation, evidence/quote or answer key. Ability text is not
semantically filtered and may itself hint at the skill or answer being tested.

`conclusionEvidence` is the shared pure validator for execution, append and
stamped saved-prefix invariants. It consumes admitted diagnostic answers and
their exact publication receipts, not confidence or an answer count. Whole-batch
preparation mutation refuses. The server-built `probe_finish_choice` ask binds
an immutable limit set. The server resolves its latest exact saved Begin teaching
selection; authoring may omit or mistype `partialChoice`, while the saved success
always names the actual canonical approval occurrence. Approval binds the current
brief/revision, strand names/criterion mapping, missing sides and omitted/superseded
criteria (including reasons/labels), not assessment prose or which valid saved
answers demonstrate a measured side. All cited evidence is independently checked.
A newer pending card, Continue/Pause, invalid answer or changed limits blocks finishing;
refusals identify that state or list approved/requested differences. Begin teaching
returns an explicit instruction to call `probe_done` now with the same completion. Pause
saves no conclusion/handoff and starts no automatic tutor run. Compaction
rebuilds evidence and approvals from the full record. Historical successful
results remain authoritative without running this new check.

## Source-grounded probe policy

New learning is stamped at creation with an immutable private
`probePolicy: {kind:"source-grounded", version:1}`; an absent stamp is the
historical v2 policy, not a record to migrate. New-policy probes save
`probe_prepare` briefs/gap reports/reopened targets, `probe_question_check`
receipts and canonical evidence as ordinary tool results. One pure
`admitSourceGrounded` predicate is shared by append, repair and invariants: a
graded `probe`/`recall` call needs an earlier matching unused receipt, cannot
use a same-batch read/prepare/check, cannot cross mode/scope/revision, and a
batch that mutates preparation cannot admit a card. Refused calls save no
question entry or event; only an admitted-but-missing (or saved-but-unadmitted)
card is a storage inconsistency. A new-policy `probe_done` also requires
accepted preparation. Historical records keep the baseline prompt, tools and
pending cards; there is no production old-policy switch.

Text evidence stores canonical path, decoded-text snapshot hash, delivered-body
span and tool identity; PDF evidence stores canonical path, content hash,
page/read metadata and a code-verified quote. Receipts and bindings are saved
atomically with the assistant entry; the teacher request receives the normal
private transcript, including the prober's accepted `probe_prepare` and
`probe_question_check` calls and results, so planning sees the canonical goal,
scope, coverage and evidence. Public history/stream/snapshot projection remains
the privacy boundary and omits draft keys, private criteria and checker packets.
Local text/PDF snapshot authorization is current folder containment at explicit
IO/checker boundaries, not a save-time Settings read or a re-hash of the original.

Course-only archive reads use private `kind: "archive"` evidence with the saved entry ID, independent `aN` handle, target, exact quote and SHA-256 of the delivered numbered result. Matching collapses whitespace on both sides (as for copied lesson material); every other character, including text line prefixes, must match. The checker revalidates that saved entry/hash, not host files or folder grants. Read ranges and the original file hash stay in private tool details; public history exposes only the source-read item. Course web fetches additionally save a builder-format page marked `found` in the learning archive; typed-goal fetches still persist only in the transcript.

Legacy fetched web quote evidence uses `kind: "web"` in the private evidence union, without
a record-version or probe-policy change. It stores the URL, fetch time, exact
quoted span and SHA-256 of the full delivered `details.web.markdown` (UTF-8
encoding). A legacy web quote citation supplies only `handle` and a short exact `quote`:
a sentence or a few, well under the existing 2,000-code-point span bound, not a
whole section. The server finds the first character-equivalent occurrence in
saved markdown and derives half-open UTF-16 markdown-relative `start`/`end`.
Only HTML character references are equivalent: `&lt;`, `&gt;`, `&amp;`, `&quot;`,
`&apos;`, `&nbsp;` and semicolon-terminated decimal/hex numeric references.
Decoding is one pass; unknown/malformed or unusable numeric references stay
literal. Case, whitespace and punctuation are not folded. Matching maps back
to the raw markdown: the saved quote is the raw page substring, and the raw
span still obeys the existing bound. The delivered text and full hash input
are not decoded or rewritten. Optional supplied numbers are ignored:
the quote wins even when they name a different passage. The title/URL wrapper
cannot supply support. Missing, blank, absent and over-length quotes are refused;
an absent quote gets correction instructions, the longest matching prefix count
and a short escaped page preview at divergence when a prefix matches. Prefixes
are diagnostic only; there is no fuzzy or whitespace-normalized acceptance.
The stable identity remains `web:<handle>:<start>-<end>:<snapshotHash>`; URL
and fetch time are metadata, not identity. Fetch time means when Ketch returned,
not origin freshness or cache age. Old saved snapshots work without body
metadata; existing evidence IDs and record bytes are not rewritten. No new page
file is written: the transcript is the snapshot.

Web handles have their own ordinal namespace, `wN`, so inserting web results
never renumbers historical text/PDF `sN` identities. Successful searches join
the `dN` discovery namespace; their snippets may anchor a gap but never support
a criterion. Both fetch and search must already be saved before the citing
assistant batch. Reopening derives the same handles from the full transcript.
Existing evidence variants and unstamped-session admission are unchanged.

No allowed-folder grant applies to web snapshots, and preparing or checking one
does not consult folder settings, re-fetch a page, or rerun DNS/address checks.
Mixed support still checks the grants of every selected local text/PDF source.
This is saved-content identity, not a guarantee of the page's correctness or
freshness. Future checks now see the cited saved page (or explicit heading selection), as described below. See
`docs/spec.md` §§4.2/6.3/11 and `docs/decisions.md` §28 for the approved
limits.

New web references use `{handle:"wN", view:"page"}` or
`{handle:"wN", view:"sections", headings:[{heading:"Caching", occurrence:1}]}`.
The additive private `WebPageEvidence` stores `kind:"web-page"`, saved
`entryId`, `handle`, `url`/`target`, `fetchedAt`, full `snapshotHash`,
`view` and `sections` (heading, 1-based occurrence and raw UTF-16 start/end).
It has no authored quote. Whole-page sections are empty; sections select heading
subtrees. IDs are `web-page:<handle>:<hash>:<JSON span pairs>`; legacy quote IDs
are unchanged. Refs cannot mix a pointer with an authored quote/offset/PDF page.
Only earlier structured successful fetches qualify. New checks widen legacy web
quotes too; saved historical results and old unused exact receipts are untouched.

The pure session resolver uses the full record, deduplicates URL/hash snapshots,
unions overlapping ranges and retains each entry/handle/evidence ID. Packet
support indices name delivered items, not pre-deduplication reference positions.
Local text authoring uses inclusive 1-based file `lineStart`/`lineEnd` within a saved read window; the server derives the exact stored quote/start/end and unchanged identity. Legacy UTF-16 offsets still resolve. PDF support still requires the existing code-verified quote from a read page. The unchanged 32,768 UTF-8 byte bound
includes JSON and labelled/escaped packet framing; oversized checks refuse and
request explicit heading selection, never silently truncate. Marked 18.1.3
document-level heading tokens supply raw offsets (mapped back through CRLF);
fenced code and raw HTML are not sections. Duplicate headings need occurrence;
an oversized heading-free page has no section fallback.

New private check results and accepted receipts carry optional `evidenceView`:
`{version:1, policy:"saved-web-pages-v1", packetHash, packetBytes, sources}`.
Sources record delivered index/kind, evidence IDs, entry/handle identities,
snapshot hash and unioned raw spans. Hash input is the exact framed packet,
excluding the system prompt and structural-repair instruction outside it.
The packet's render policy is versioned; historical manifests are never
reconstructed under new rules, and an absent manifest remains valid.
Public history/snapshots/events/errors do not expose it. This attests delivered
identity, not entailment, source truth or prompt-injection robustness.

Preparation calls accept either `targetRevision` or `expectedRevision`;
missing, conflicting or stale revisions are refused with the current value.
The catalog gives action fields and code-issued references: `bN` briefs, `gN`
gaps, `cN` saved consents and `rN` unused receipts. Preparation/check authoring
accepts `briefId: "current"` or a `bN` handle and explicit replacement through
`predecessor: "current"`, its `bN`, or the existing canonical id. Missing/null
predecessors cannot replace a brief; stale concrete references still refuse.
Handles derive from canonical saved results, without a new stored field or stamp.
`cN` follows its `gN` ordinal, so answering an older gap cannot renumber a consent. Learner anchors accept a catalog `lN` followed by punctuation or space
and an annotation; only the resolved learner identity is saved, not the prose.
Source/discovery handles are not learner anchors.

A consented-unsourced criterion may use `consent: "cN"` (or the consented `gN`
or its canonical gap id) instead of `consentScope`. The server fills the exact
saved scope in the existing canonical criterion shape; old verbatim scopes still
work. This does not infer consent: only the existing fixed-card/answer predicate
can authorize a reference. Errors list saved scopes verbatim with handles, or
state that no consent is saved and only `probe_source_gap` can record it.

`probe_source_gap.gapId` and graded `supportReceipt` stay **exact canonical
strings**, not handles: record admission/consent re-read those raw arguments.
Accepting a formerly refused `gN`/`rN` would change old replay. Their tool results
put the value on a standalone line; refusals offer a current gap or an unused
receipt matching the exact question, otherwise say which prerequisite is missing.
The record admission conditions, parser and repair rules are unchanged. Replay
regressions retain old refused aliases/handles and error text byte-for-byte.

Refusals lead with the specific correction. The generic action-field list is
reserved for malformed input. Exact repeated calls are marked; varied consecutive
refusals that retain the same bad reference/scope also name that repeated field.
Detection uses saved call/result occurrences, not raw call-id matching or a new
counter. It changes new error copy, not saved result text or question admission.

A question check may omit `evidence` to reuse its criterion's canonical accepted
support, or select its 1-based positions, e.g. `evidence: [1, 2]`. These are
call conveniences, not new stored evidence identities or a new record shape.
Full references still work only when they resolve within that criterion's
accepted support. Both the accepted-brief result and later catalogs list the
positions; support refusals list choices and `predecessor: "current"` for
explicitly replacing the brief. Selection never bypasses the six-span checker ceiling or current
local text/PDF folder authorization. Existing per-criterion bounds are unchanged.

## Context layout stamp

A learning session created with the store's `contextLayout: "event-anchored"`
input saves `contextLayout: {kind:"event-anchored", version:1}` at creation.
`Sessions.start` carries that option to every learning-session creation it
makes; a practice session never receives it. The stamp is immutable: an absent
stamp is the historical request layout, and repair, reduce and every command
leave the key as they found it, so an unstamped file never gains one.
`RecordView.contextLayout` projects `"event-anchored"` or `"legacy"`. Nothing
reads the stamp yet; later layout changes apply only to stamped sessions.

## Bounded lab use

`RecordStore.readLab(id)` reuses the catalog's canonical contained-spec loader.
It never selects a lab or writes a record. The `use-lab` durable input contains
only the lab id. Within the record lane, Handle first checks exact receipt replay,
busy/pending state and any prior association. Only a first allowed
attachment reads material. It atomically saves the association, exact raw spec
snapshot, fixed user-role material message, receipt and turn ticket.
A retry after deletion/spec edits returns the saved receipt without rereading;
a second different lab is refused. Reopening never refreshes supplied material.
