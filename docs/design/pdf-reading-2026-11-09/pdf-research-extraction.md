# PDF-to-LLM tooling survey for learning-harness (2026-11-09)

Read-only research. No repo files changed.

## 0. Repo facts that shape the choice (checked locally)
- **The repo is AGPL-3.0** (`~/workspace/learning-harness/LICENSE`). So AGPL dependencies such as MuPDF, PyMuPDF and pymupdf4llm do not create a licence conflict while the app stays AGPL. They would only matter if the app were ever relicensed or shipped closed.
- **Deployment target is macOS 27.0** (`app/project.yml:5`). Vision's `RecognizeDocumentsRequest` (macOS 26+) can be used without an availability fallback.
- **Backend packaging is not decided** (`docs/spec.md` §10 and §13; l.192 plans "a single esbuild bundle ... for shipping"). A native `.node` addon cannot go inside an esbuild bundle. It has to ship beside the bundle as a separate Mach-O file and be code-signed and notarized with the app. WASM and pure-JS packages avoid this.
- **pi-ai 1.4.0 message content** has `text` and `image` types (`node_modules/@earendil-works/pi-ai/dist/types.d.ts:267`). I found no `application/pdf` or document content type, so a PDF cannot be passed straight to the provider without changes. I only grepped for this.
- **The tutor model is already hosted**, so learner text already goes to the model provider. A hosted parser would add a second third party on top of that.

## 1. JS/TS/WASM options (npm registry versions as of 2026-11-09, from `npm view`)

