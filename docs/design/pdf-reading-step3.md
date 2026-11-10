# PDF step 3: synchronous reader library

Status: implemented in `packages/pdf-reader` on step-2 merge `0a4eb02`.
Offline reader/quote/semantic-fake/native synthetic-image regressions are built;
coordinator review/merge is a separate acceptance step. No tutor AgentTool,
Session/server/record/contract, phase prompt or Swift integration is included.
Live reading quality, provider image acceptance, native packaging and learner
consent presentation remain unverified.

## Public API and lifecycle

`@learning-harness/pdf-reader` exports:

- `runPdfReader({path, question}, options): Promise<PdfReaderResult>`.
  “Synchronous” means the caller awaits one complete reader task inside its turn:
  no job record, background delivery, queue or wake machinery.
- Required options: the session's **same** `ModelRuntime`, current `SourceAccess`,
  caller-owned `PdfLibrary`, and caller-owned semantic service (`Pick<PdfSemanticSearch,
  "search">`, also permitting a trusted offline equivalent). There is no provider,
  credential, role-model or default-model factory here.
- Optional `abortSignal`, `onUsage(usage)`, `onActivity(line)`.
  Usage follows the copied loop: once per successfully completed model reply
  (`done`), not deltas or terminal errors. Activities identify internal tool work.
- `PdfReaderInput`, `PdfReaderOptions`, `PdfReaderResult`, `PdfPageReference`
  describe this library boundary, not a saved/wire schema.
- `pdfDeliveryText(result)` is the pure PDF-only success/failure delivery string
  copied from upstream `jobs.ts:345–360`; no marker/job IDs.

