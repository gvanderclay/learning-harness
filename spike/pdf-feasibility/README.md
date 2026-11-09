# PDF reading step 0: feasibility check (spike, not product code)

Scripts for `docs/pdf-reading-plan.md` "Step 0". Outputs go to `/tmp/pdf-feasibility/`;
no book text or rendered page is committed. Results: the step 0 report
(`/tmp/lh-reports/paseo-pdf0-impl.md`, 2026-11-09).

Pinned: node-llama-cpp 3.22.3 (prebuilt `@node-llama-cpp/mac-arm64-metal`, llama.cpp
release v0.9.0), pdfjs-dist 6.3.289 (LearnHarness `713377f`'s version), @napi-rs/canvas 1.1.0,
minisearch 7.2.0 (for `eval2.mjs`'s BM25 rows). Model: `ggml-org/embeddinggemma-2-GGUF`
revision `6ea3e3a309d12a4779cfda98b8c19800d2d5da71`, `embeddinggemma-2-Q8_0.gguf`, SHA-256
`2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135` (the LFS oid).

| Script | Item | What it does |
|---|---|---|
| `embed.mjs` | 1 | Embeds passages and the frozen questions with node-llama-cpp on Metal; writes the files `eval2.mjs` reads |
| `page-stats.mjs` | 2 | Per-page numbers (text length, images, vector paths, math density, captions) to choose pages |
| `render.mjs` | 2, 4 | pdfjs into @napi-rs/canvas, copied from upstream `headless.ts` |
| `ocr.swift`, `legibility.mjs` | 2 | Local Apple Vision OCR and word recall against pdfjs text |
| `make-test-pdf.mjs` | 4 | One synthetic page of shapes, so the live call sends no book content |
| `live.mjs` | 4 | One `gpt-6-luna` request with that page as an image; **spends tokens** |

Commands (from the repo root; `B` is the books folder):

```sh
R=6ea3e3a309d12a4779cfda98b8c19800d2d5da71
curl -sL --fail -o /tmp/pdf-feasibility/dl/gguf/embeddinggemma-2-Q8_0.gguf \
  "https://huggingface.co/ggml-org/embeddinggemma-2-GGUF/resolve/$R/embeddinggemma-2-Q8_0.gguf"
shasum -a 256 /tmp/pdf-feasibility/dl/gguf/embeddinggemma-2-Q8_0.gguf
PDFJS=$(realpath spike/pdf-feasibility/node_modules/pdfjs-dist)/legacy/build/pdf.mjs
mise exec -- node docs/design/pdf-reading-2026-11-09/scripts/extract.mjs "$PDFJS" \
  /tmp/pdf-feasibility/out/passages.json "$B/Designing Data Intensive Applications by Martin Kleppmann.pdf" \
  "$B/System Design Interview by Alex Xu.pdf"
mise exec -- node spike/pdf-feasibility/embed.mjs /tmp/pdf-feasibility/dl/gguf/embeddinggemma-2-Q8_0.gguf \
  /tmp/pdf-feasibility/out/passages.json docs/design/pdf-reading-2026-11-09/questions.json eg2nlc \
  /tmp/pdf-feasibility/out/run "title: none | text: " "task: search result | query: "
MS=$(realpath spike/pdf-feasibility/node_modules/minisearch)/dist/es/index.js
mise exec -- node docs/design/pdf-reading-2026-11-09/scripts/eval2.mjs "$MS" /tmp/pdf-feasibility/out/passages.json \
  docs/design/pdf-reading-2026-11-09/questions.json /tmp/pdf-feasibility/out/eval \
  eg2nlc=/tmp/pdf-feasibility/out/run/eg2nlc.f32,/tmp/pdf-feasibility/out/run/q-eg2nlc.json
```

Item 2 and 4 commands are in the report.
