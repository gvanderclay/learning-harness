# PDF step 2: private local semantic index

Status: library implementation and offline regressions built on step-1 merge
1692e80; calibration is currently blocked by a harness permission rule rejecting
the approved existing weights' read-only /private/tmp input. No download fallback
is authorized. Independent review/merge is pending. Reader, AgentTool, prompts,
session/server/contract, Swift and consent UI are deliberately not integrated.

## Boundary and API

`packages/sources` stays model-free. Its `PdfLibrary.snapshot(path, access, signal?)`
returns `{contentHash, extractionVersion, pages: [{number, label, rawText}]}`.
Pages are copied and typed readonly; no source path or unchecked hash lookup is
exposed. Every call re-reads allowed folders, checks the original PDF path and
named/canonical protected subtrees, reads/hashes current bytes, then loads text.
The new raw field is extracted in the existing single page/text/operator scan.
Text format v2 rejects/rebuilds v1; Markdown/triage/literal/regex outputs are
unchanged. Text and index descendants are checked against explicit roots too,
so an existing per-hash/file symlink cannot escape private storage.

`@learning-harness/pdf-search` exports `PdfSemanticSearch`:

- Constructor: trusted `storeDirectory`, `modelDirectory`, `protection`,
  optional async `consent`. Whole named/canonical subtrees must be under explicit
  `protectedRoots`, both at construction and under **each call's** SourceAccess.
  Planned model location:
  `~/Library/Application Support/dev.learningharness.app/pdf-models/`.
- `prepare(originalPath, access, signal?)`: guarded indexing; returns
  `contentHash, passageCount, cacheHit, status: "ok" | "no-text"`.
- `search(originalPath, access, rawQuery, topK = 10, signal?)`: query must be
  nonblank and at most 16,384 JS characters; topK is an integer 1–100.
  Returns those preparation fields plus hits containing stable passage ID,
  exact raw passage text, cosine score, first/last **PDF** page, and nullable
  labels for every page in that range (including intervening empty pages).
  Scores descend; ties retain original passage order. No filename/title identity.
- `weakMatch` is best score < 0.70; `notice` is a soft coverage hint.
  All requested available top-k hits remain, even below threshold.
  Textless PDFs return empty hits and a no-text notice without model acquisition.
- `dispose()` refuses new work, drains active operations, then releases native
  context → model → llama. Idempotent. Caller should own one service instance;
  native contexts are shared within it, not globally reference-counted.
- Trusted byte-only opener / fake embedding / fetch seams support offline tests.
  They are not learner-facing model/URL/revision settings. Internal acquisition
  has a synthetic-artifact seam only for tests; search pins its artifact.

Access is checked before cached vectors, consent, fetch or native initialization,
including warm queries and renamed identical files. Revocation cannot be bypassed
by a warm index. These path checks share sources' existing boundary: not an OS
sandbox against a hostile concurrent local user.

## Passages and vector identity

The chunker is a faithful translation of research `scripts/extract.mjs`:
raw pdfjs items joined with spaces, whitespace collapsed/trimmed; take at most
250 whitespace-separated words; flush at 250 or at page end with >=120 words;
short tails join subsequent pages; empty pages add no words; flush remainder at
EOF. No overlap, heading deletion, semantic splitting, text repair or title
inference. IDs are content hash + chunker version + ordinal. Labels are actual
PDF labels, never printed-offset guesses.

Vectors live beside `text.json` under `<store>/<pdf-sha256>/`, in a single
`vectors-v1-<identity-sha256>.json`. Identity includes schema, model repo/revision/
SHA256, node-llama-cpp version/Metal/max layers/L2 normalization, dimension,
context size, both prefixes, chunker version and extraction/pdfjs version.
Only ordered IDs and vectors are stored, not source paths or duplicate book text.
Dimensions/counts/IDs/identity/schema/checksum and finite nonzero norms are
validated. Bad entries rebuild. Reused vectors are normalized before ranking.
JSON is intentionally simple at this book size; no database, BM25 or fusion.

Directories are 0700, files 0600. Unique exclusive-created temporary files publish
by atomic rename. Index writes never mutate text.json. In-process first builds
share per artifact across service instances; across processes atomic single-file
publication prevents mixed generations, but duplicate work is not locked out.

## Model acquisition and runtime

Pinned model:
`ggml-org/embeddinggemma-2-GGUF`, revision
`6ea3e3a309d12a4779cfda98b8c19800d2d5da71`,
`embeddinggemma-2-Q8_0.gguf`, SHA256
`2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135`.
768 dimensions; estimated 310 MB; maximum download 330 MB.

Missing/invalid weights require an explicit async callback with repo/revision/hash,
literal pinned HTTPS URL, estimated size and local-privacy explanation.
Missing/false consent raises typed `ModelConsentError.code`
(`consent-required` / `consent-declined`) without fetch or native load.
Every concurrent request that observes missing/invalid weights decides for
itself **before** joining an approved download. One request's decline cannot
inherit another's approval. Existing verified weights need no prompt.

Download is GET-only: no book/query/body/auth header/cookies/referrer; redirects
are manual, at most five followed hops, HTTPS only without embedded credentials.
Only an Accept header is forwarded. A 120-second total AbortSignal bounds HTTP
and streaming; content length, streamed byte cap and SHA256 are checked before
publishing an owner-only unique file. Awaited writes provide backpressure and
handle partial writes. Aborts/failures remove only that attempt's temporary file.
Weights are rehashed before each runtime load, not each query after a successful
load. No credentials/settings/provider store is read.

