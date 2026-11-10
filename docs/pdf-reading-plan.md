# PDF reading: build plan

Status: step 0 feasibility completed (its live-image item remains separate from
this offline work); step 1 guarded model-free PDF operations/store merged;
step 2 local semantic-index implementation and product calibration passed on its
worker branch (1,219 passages, 37/39 hit@5, MRR@10 0.874644; threshold 0.70 kept).
Steps 1–3 are merged (step 3: 4c6b40a). Step 4 synchronous tutor wiring,
native Settings acquisition, saved history/accounting and capability text are built
on the worker branch and verified offline; independent review/merge remains separate.
The owner trial (step 5) has not run. Each step is reviewed and merged before the next starts. Evidence
and upstream mapping: `design/pdf-reading-2026-11-09/` (start with
`pdf-copy-plan.md` for upstream file:line references and `embeddings-eval2.md`
for the search results).

## Step 0: feasibility check (no product code)

Goal: find out whether the unverified pieces work in this repo before building
on them. `docs/orca-worker-brief.md` limits apply. Put code in a new
`spike/pdf-feasibility/` folder; model downloads and outputs go outside the repo
(for example `/tmp/pdf-feasibility/`). No changes in `packages/` or `app/`.

1. **node-llama-cpp with EmbeddingGemma 2.** Add node-llama-cpp to a scratch
   workspace package under Node 24 (`mise.toml`) and pnpm. Download the
   EmbeddingGemma 2 Q8_0 GGUF from a pinned Hugging Face revision into a scratch
   folder outside the repo and check its hash. Rebuild the passages from both of
   the owner's books with `design/pdf-reading-2026-11-09/scripts/extract.mjs`
   (expect 1,219 passages) and rerun the frozen set in `questions.json` with the
   same scoring as `scripts/eval2.mjs`. Pass: top-5 hits 36–38 of 39 and MRR@10
   0.85–0.89 (the reference run, Homebrew llama.cpp under Node 25.7, gave 37 and
   0.87). Report time and memory for both books, and the query and document
   prefixes the model card requires.
2. **Page rendering.** Render five pages of each book (one text-heavy, one
   diagram, one table, one equation-heavy if present) with pdfjs-dist into
   `@napi-rs/canvas`, as upstream's `headless.ts` (465–575) does. Report whether
   it installs and loads under pnpm and Node 24, and how pdfjs's
   `standard_fonts/` resolves under pnpm. Pass: it installs and loads, and every
   chosen page renders non-blank with legible text at 150 DPI (attach the
   images' paths). If it fails, try mupdf.js (WASM) against the same rule.
3. **Native modules in the signed app.** Find how the backend ships today
   (spec §13 first open question; `app/project.yml`, `scripts/`). Report what
   node-llama-cpp's Metal binary and `@napi-rs/canvas` would need to be signed
   and loaded from the app bundle under the hardened runtime. Pass: the steps
   and entitlements are named with a cited source for each. Building a
   notarized app is not required.
4. **ChatGPT sign-in and page images.** *Live call: the worker does not run it
   unless this spec, as sent, states that the owner approved it.* Otherwise the
   worker prepares the script and stops, returning the question to the
   coordinator. Cost about $0.01 against the owner's plan. Credentials come
   only through the app's own credential store. Send one request to `gpt-6-luna` carrying one rendered page as an image
   in a user message (as upstream's reader does, `pdf-reader.ts` 335–355) and ask
   a question only the image answers. Pass: the request is accepted and the
   answer is correct; report the usage figures returned.

Report: pass or fail per item with measurements, versions, the exact commands,
and what is still unverified.

## Later steps (specified after step 0 reports)

1. `packages/sources`: copied pdf ops (info, extract, search, render), outline
   and printed page labels, under the allowed-folder policy; per-file store keyed
   by content hash. **Built (step 1):** guarded model-free operations and private text store; reader/tool wiring stays deferred.
2. Embedding index: model download with consent and hash check, passage
   chunker, vectors stored with the model revision, search by meaning, weak-match
   threshold calibrated on the frozen set. **Implemented at library level in
   `packages/pdf-search`:** guarded raw snapshots, exact research chunker,
   consent/hash-verified acquisition, lazy Metal runtime, durable versioned vectors,
   cosine search and an unfiltered weak-match hint. **Product calibration passed:**
   0/39 falsely weak answerables, 8/10 correctly weak nonanswers, all results kept.
   Numeric measurements, limitations, review status and reproduction: `design/pdf-reading-step2.md`. No reader/tool/UI integration or
   native consent presentation is built.
3. Reader: copied reader loop and prompt, plus the outline, search-by-meaning
   tool, quotes and the quote check; text-only guard. **Implemented at library
   level in `packages/pdf-reader`:** caller-injected session runtime and guarded
   sources/semantic service, actual delivered-page provenance, version-checked
   quotes, copied Photon resize, cancellation and offline synthetic/faux tests.
   API, deviations, quote contract and limits: `design/pdf-reading-step3.md`.
   Coordinator review/merge remains separate; no live reading-quality claim.
4. `pdf` tool for prober and teacher; prompt fragment changes listed in
   `pdf-copy-plan.md` §5; history, contract and Swift display of a `pdf` read.
   **Built/offline verified on worker branch:** `design/pdf-reading-step4.md` records
   the API, explicit Settings-only acquisition, no-wait fallback and ownership.
   Independent review/merge and native/real-provider acceptance remain separate.
5. Owner trial on the two books; record findings before any tuning.