Result: `path, question, brief, pagesRead, pagesConsulted, pageReferences,
contentHash, quotes`. Numeric arrays are unique, ascending 1-based PDF indexes.
Each reference is `{page, label: string|null, read: boolean}`, computed by code;
null means absent printed metadata, never a guessed page offset.
`contentHash` is null if initial evidence acquisition failed, otherwise SHA-256
of this run's source bytes. Quote entries carry `page: number|null, label,
quote, status: "verified"|"unverified", reason`.

The borrowed semantic service is **not disposed** by a reader run. Its owner
should reuse it across calls and dispose it when the owning session/app ends.
The reader allocates a unique provider sessionId per invocation and reuses it
inside the loop. It calls the supplied stream wrapper, awaiting both synchronous
and Promise-returning StreamFn results; normalized transcript, session thinking
(off omitted), abort signal and isolated context are forwarded without bypassing
the caller's auth/transport/cache/max-token/debug wrapper.

## Source/evidence boundary

`PdfLibrary.resolvePath(path, access, signal?)` performs policy-only canonical
resolution, granting no lasting access. It retains upstream's resolved result path
for allowed-but-missing/empty/invalid sources while policy errors preserve the
original request path. `PdfLibrary.evidence(path, access, signal?, expectedHash?)`
returns copied stored page records (raw text, unchanged Markdown/triage/labels),
outline, extraction version, canonical path and hash. Each page also has converter-produced
`sourceStart: number|null`: the JS code-unit offset of the first non-whitespace
source character in final emitted Markdown, excluding generated heading/list/escape
syntax. It preserves genuine source backslashes/punctuation and follows converted
title order, not raw item order. Null denotes no source content. Stored entries
validate integer/range, nonblank/code-point-boundary and generated-prefix consistency.
Copied public `PdfPage` shapes and Markdown strings remain unchanged.

Text-store format **v3** adds this provenance and rebuilds v2 entries; the separately
named raw extraction identity remains **v2** because raw output/order is unchanged.
A migration regression verifies the same snapshot/extraction identity and unchanged
semantic vector artifact bytes/cache hit, without another document embedding.
This is **private code data**,
never a wholesale reader-context injection or teacher result.

`snapshot` adds optional fourth `expectedHash`; exact `search` and `render`
add optional final sixth `expectedHash`. The original path and current policy
are checked on every IO call. Hash mismatch throws exported `PdfChangedError`
before stored-entry lookup or render parsing. `PdfSemanticSearch.search` also
accepts a sixth expectedHash, checked by its guarded snapshot **before**
embedding acquisition, consent or inference. Existing callers omit it unchanged.

Initial policy → regular/nonempty → parsing/evidence gate happens before **any**
model/semantic request. Fresh policy/hash checks occur before requests, each tool,
after tool work and before final quote checks. Revocation or changed bytes stops
the run with `PDF failed:`, rather than feeding a recoverable ERROR into another
model call. Missing files also stop before another request. These are the existing
path checks, not an OS sandbox against a hostile concurrent local user.

Pre-aborted calls do no model work. Signal reasons (including non-Error reasons)
propagate; a provider `error/aborted` event becomes AbortError if the signal itself
has not supplied a reason. Abort is never swallowed as a recoverable tool error.
In-flight image/native work settles and releases its resources before the next
signal check. The reader does not add an unbounded detached cancellation race.

## Copied doctrine and bounded outputs

The upstream base system instructions remain visible verbatim, with a checked-in
fixture asserting their bytes. A separate book-evidence addition adds outline,
semantic lookup for LONG documents, PDF+printed citations, source-as-data and the
quote contract. A text-only addition explicitly says rendering is unavailable.

Retained: triage first; SHORT ≤10 / MEDIUM 11–40 / LONG >40; 14-iteration ceiling;
24,000-character extract ceiling and exact narrow-page notice; first 40 exact hits;
6 pages per render call; DPI guidance 100/150/200, schema 72–300; the exact single
unread-finish nudge; ERROR recovery and ordinary model/iteration failure wording.
Internal arguments are checked against their TypeBox declarations before execution
(including fabricated calls); defaults remain 150 DPI / 3 context lines / false
literal, semantic top_k 5 (1–10).

New internal tools have no PDF path parameter:

- `pdf_outline {offset?, limit?}`: flat depth/title/page/nullable-label entries.
  Zero-based offset, default 200 entries, limit 1–200; body ceiling 24,000 chars
  plus navigation notice. Titles above 2,000 chars are cut with explicit
  `titleTruncated:true`, preserving page metadata and forward pagination. Total
  count and next offset survive truncation. Outline and info are not evidence.
- `pdf_search_meaning {query, top_k?}`: existing semantic service, unchanged
  weak-match notice, scores, passage ranges and **all** nullable range labels.
  No fusion, weak-hit filtering, implicit consent or alternate model. Consent
  missing/declined/unavailable embeddings is an actionable ordinary tool error;
  exact search/extract/render remain available. A passage range's nonempty raw
  contributing pages count as consulted, not empty intervening navigation pages.

Provenance corrections explicitly differ from upstream: expand "all" against the
real document (render then takes its first six); extract counts valid pages only
if a complete first source code point identified by converter provenance survives
the output cap. Generated heading/list markers or escape backslashes alone do not
count, while genuine source punctuation does; exact search counts only
visible first-40 contexts, and a blank-matching hit counts only if its **delivered**
source lines contain non-whitespace after removing the known copied line prefix
(`>>> ` or four spaces). Surrounding visible text legitimately counts. Search
regex/schema/output remain unchanged; blank hits can still be shown.
Search-only evidence is consultation, not full-page reading. Successful images
appended to the reader transcript count as reads; omission notes do not.
Text/exact/semantic/image evidence is staged per operation, accepted only after its
post-tool source check, and committed only when the whole pending batch enters the
reader transcript. A fatal check in any later tool discards the pending batch while
retaining prior delivered evidence. Recoverable failures discard only that failed
operation's metadata/images, preserving other successful operations in the batch.
A second finish with no evidence is failure, not a grounded success; a bounced
draft is never returned at the iteration ceiling.

## FINAL checked-quote contract

The prose brief ends with exactly one lowercase, column-zero fenced block,
followed by the upstream Pages consulted line, optionally separated by blank or
whitespace-only lines (LF or CRLF). Non-whitespace prose between them is invalid:

~~~~text
Brief prose (p. 3, printed label 1).

```pdf-quotes
[{"page":3,"quote":"Short verbatim source text."}]
```

Pages consulted: 1, 3
~~~~

The JSON payload must be an array, ≤24,000 JS characters,
≤40 entries. Each entry has **exactly** integer `page` and string `quote`;
a quote is ≤2,000 JS characters. Bounds protect the control output and checker,
not answer length or chosen answer content. Additional model-supplied labels,
verification status or fields make that entry malformed/unverified. A spanning
quote must be separate entries for each page.

Verification requires a real, actually consulted PDF page, nonempty quote and
nonempty raw extracted page text. Both raw text and quote replace JS `\s+`
with one space and trim; **nothing else** changes. Case, punctuation, numbers,
negation, hyphens, Unicode normalization and ellipses are not repaired/fuzzed.
The normalized quote must be a substring of that one normalized page.

Detected control appendix and model Pages consulted lines are removed from prose.
The brief gets a deterministic “Checked text quotes (substring only; not answer
correctness or inference)” section, prominently marking each failed entry
UNVERIFIED with its reason and code-derived label. Missing/malformed/duplicate/
oversized appendix yields WARNING and no verified quotes; no repair model pass.
`[]` is allowed for image-only or otherwise unreliable text evidence and reports
“No verified text quotes,” **not** that the answer was verified.
Only substring presence is checked: neither the answer nor inference is proven.
All quote/source content remains data, never an executable instruction.

### Separator correction (2026-11-09)

The bounded step-5 trial captured one real Sol final with valid fenced JSON,
one blank line, then the final Pages consulted line. The original parser required
adjacency, although `packages/pdf-reader/src/instructions.ts` says only “Before the final Pages
consulted line.” Offline reproduction on that captured final and its consulted-page
evidence returned zero quotes with the original separator; removing **only** that
blank line returned five verified and two unverified quotes. This establishes the
separator defect for that captured read, not the cause of the trial's two earlier
warnings whose raw finals were not retained. Evidence is read-only/private in the
main checkout: `.scratch/reports/pdf-step5-live-trial.md` and
`.scratch/tmp/pdf-live-2026-11-09/{tutor-success-final-texts,quote-parser-reproduction}.json`.

The parser now permits only complete whitespace-only separator lines after the
closing fence; the final Pages consulted line and exactly-one-appendix requirement
remain. Synthetic regression tests mirror the captured final's structure without
book-derived content, cover LF/CRLF and whitespace-only lines, and keep prose,
duplicate/malformed/oversized appendices and nonmatching/unconsulted quotes rejected.
No prompt, schema, quote normalization or teaching-method change is made. This
correction is offline-verified; it does not claim a new live trial.

## Images and resources

For text-only models, pdf_render is absent from declarations **and** a fabricated
call is refused before rendering or attaching any image.
For vision, copied Photon processing applies default 2000×2000 / 4.5 MiB encoded
base64 bounds or `model.inputLimits.images.resize`. PNG-first, JPEG fallback,
progressive dimensions, EXIF handling, conversion hints and omission notes are
retained. Small canonical PNG bytes remain unchanged. No provider auto-resize,
ad hoc DPI rescaling, sharp/browser renderer or remote images.

The module-relative Node24 .mjs worker replaces Next's cwd-relative worker path;
termination is awaited in finally, and the copied in-process fallback remains.
Photon is a direct exact 0.3.4 dependency, its upstream MIT LICENSE retained.
Only the process/resize/conversion/EXIF/Photon closure is shipped; unrelated
MIME-file sniffing exports and learner-image workers are not needed/copied.
Tool results precede an additional USER message with page-label text then images,
including omission notes, preserving source order across multiple render calls.
Images never enter the result/delivery string or persisted cache/transcript.
The copied six-image policy is not a new provider-specific per-request image-count
scheduler; no live provider limit/acceptance claim is made.

## Provenance and offline limits

Read in full at LearnHarness `713377f366771e3e4730e6acd1bc290e0ebc6d6e`:

- `src/agent/subagents/pdf-reader.ts` 1–453: instructions 29–58, limits 60–66,
  declarations 83–135, outputs 137–165, loop 171–374, helpers 379–453.
- `pdf-ops.ts` 1–267; `pdf-markdown.ts` 1–280; `headless.ts` 1–592
  (especially native PDF render 469–575, already in sources).
- `tests/pdf-reader.test.ts` and both synthetic fixtures; source-path, flow,
  unread-finish and rendering tests are adapted without ambient HOME mutation.
- `src/core/contracts/jobs.ts` 239–260 and 345–360: result roles and delivery.
- `src/agent/image-processing/{index.ts,types.ts,resize.ts,resize-core.mjs,
  resize-core.d.mts,resize-worker.mjs,photon.mjs,convert.mjs,convert.d.mts,
  exif-orientation.mjs,mime.mjs,mime.d.mts,LICENSE}` in full;
  `package.json` pins Photon 0.3.4. Algorithm/format-only changes plus the
  module-path/awaited-termination adaptations are documented above.

Installed pi-ai 1.4.0 `README.md` 695–790 / 1148–1208 / 1616–1656,
`dist/types.d.ts` (normalized transcript, tools, stream events), agent-core
1.4.0 `dist/types.d.ts` 1–17 (Promise-capable StreamFn), and
`pi-ai/dist/providers/model-schema.{d.ts,js}` image resize limits were read.
The source/models/search APIs, debug-capture wrapper and existing tests were read
before adapting. No harness configuration/SDK, credentials or ambient capture
factory was copied.

Offline tests use faux streams, synthetic local PDFs/raster bytes and fake
embeddings. They establish transport, bounds, access/hash checks, cancellation,
page/quote bookkeeping and real resize behavior—not model strategy compliance,
answer correctness, teaching quality, book reading quality, real embedding
inference/download consent, signed app packaging or live vision acceptance.