| Package | Version / licence | Engine | Text / layout | Rendering | Packaging |
|---|---|---|---|---|---|
| pdfjs-dist | 6.5.438, Apache-2.0 | PDF.js, pure JS | Positioned text items. No tables or reading-order model; upstream LH builds Markdown itself (`pdf-markdown.ts`, see /tmp/lh-reports/pdf-copy-plan.md) | Node needs a canvas: `@napi-rs/canvas ^1.0.13` is an *optional dependency* | 37.6 MB unpacked; text needs no native code |
| unpdf | 2.1.0, MIT | Serverless PDF.js redistribution | `extractText` (merge pages) | `renderPageAsImage` needs `@napi-rs/canvas` passed as `canvasImport` in Node ([unjs/unpdf](https://github.com/unjs/unpdf)) | Thin (3.2 MB); same canvas issue |
| pdf-parse | 2.4.5, Apache-2.0 | Pins pdfjs-dist 5.4.296 and @napi-rs/canvas 0.1.80 as hard deps | Text, tables, screenshots (npm description) | Yes, through canvas | Pins older versions and makes the native addon mandatory, so it is worse than plain pdfjs-dist |
| @napi-rs/canvas | 1.1.0, MIT | Skia, prebuilt N-API binary | – | Used by LH for pdfjs page renders | darwin-arm64 binary is 29.8 MB unpacked; has to be signed beside the bundle |
| mupdf (mupdf.js, Artifex) | 1.28.6, **AGPL-3.0-or-later** (commercial licence available) | MuPDF compiled to WASM | `toStructuredText().asJSON()/asText()/asHTML()` with blocks, lines and bboxes. No Markdown, no table detection, no OCR ([ArtifexSoftware/mupdf.js](https://github.com/ArtifexSoftware/mupdf.js)) | `page.toPixmap().asPNG()` inside the WASM, so no canvas is needed | "Zero native dependencies"; 14.3 MB; ESM only |
| @embedpdf/pdfium | 2.15.1, MIT | PDFium compiled to WASM with Emscripten | `FPDFText_*` C API (low level) ([embedpdf docs](https://www.embedpdf.com/docs/pdfium/introduction)) | Renders a bitmap; the caller encodes PNG | 7.6 MB, no native addon. The API is raw C-style |
| @llamaindex/liteparse | 2.18.0, Apache-2.0 | Rust core over PDFium, bundled Tesseract, napi-rs binding ([run-llama/liteparse](https://github.com/run-llama/liteparse)) | Spatial text, Markdown or JSON with bboxes | `lit screenshot` gives PNG pages | Native addon of 26.6 MB (darwin-arm64). Self-reported **olmOCR-bench 39.6–42.2%**; Datalab measured 22.4 |

Takeaway: no JS-side tool reconstructs tables or equations well. They all produce positioned text, and the quality comes from what reads the result: LLM post-processing, or a vision model reading a rendered page. The renderer choice is mostly about packaging. `@napi-rs/canvas` is a native addon. mupdf.js and pdfium-WASM are pure WASM.

## 2. macOS-native (Swift)
- **PDFKit**: `PDFPage.string` and `attributedString` give plain text. `thumbnail(of:for:)` and `draw(with:to:)` render a page into a CGContext ([PDFPage docs](https://developer.apple.com/documentation/pdfkit/pdfpage)). I found no published evaluation of PDFKit's reading order, column handling or ligature handling. Like any content-stream extractor, it has to infer reading order, and multi-column pages are the usual failure ([Apryse on reading order](https://docs.apryse.com/core/guides/features/extraction/text-extract)).
- **Vision `RecognizeDocumentsRequest`** (iOS/macOS 26+, WWDC25 session 272, [video](https://developer.apple.com/videos/play/wwdc2025/272/), [API](https://developer.apple.com/documentation/vision/recognizedocumentsrequest)): returns one `DocumentObservation` per image, organised as paragraphs, lines and words, plus **tables with row and column cells (spans supported)**, lists, barcodes and data detectors. It covers 26 languages, with no word-level results for CJK or Thai. Equations and handwriting are not mentioned, and there is no LaTeX output. `VNRecognizeTextRequest` is the older line-level OCR. I found no published benchmark of Apple Vision against Tesseract or PaddleOCR.
- **Fit**: a small Swift CLI target in the app bundle could do text extraction, rendering and OCR, with Node spawning it. Apple signs the frameworks, so there are no third-party binaries and the helper is signed with the app. Costs: a second language in the PDF pipeline, it only works on macOS (fine here), dev and test runs need the helper built, and it deviates from LH's pdfjs code (copy rule §2/§11).

## 3. Python/ML converters

| Tool | Licence | Mac / Apple Silicon | Notes |
|---|---|---|---|
| Marker (Datalab) | Code Apache-2.0; **weights modified OpenRAIL-M**, free only for research, personal use and startups under $5M ([datalab-to/marker](https://github.com/datalab-to/marker)) | MPS supported (defaults to "fast" mode); llama.cpp server on Apple Silicon | olmOCR-bench (Datalab-run): balanced 76.0, fast 66.6, no-OCR CPU 43.6. Needs PyTorch |
| MinerU 4.1 | "MinerU Open Source License", Apache-2.0 base with extra conditions ([opendatalab/MinerU](https://github.com/opendatalab/MinerU)) | 4.1 adds MPS/Metal; mlx engine | Models about 0.8–3 GB; 8–16 GB RAM depending on tier; Python 3.11–3.14 |
| Docling | MIT; granite-docling VLM available ([docling](https://github.com/docling-project/docling)) | arm64 macOS; can use Apple Vision OCR through `ocrmac` ([ocrmac](https://github.com/straussmaximilian/ocrmac)) | olmOCR-bench 50.3 (Datalab-run). granite-docling on MLX is an *estimated* ~7 s/page ([Biblicus](https://anthusai.github.io/Biblicus/extractors/vlm-document/docling-granite.html)) |
| olmOCR 2 (AI2) | Apache-2.0 | Needs an NVIDIA GPU with ≥12 GB and 30 GB disk; Mac is not listed ([allenai/olmocr](https://github.com/allenai/olmocr)) | 7B VLM; olmOCR-bench 82.4 |
| PaddleOCR-VL (0.9B) | Apache-2.0 (not checked) | Official Apple Silicon route through MLX-VLM, verified on M4 ([tutorial](https://www.paddleocr.ai/v3.6.0/en/version3.x/pipeline_usage/PaddleOCR-VL-Apple-Silicon.html)) | Top-tier OmniDocBench (below) |
| pymupdf4llm | **AGPL-3.0** or Artifex commercial | Pure wheels, no ML | Fast born-digital Markdown; licence compatible with this repo |
| MarkItDown | MIT | – | PDF goes through pdfminer: plain text, no headings or tables by default, no OCR ([review](https://jimmysong.io/blog/pdf-to-markdown-open-source-deep-dive/), [PR](https://github.com/microsoft/markitdown/pull/1422)) |
| Nougat / GOT-OCR 2.0 | Nougat weights reportedly CC-BY-NC; GOT is "research use only" per its repo ([GOT-OCR2.0](https://github.com/Ucas-HaoranWei/GOT-OCR2.0)) | – | Older (2023/2024); newer models beat them |
| Chandra 2 (Datalab) | Weights OpenRAIL-M, restricted | – | olmOCR-bench 85.8 (Marker README) |

Bundling: not realistic. These tools need a Python runtime, PyTorch or MLX, and 1–30 GB of models. Licences such as Marker's and Chandra's weights also restrict use. They are reasonable as an **optional, user-installed external tool** (for example, the backend calls `mineru`/`docling`/`marker` from PATH if present). That is a separate feature and not needed for a v1.

## 4. Hosted parsers
- Mistral OCR 3: $2 per 1,000 pages, $1 per 1,000 batch ([mistral.ai](https://mistral.ai/fr/news/mistral-ocr-3/)). OmniDocBench v1.6 for "Mistral OCR" is 85.66. On olmOCR-bench the Mistral OCR API scores 72.0.
- LlamaParse v2: 1, 3, 10 or 45 credits per page by tier, at $1.25 per 1,000 credits; 10K credits a month free ([LlamaIndex pricing](https://developers.llamaindex.ai/llamaparse/general/pricing/)).
- Reducto ($0.015/credit) and Unstructured ($0.03/page): third-party figures only ([usagepricing](https://usagepricing.com/blueprint/billing-units/per-page-pricing)).
- Privacy: every learner PDF would go to an extra processor beyond the model provider, needing its own API key, retention terms and consent. This conflicts with a local, private app. The model provider's vision endpoint already sees rendered pages in the LH design, so a hosted parser adds exposure without a clear quality gain over frontier VLMs (next section).

## 5. Benchmarks
**OmniDocBench v1.6 end-to-end (repo updated 2026-09-11; [opendatalab/OmniDocBench](https://github.com/opendatalab/OmniDocBench))**. Higher Overall, formula CDM and table TEDS are better.

| Method | Overall | Formula CDM | Table TEDS |
|---|---|---|---|
| MinerU2.5-Pro | 95.75 | 97.45 | 93.42 |
| PaddleOCR-VL | 94.18 | 95.91 | 90.65 |
| MinerU-2.5 (VLM) | 93.04 | 95.77 | 87.88 |
| **Gemini 3 Pro** | 92.91 | 95.99 | 89.15 |
| **Gemini 3 Flash** | 92.62 | 95.16 | 89.29 |
| dots.ocr | 90.77 | 89.95 | 87.18 |
| Qwen3-VL-235B | 89.78 | 92.55 | 83.07 |
| GPT-5.2 | 86.59 | 88.21 | 82.95 |
| MinerU pipeline | 86.47 | 83.07 | 81.88 |
| olmOCR | 85.74 | 88.10 | 83.00 |
| Mistral OCR | 85.66 | 89.91 | 76.78 |
| Marker | 78.44 | 85.24 | 65.77 |

**olmOCR-bench** ([allenai/olmocr README](https://github.com/allenai/olmocr), v0.4.0, 2025-10-21): Chandra 0.1.0 83.1, Infinity-Parser 7B 82.5, olmOCR 82.4, PaddleOCR-VL 80.0, Marker 1.10.1 76.1, DeepSeek-OCR 75.7, MinerU 2.5.4 75.2, Mistral OCR API 72.0. The Datalab-run harness ([marker README](https://github.com/datalab-to/marker)) gives: Gemini Flash 3.5 (API) 76.4, Marker balanced 76.0, MinerU pipeline 72.7, Docling 50.3, liteparse 22.4. Scores from the two harnesses cannot be compared directly.

Reading: general frontier VLMs reading page images (Gemini 3 Flash, GPT-5.2) score about as well as dedicated OCR models and **beat every non-VLM pipeline tool**, mainly on formulas and tables. Text-layer-only extractors (liteparse-class, about pdf.js quality) are far behind on these benchmarks. Those benchmarks lean towards hard pages, though; born-digital prose is extracted well by any text layer.

## 6. Recommendation
1. **Keep LH's architecture: text layer plus page renders for a vision reader sub-agent.** The benchmarks back it. A vision-capable frontier model reading rendered pages is near the state of the art for equations and tables, and that is exactly LH's `pdf_render` path. Cheap text extraction handles triage, search and prose. This also satisfies the copy rule.
2. **Text: pdfjs-dist (pure JS), as in LH.** It carries no native code and no packaging risk. Don't use pdf-parse (old pins, mandatory addon). unpdf adds little over pdfjs-dist when we already copy LH's code.
3. **Rendering: the one real decision.** Pick one of these:
   - (a) Copy LH exactly with `@napi-rs/canvas`. It is the least code, but a 30 MB native `.node` has to ship beside the esbuild bundle and be signed and notarized. That is solvable, and it should be decided together with the open bundling question.
   - (b) Use **mupdf.js (WASM)** for rendering (`toPixmap().asPNG()`), or for both text and rendering. There is no native addon, and AGPL is compatible with this AGPL repo. This is a §11 deviation whose reason is packaging.
   - (c) Use a **Swift helper using PDFKit to render**. It ships signed with the app and has no third-party code, but it adds a cross-language seam.

   I would pick (b) if packaging the addon proves painful, and (a) otherwise.
4. **Scanned PDFs: the vision reader already covers them.** A rendered scan is read by the vision model just like a born-digital page; the only loss is `pdf_search` and extract, which return nothing. For search over scans, add an optional OCR step later. The best local option is **Apple Vision `RecognizeDocumentsRequest`** in a Swift helper: it is free, on-device and table-aware, and available on our macOS 27 target. Tesseract (liteparse-class) is weaker, and the ML converters are too heavy to bundle.
5. **Python converters (MinerU, Docling, Marker): at most an optional "use if installed" adapter later.** Don't bundle them. **Hosted parsers: don't use them** for privacy reasons. They give no clear quality gain over the vision reader we already pay for.

## Claims I could not verify
- PDFKit text quality (reading order, columns, ligatures). No evaluation found; the API names come from a summary of Apple's docs because the page body did not load.
- How Apple Vision OCR accuracy compares with Tesseract, PaddleOCR or VLMs, and whether `RecognizeDocumentsRequest` handles equations or handwriting.
- That Node under the hardened runtime loads a team-signed `@napi-rs/canvas` `.node` without extra entitlements. Not tested.
- How pdf.js and mupdf.js compare on text extraction quality. No head-to-head benchmark found.
- The Docling/granite-docling speed on Apple Silicon (~7 s/page) is labelled an estimate by its source. MinerU and PaddleOCR-VL speeds on a Mac were not found.
- The Marker/Datalab olmOCR-bench table is vendor-run. The liteparse numbers are self-reported.
- Nougat weights being CC-BY-NC (secondary source only). PaddleOCR-VL's licence was not checked.
- Reducto and Unstructured prices (third-party aggregator only). Mistral OCR 3 has no OmniDocBench row of its own; the v1.6 row is "Mistral OCR", version unspecified.
- Whether any pi-ai provider adapter accepts native PDF document input. I only grepped `types.d.ts`.
