# PDF step 4: synchronous tutor integration

Status: built on `pdf-step4-integration` from merged step 3 (4c6b40a), verified
offline. Independent review/merge and owner acceptance are separate. No live
provider/app call, actual model acquisition/inference, book read or desktop input
was performed. This does not complete step 5.

## Tutor boundary and saved evidence

`packages/session/src/pdf.ts` registers `pdf {path, question}` for new-learning
prober and teacher only; legacy selected-lab probes remain unchanged.
The per-turn adapter awaits `runPdfReader` with the same model/thinking/stream
wrapper, current SourceAccess and tool signal. It does not create providers,
credentials, jobs, retries or a second diagnostics location.

Input descriptions are exact LearnHarness 713377f `src/agent/tools/jobs.ts:70–77`.
The description adapts 127–132 from dispatch/background to awaited reading,
always-restricted folders and text-only `read`. Registry intent:
`src/agent/tools.ts:283–354,434–468`. Both upstream files were read in full.
The reader's doctrine, provenance, quotes and limits remain step 3's.

Model-visible content is exactly `pdfDeliveryText(result)`, copied by step 3
from `src/core/contracts/jobs.ts:345–360` (read in full). Details save
`{ok, source:{tool:"pdf",target,text}, pdf:{result,model,calls}}`:
result is the structured reader brief/hash/pages/labels/checked quotes;
model is api/provider/id/thinking; calls is the per-completed-done Usage list.
No transcript, raw snapshot or image bytes are saved. Optional counters remain
absent if not returned. Provider terminal errors do not report usage through
the existing done-only callback; counts are not complete billing evidence.

A returned PDF failure is `ok:false/isError:true`, retained as an inspectable
delivery but never represented as a successful read. Cancellation propagates
through the existing aborted-turn path. `savedPdf` separately validates the
typed envelope, matching tool/error flag and deterministic delivery/content;
generic source success checks are not weakened. Record version, repair,
command receipts and explicit Continue policy remain unchanged. Reopen displays
saved bytes only and never re-executes source/index/model work.

## Model consent and Settings API

Ordinary semantic search has no consent callback. Missing/invalid cached weights
cause zero fetch/native startup; the Session adapter catches only ModelConsentError,
directs acquisition to Settings → PDF search by meaning, and tells the reader to
continue with exact search/extract/render without waiting or asking a lesson
question for consent. Other runtime errors preserve their cause, not a repeated
download suggestion. No tutor replay occurs when acquisition finishes.

The new public pdf-search `PdfModelStore` takes a trusted configured protected
directory. `readiness(signal?)` verifies the pinned file without indexing or
native loading; concurrent checks coalesce and unchanged inode/size/mtime/ctime
reuse the verified result rather than rehashing 310 MB on each GET.
`acquire(signal)` is an explicit pinned-only acquisition operation, reusing
existing HTTPS/size/hash/private modes/temp/atomic publication/cancellation.
No native or HTTP request chooses arbitrary artifact URLs or filesystem paths.
The semantic runtime independently verifies before its own load.

All Settings endpoints use existing launch Bearer auth and Problem conventions:

- `GET /v1/settings/pdf-model` / `getPdfModel`: PdfModel response,
  `{model:{name,estimatedBytes,repo,revision,sha256},state,operationId?,error?}`.
  State: missing / verifying / downloading / ready / failed / cancelled.
  No sensitive local paths. GET does not consent, fetch or load inference.
- `POST /v1/settings/pdf-model` / `startPdfModel`:
  `{id,revision,sha256}`, no extra fields. 202 returns current PdfModel promptly,
  never holds the request for download. Pinned mismatch is 400; another active
  owner or conflicting identity is 409. Same accepted ID/payload is idempotent
  for this backend lifetime, even after failure/cancellation/lost response.
  Explicit Retry requires a new ID. There is no queue, persisted job DB or restart.
- `POST /v1/settings/pdf-model/cancel` / `cancelPdfModel`: `{id}`, 202 only
  for the active owner; stale IDs get 409 and cannot cancel newer work.
  Publication wins a late abort; a committed valid artifact is not deleted.

Native Settings adds one sibling section outside Allowed folders' disabled scope,
in the existing single grouped Form. Before Download Model, the disclosure says:

> Download EmbeddingGemma 2, about 310 MB, to search PDFs by meaning on this Mac.
> Indexing stays local. PDF excerpts and rendered pages used by the reader are
> sent to your selected model provider. PDFs can still be read without this download.