Runtime import is lazy. Supported `getLlama({gpu:"metal", build:"never",
skipDownload:true})` prevents source-download/build fallback; it checks actual
Metal, loads the pinned model with `gpuLayers:"max"`, creates embedding context
2048, calls `calculateInputLength` before inference (reject >=2048), validates and
L2-normalizes raw pooled vectors. No silent truncation/alternate model/backend.
Prefixes, applied exactly once to raw input by the embedding layer:

- documents: `title: none | text: `
- queries: `task: search result | query: `

The pinned native dependency's install script remains disabled by workspace
policy; the existing optional prebuilt Metal binary is used. No native build
allowance was added. App bundling/signing remains future work.

## Cancellation and publication

Text/index/download sharing follows the step-1 pre-publication invariant:
a participant's abort cancels shared unfinished work. The last signal check and
dispatch of atomic rename are the commit point, without an intervening await.
Rename cannot be canceled; once dispatched the shared artifact operation returns
its committed result unless IO fails. A later abort never deletes a successful
shared artifact. Validated cache hits commit on acceptance.

`prepare` returns a committed index even if its caller aborts after that commit.
`search` additionally embeds a query; a later query-stage abort may reject the
search **while retaining** its successfully committed document index.
`getEmbeddingFor` has no AbortSignal: in-flight native work settles, cancellation
is observed after it and between passages, and disposal waits for active calls.
Startup cleans partially-created resources; explicit shutdown drains all work.

## Evidence, provenance and limitations

Read in full before implementation:

- LearnHarness at `713377f366771e3e4730e6acd1bc290e0ebc6d6e`:
  `src/agent/subagents/pdf-ops.ts` 1–267, especially 115–144 / 198–252,
  and `pdf-markdown.ts` 1–280. Their exact-word/Markdown algorithms remain
  unchanged; raw snapshots and semantic indexing are **owner extensions**.
- `docs/design/pdf-reading-2026-11-09/pdf-copy-plan.md`,
  `embeddings-eval2.md`, `scripts/{extract,eval2,llembed}.mjs`, and
  `questions.json`; `spike/pdf-feasibility/{embed.mjs,README.md,package.json}`.
  `extract.mjs` 16–31 defines chunking, `eval2.mjs` 9 / 102–117 define
  range overlap and MRR@10, `embed.mjs` 53–92 defines measured Metal/pooling path.
- Installed node-llama-cpp 3.22.3 `README.md`,
  `dist/bindings/getLlama.d.ts` (1–109 flags) and relevant
  `getLlama.js` 100–299 (no-build/no-download behavior),
  `LlamaModel/LlamaModel.d.ts` 18–39 / 169–170 (layers/loadSignal),
  `LlamaEmbeddingContext.{d.ts,js}` in full (token preparation, strict context
  bound, vector output, native evaluation locking, lifecycle and no embedding
  AbortSignal), `LlamaEmbedding.d.ts` in full.
- Existing read-only model cards
  `/private/tmp/pdf-feasibility/dl/{google-README.md,README.md}`;
  Google card's “Task Instruction Prefixes” table confirms search/document
  prefixes and 768 native dimensions. This is local saved source evidence,
  not a new online model-card lookup.

Offline tests cover reference chunker boundaries, one-scan raw-cache migration,
policy refusal/revocation/symlinks, consent/hash/HTTP/stream/size/redirect failures,
normalization/prefix/token errors, miss/hit/rename/change/corruption, concurrent
startup/build, shutdown and deterministic cancellation publication seams.
No native inference or network runs under `node --test` / `just check`.

### Manual calibration (not part of just check)

Local embedding inference only; no provider, sign-in, network or llama-server.
Use the product snapshot/index/search API; combine per-book cosine rankings
without fusion and apply the frozen page-range-overlap relevance rule.

```sh
mise exec -- node packages/pdf-search/scripts/calibrate.ts --no-network \
  "/path/to/Designing Data Intensive Applications by Martin Kleppmann.pdf" \
  "/path/to/System Design Interview by Alex Xu.pdf" \
  .scratch/tmp/embeddinggemma-2-Q8_0.gguf .scratch/tmp/pdf2-numeric.json
```

It verifies the supplied existing weights and exact frozen-question hash
`22821b13e7b928f9254d6aa10c056fdfb22ce7cb148d1f26624322f102aa313b`,
uses a fresh explicitly protected private store, refuses downloads, checks 1,219
passages, records numeric-only per-question ranks/scores and build/query/RSS/bytes/
reuse evidence, then removes private text/vectors/model copies. It writes only
numeric evaluation artifacts under ignored `.scratch/tmp/`.
Top-10 is exact; diagnostic ranks beyond it use at most 100 hits per book.
Regression alarms remain 36–38/39 hit@5 and 0.85–0.89 MRR@10, not tuned targets.

Calibration results are pending the permitted local weights copy. Threshold
0.70 is the specified starting value, **not yet product-recalibrated**.
Reference expectations are 37/39, MRR≈0.875, zero falsely weak answerables and
8/10 correctly weak nonanswers; these are research references, not current-run
claims. No frozen labels/rules have been changed. Even after calibration, two
books/one question writer and a thin score margin cannot establish generalization.
