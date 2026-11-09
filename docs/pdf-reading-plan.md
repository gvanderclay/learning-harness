# PDF reading: build plan

Status: approved design (`decisions.md` §20, 2026-11-09); nothing built. Each step
is one worker task with its own review, merged before the next starts. Evidence
and upstream mapping: `design/pdf-reading-2026-11-09/` (start with
`pdf-copy-plan.md` for upstream file:line references and `embeddings-eval2.md`
for the search results).

## Step 0: feasibility check (no product code)

Goal: find out whether the three unverified pieces work in this repo before
building on them. Work in a scratch package or `spike/`, not in `packages/`.

1. **node-llama-cpp with EmbeddingGemma 2.** Add node-llama-cpp to a scratch
   workspace package under Node 24 (`mise.toml`) and pnpm. Download the
   EmbeddingGemma 2 Q8_0 GGUF from a pinned Hugging Face revision into a scratch
   folder outside the repo and check its hash. Embed the passages from both of
   the owner's books (rebuild them with pdfjs: about 250 words, never across a
   page) and rerun the frozen set in
   `design/pdf-reading-2026-11-09/questions.json`. Pass: top-5 hits and MRR@10
   within one question of the Homebrew llama.cpp run in `embeddings-eval2.md`
   (37/39, 0.87); report time and memory for both books. Note the query and
   document prefixes the model card requires.
2. **Page rendering.** Render five pages of each book (one text-heavy, one
   diagram, one table, one equation-heavy if present) with pdfjs-dist into
   `@napi-rs/canvas`, as upstream's `headless.ts` (465–575) does. Report whether
   it installs and loads under pnpm and Node 24, and how pdfjs's
   `standard_fonts/` resolves under pnpm. If it fails, try mupdf.js (WASM) and
   report the same.
3. **Native modules in the signed app.** Find how the backend ships today
   (spec §13 first open question; `app/project.yml`, `scripts/`). Report what
   node-llama-cpp's Metal binary and `@napi-rs/canvas` would need to be signed
   and loaded from the app bundle under the hardened runtime. A written answer
   with evidence is enough; building a notarized app is not required.
4. **ChatGPT sign-in and page images.** *Needs the owner's explicit OK before
   running; about $0.01 against the owner's plan.* With the app's own credential
   store, send one request to `gpt-6-luna` carrying one rendered page as an image
   in a user message (as upstream's reader does, `pdf-reader.ts` 335–355) and ask
   a question only the image answers. Report whether it is accepted and the
   usage figures returned.

Report: pass or fail per item with measurements, versions, the exact commands,
and what is still unverified. No changes in `packages/` or `app/`.

## Later steps (specified after step 0 reports)

1. `packages/sources`: copied pdf ops (info, extract, search, render), outline
   and printed page labels, under the allowed-folder policy; per-file store keyed
   by content hash.
2. Embedding index: model download with consent and hash check, passage
   chunker, vectors stored with the model revision, search by meaning, weak-match
   threshold calibrated on the frozen set.
3. Reader: copied reader loop and prompt, plus the outline, search-by-meaning
   tool, quotes and the quote check; text-only guard.
4. `pdf` tool for prober and teacher; prompt fragment changes listed in
   `pdf-copy-plan.md` §5; history, contract and Swift display of a `pdf` read.
5. Owner trial on the two books; record findings before any tuning.