Download Model is consent for that pinned identity only. Native progress is
indeterminate; Downloaded has no toggle. Failed/cancelled states offer explicit
Try Again. Lost POST responses show uncertainty and Check Status; only GET
reconciliation follows, never an automatic POST or lesson answer. The app-scoped
model is shared across windows like AllowedFoldersModel. One view-managed task
awaits the model's observation scope only while Settings is visible. Every appearance
refreshes status, including cached terminal/error state. The model owns one-second
polling while pending/uncertain, pausing after a GET error until successful explicit
Check Status reconciliation. Pending reconciliation resumes polling within the same
scope; failed checks stay paused and terminal success stops periodic GETs. Native
Observations supplies cancellable idle/error-paused waits, not a restart token or
unmanaged model task. Disappearance cancels observation/action tasks; closing
Settings does not cancel approved backend work.
Existing folder empty/error/loading/picker
behavior, session/composer/focus/target and appearance are retained.

## Resource ownership and private paths

Sessions owns one reusable PdfLibrary/PdfSemanticSearch/PdfModelAcquisition.
Construction/catalog/history performs no indexing, model download or native load.
Live config explicitly sends pdfStoreDirectory/pdfModelDirectory through private
IPC. Defaults are sibling pdf-store/pdf-models below
`~/Library/Application Support/dev.learningharness.app/`.
Actual override roots (named/canonical) enter every SourceAccess protection before
construction. Admission uses the existing named/canonical deniedCheck policy
against both configured candidate spellings, including canonical aliases of
sensitive home roots and reserved agent roots, before constructing services.
Course overlap and sensitive credential/agent paths are refused;
subtree/symlink checks remain reader/library-owned. Faux launches inject isolated
throwaway roots, fake readiness/acquisition/embedding and synthetic PDFs, never
HOME weights/native inference.

Tutor Abort cancels/drains its reader but not independent Settings consent.
Shutdown aborts readers and acquisition immediately, awaits both, disposes
semantic runtime and releases the record store through independent finally
protection. A disposal-failure regression verifies lease release. Borrowed semantic
services are never disposed per PDF call. Relaunch verifies committed weights but
never resumes incomplete acquisition or a tutor read automatically.

## Diagnostics, native display and capability copy

Capture remains explicit/off by default. It wraps the same runtime with
ctx=pdf-reader, owning turn and optional toolCall on requests/events/notes.
Session supplies the saved assistant-ID/ordinal occurrence, since provider call
IDs can repeat across batches within one turn.
Existing capture callers omit toolCall. Timeline pairs only foreground requests
with saved foreground replies only when one independent foreground capture
sequence has exactly the saved response count, unique request IDs, and every
surviving row of the other stream is an identity/order-consistent subsequence.
A partially missing first/middle start marker does not shift a surviving suffix
onto earlier responses; an independently complete payload list can be used if
the markers agree. Two incomplete streams (including capped prefixes), duplicate
IDs or conflicting order/identities yield unavailable associations, not guesses.
This remains best-effort correlation, not durable response identity: coordinated
loss/replacement of rows in both streams cannot be proven absent by counts and
mutual consistency. No record/capture format change is introduced. Reader
accounting is labelled separately.

Wire SourceRead adds pdf; Swift Connection and mapping preserve exact delivery.
Neutral “PDF reader result for …” works for success and failure. Adjacent reads,
plain-output cap/Show all and saved disclosure state reuse existing presentation.

Only four capability fragments change: new-learning grounding restores upstream
`prober/10-probe-doctrine.md:37–39` without research; the two learner-files
variants adapt `shared/30-learner-files.md:1–3` to text/read vs PDF/pdf under
allowed folders; new required teacher/40-jobs keeps only upstream
`teacher/40-jobs.md:14–16`, replacing background delivery with a synchronous
tool result. These files were read in full. Legacy prompts, teaching cadence,
grading and planning doctrine do not change. Native entry/help/privacy text now
states PDF/provider sharing. `read` directs PDFs to pdf; a guarded .pdf suffix
check precedes the existing binary probe because valid PDF syntax need not
contain NUL bytes. Other binary/image support is not added.

## Verification and remaining acceptance

Failing-first focused regressions establish missing tool/API/native types,
capability fragments and diagnostic associations, followed by green runs.
New tests cover nested real reader/faux runtime, fallback, exact saved quote and
usage provenance/reopen, failed deliveries, protected overrides/aliases, revocation,
abort/acquisition independence and cleanup failure, authenticated idempotent
Settings routes, public missing/invalid model readiness, capture correlation,
Swift mapping/model/uncertainty and generated-client synthetic PDF/history/fake
acquisition. Existing reader/model tests retain real synthetic rendering and
fake streamed HTTP/hash/atomic cancel/valid artifact coverage.

Offscreen Settings checks at 420 and 520 pt inspect constrained geometry,
accessible native actions and independent busy scopes without showing a window.
The initial fittingSize assertion was corrected to measure the constrained
hosting/accessibility geometry; fittingSize describes the 520 pt preferred
layout, not the 420 pt rendered constraint. Full formatting/check gates are
recorded in the worker report.

Not verified: live light/dark/native appearance, physical keyboard/folder picker,
multiwindow focus, real 310 MB download/Metal inference, book answer quality,
provider vision acceptance, signed/notarized native packaging. No screenshot
framework, generated mockup, appearance change or owner .impeccable modification.
