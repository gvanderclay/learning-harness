> **Superseded on fusion and the 8-question results by `embeddings-eval2.md`:** on the frozen 49-question set no fusion beat EmbeddingGemma 2 alone on MRR@10, so the hybrid recipe below is not the decision (`decisions.md` §20).

# Local embeddings for book search: models, runtimes, storage, hosted options (2026-11-09)

Scope: everything except Apple frameworks. "Measured" = run here on an M1 Max with 64 GB RAM, Node 25.7.0, transformers.js 4.3.2 and onnxruntime-node 1.30.0. "Inferred" = my reasoning, not tested. Scripts are in `/tmp/embed-models/scripts/`, outputs in `/tmp/embed-models/out/` (`eval-all.txt` has every top-5 list), and downloads (about 1.75 GB) in `/tmp/embed-models/dl/`. No book text went to any hosted service.

## Bottom line

- **Model:** EmbeddingGemma 2, text-only path, ONNX q8. It is Apache-2.0, not gated, has an 8K context, and the text model file is 314 MB. It scored best in our test: dense retrieval found an answer in the top 5 for 8/8 queries, MRR@10 1.00. Fallback: bge-small-en-v1.5 (MIT, 33 MB, 7/8, 1 min for both books).
- **Runtime:** transformers.js in the existing Node backend, `device: "webgpu"`, `dtype: "q8"`, with a CPU fallback. Measured cost for both books: about 3 min and about 1 GB RSS on WebGPU, against about 11 min and 4 GB on CPU. Avoid the CoreML execution provider: it was slower than CPU and used 18–25 GB RSS. Avoid q4 on WebGPU: it returned NaN.
- **Storage:** a brute-force scan of a Float32Array in memory, cached to disk per book. A query takes 1.5–2 ms over 1,219 passages, so no vector database is needed.
- **Hybrid:** MiniSearch BM25 plus RRF fusion. With plain RRF (k=60), fusion did **not** beat dense search on this small test. It pushed the one paraphrase query's answer out of the top 5. Use a union that keeps each list's top few results, and build a bigger query set before tuning.
- **Reranker:** skip it. A cross-encoder gave no gain and cost 1.8–3 s per query on CPU.
- **Hosted:** the Sign in with ChatGPT docs list only `/v1/models` and `/v1/responses`, and OpenCode Go serves only chat models. OpenAI embeddings would cost under 6 cents for both books, but would need an API key and would send the book text off the machine.

## 1. Model survey

| Model (released) | English retrieval score (source) | Dims / max tokens | Download size | Licence | Measured here |
|---|---|---|---|---|---|
| **EmbeddingGemma 2** (2026-10-06), text path about 270M of 740M | MTEB(eng, v2) Mean(Task) 68.46 at 768d, 67.78 at 256d; MTEB code 78.68 vs 68.76 for EG1 ([HF card](https://huggingface.co/google/embeddinggemma-2), README fetched 2026-11-09; no retrieval sub-score published) | 768 (MRL 512/256/128) / 8,192 | ONNX text model: q8 314 MB, q4 174 MB, fp16 543 MB, fp32 1,084 MB ([onnx-community card](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX); file sizes from the HF tree API) | **Apache-2.0**, `gated:false` (HF API) | 8/8, MRR 1.00 |
| EmbeddingGemma 300M (2025) | MTEB(eng, v2) 69.67 at 768d; QAT Q8_0 69.49, Q4_0 69.31 ([HF card](https://huggingface.co/google/embeddinggemma-300m)) | 768 / 2,048 | q8 about 265 MB | **Gemma Terms of Use**; the Google repo requires accepting a licence. The onnx-community copy downloaded without a login, but the terms still apply. | 8/8, MRR 0.94 |
| Qwen3-Embedding-0.6B (2025) | MTEB(eng, v2) Mean 70.70, **Retrieval 61.83** ([HF card](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B)) | up to 1,024 (MRL) / 32K | ONNX q8 614 MB, fp32 about 2.4 GB | Apache-2.0 | 8/8, MRR 0.88; slowest; 13.4 GB peak RSS on CPU |
| bge-small-en-v1.5 (2023) | MTEB v1 Retrieval (15 tasks) 51.68; base 53.25, large 54.29 ([HF card](https://huggingface.co/BAAI/bge-small-en-v1.5)) | 384 / 512 | q8 33 MB | MIT | 7/8, MRR 0.81; fastest |
| nomic-embed-text-v1.5 | MTEB v1 average 62.28 at 768d ([HF card](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5)); retrieval sub-score not read | 768 (MRL) / 8,192 | about 137M params | Apache-2.0 | not run |
| jina-embeddings-v5-text-small (2026-02-18) | MTEB eng v2 71.7 ([HF card](https://huggingface.co/jinaai/jina-embeddings-v5-text-small)) | 1,024 / 32K | 677M params | **CC BY-NC 4.0** (non-commercial), so unsuitable | not run |
| microsoft/harrier-oss-v1-270m (2026) | MMTEB v2 66.5 ([HF card](https://huggingface.co/microsoft/harrier-oss-v1-270m)) | 640 / 32K | 270M params | MIT | not run |
| perplexity-ai/pplx-embed-v1-0.6b (2026-02) | not on the card | 1,024 / 32K, native int8 output | 0.6B params | MIT ([HF card](https://huggingface.co/perplexity-ai/pplx-embed-v1-0.6b)) | not run |
| snowflake-arctic-embed-m-v2.0, granite-embedding-english-r2, mxbai-embed-large, all-MiniLM-L6-v2, gte | Numbers seen only in blogs (e.g. [supermemory](https://supermemory.ai/blog/best-open-source-embedding-models-benchmarked-and-ranked/)); not verified | | | arctic: Apache-2.0 (HF page) | not run |

There is no single current leaderboard snapshot here. Each figure comes from the model card it cites, and MTEB v1 and v2 numbers cannot be compared with each other.

## 2. Hands-on test (measured)

**Setup.** `extract.mjs` reads both PDFs with pdfjs-dist (2.1 s total) and makes 1,219 passages of about 250 words (275,937 words). Each passage is tagged with its PDF page index; a passage that fills up mid-page continues onto the next page and keeps its start page as its tag. There are 8 queries. The ground truth is the main-treatment page ranges, found by keyword lookup, with DDIA's index pages excluded; see `scripts/config.mjs`. BM25 is MiniSearch 7.2.0 with defaults. Hybrid is RRF with k=60 over each list's top 50. A query counts as a hit if a relevant passage is in the top 5.

| Method | hit@5 | MRR@10 | P@5 | Time per query |
|---|---|---|---|---|
| BM25 (MiniSearch) | 7/8 | 0.88 | 0.55 | ~1 ms |
| bge-small q8 | 7/8 | 0.81 | 0.55 | 1.1 ms |
| EmbeddingGemma 300M q8 | 8/8 | 0.94 | 0.68 | 1.5 ms |
| Qwen3-Emb-0.6B q8 | 8/8 | 0.88 | 0.60 | 1.9 ms |
| **EmbeddingGemma 2 q8 (text)** | **8/8** | **1.00** | 0.65 | 1.5 ms |
| any model + BM25 (RRF) | 7/8 | 0.81–0.88 | 0.58–0.65 | ~2 ms |
| EG2 + BM25 → mxbai-rerank-xsmall top 20 | 7/8 | 0.83 | 0.60 | +1,821 ms |

All 8 queries are listed in `/tmp/embed-models/out/eval-all.txt`. For the queries that use the books' own wording (write skew, consistent hashing, token bucket, 2PC, leader election, read-your-writes, unique ID), every method, BM25 included, returns correct pages at rank 1–2. Example, EG2 dense: write skew → DDIA 270, 269, 227, 272, 270; token bucket → Xu 56, 55, 54, 68, 58; unique ID → Xu 112, 115, 189, 117, 129; 2PC → DDIA 377, 378, 378, 579 (index page), 381.

The paraphrase query separates the methods. "cache stampede / thundering herd when a popular key expires" uses words the books don't use (the books say "hot key" / "hot spot"):

- BM25: Xu 62, 15, 17, 213, DDIA 527. Miss.
- bge-small: DDIA 92, Xu 17, DDIA 95, Xu 215, 101. Miss.
- EmbeddingGemma 300M: Xu 73, **DDIA 227**, Xu 15, 76, 214. Hit.
- Qwen3 0.6B: Xu 73, **DDIA 227**, Xu 15, 86, DDIA 208. Hit.
- EmbeddingGemma 2: **DDIA 226**, Xu 107, DDIA 325, **227**, Xu 83. Hit.
- Every hybrid and the reranker: Xu 73, DDIA 95, Xu 105, DDIA 325, Xu 15. Miss. BM25 matches "cache", "key" and "expires" across Xu's caching pages, and with only two lists, RRF lets those outvote the dense-only hit.

Caveat: 8 queries, one judge (me), lenient page ranges. This shows the direction, not significance.

**Embedding cost for both books (1,219 passages, about 430k tokens; batch 16):**

| Model / device | Time for both books | Peak RSS | Notes |
|---|---|---|---|
| bge-small q8, CPU | 57 s (full run) | 1.3 GB | |
| bge-small, WebGPU fp32 | ~0.9 min (extrapolated from 160 passages) | 0.65 GB | min cosine vs CPU 0.992 |
| EG 300M q8, CPU | 478 s (full run) | 2.6 GB | |
| EG 300M q8, WebGPU | ~3.4 min (extrapolated) | 1.0 GB | cosine 1.0000 vs CPU |
| EG2 q8, CPU | 637 s (full run) | 4.0–4.5 GB | |
| **EG2 q8, WebGPU** | **~3.1 min** (extrapolated) | **1.0 GB** | cosine 1.0000 vs CPU |
| EG2 q4, CPU | ~10.5 min | 3.9 GB | min cosine 0.978 vs q8 |
| EG2 q4, WebGPU | ~0.6 min | 0.8 GB | **outputs NaN**, unusable |
| Qwen3 q8, CPU | 711 s (full run) | **13.4 GB** | |
| Qwen3 q8, WebGPU | ~14.8 min | 6.2 GB | min cosine 0.84 vs CPU, suspicious |
| bge-small, CoreML EP | ~6–7 min | **18–25 GB** | do not use |

A query embedding takes 20–53 ms on CPU (measured). The cached vectors take 1,219 × 768 × 4 B = 3.7 MB for both books (inferred: 1.9 MB at 384 dims after MRL truncation).

**Page numbers matter.** DDIA's PDF has page labels: `getPageLabels()` maps index 184 to printed page 162, and 227 to 205 (measured, `scripts/labels.mjs`). The book's own cross-references use printed numbers ("see 'Reading Your Own Writes' on page 162", passage at index 345). The tool should store and return both. The caller's "pp. 227, 429–430" are PDF indices. Xu's PDF has no labels.

## 3. Runtimes and packaging

- **transformers.js 4.3.2** (Apache-2.0; npm modified 2026-10-30) on onnxruntime-node (MIT; 1.31.1 is current on npm). In Node on macOS its supported devices are `coreml`, `webgpu` and `cpu` (`dist/transformers.node.mjs` around lines 12585–12601), and it runs the EG2 multimodal ONNX text-only once the vision and audio configs are removed (onnx-community card). Packaging cost: the onnxruntime-node npm package is 307 MB unpacked for all platforms. darwin/arm64 needs only `onnxruntime_binding.node` (0.27 MB) plus `libonnxruntime.1.30.0.dylib` (44.6 MB), and the npm copy ships that dylib twice (85 MB). Both are Mach-O files that must be signed with the app's Team ID under hardened runtime and library validation (inferred, standard notarization practice). It has a `postinstall` script (`onnxruntime-node/package.json:21`). It also pulls in `sharp` and `@img` (about 28 MB), which text-only use doesn't need; whether they can be pruned is untested. Maturity: widely used; the WebGPU path in Node is newer (v4, 2026, [HF blog](https://huggingface.co/blog/transformersjs-v4)) and gave NaN at q4 here.
- **node-llama-cpp 3.22.3** (MIT): Metal prebuild `@node-llama-cpp/mac-arm64-metal` is 19 MB unpacked, and it has an embedding API plus `createRankingContext` for rerankers ([guide](https://node-llama-cpp.withcat.ai/guide/embedding)). GGUF builds of EG2 exist (`ggml-org/embeddinggemma-2-GGUF`, `unsloth/embeddinggemma-2-GGUF`, HF API). It is a smaller native footprint than ONNX Runtime and probably fast on Metal. **Not measured here.** It is the main alternative if WebGPU proves flaky.
- **Ollama** (user-installed): its library has `embeddinggemma-2`, `qwen3-embedding`, `nomic-embed-text` and others ([ollama.com/search?c=embedding](https://ollama.com/search?c=embedding)). It adds a dependency the user must install and keep running; better as an optional backend than a default (inferred).
- **MLX / mlx-swift:** the MLXEmbedders library product is in `mlx-swift-lm` (SPI build of 2026-05-23), and `mlx-community/embeddinggemma-2-8bit` exists (HF API). This would put embedding in Swift while search lives in Node, so it needs an IPC shape for vectors. Not tested.
- **Core ML conversions** (e.g. `jkrukowski/swift-embeddings`, MLTensor, BERT-family only, last release 0.0.16 dated 2025-05-07 per [swiftpackageregistry](https://swiftpackageregistry.com/jkrukowski/swift-embeddings)): no Gemma support found. The ORT CoreML EP measured badly (above).

## 4. Storage, BM25, fusion, rerank

- **Brute force is enough.** Measured 1.1–2.2 ms per query in plain JS loops over 1,219 vectors. Inferred: linear scaling keeps it under about 20 ms up to roughly 10–20k passages (10–20 books). Persist per book as `<sha256(pdf)>/<modelId@revision>/<dtype>/<chunkerVersion>.f32` plus a JSON with page, label and text offsets.
- **Only at around 100k+ passages, or with filtering needs:** sqlite-vec 0.1.9 (MIT/Apache, darwin-arm64 binary 162 KB, pre-1.0, brute force). It loads into Node 24's built-in `node:sqlite` (Stability 1.2 release candidate since v24.15.0; `loadExtension` needs `allowExtension: true`, [Node docs](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)). LanceDB 0.41.0 is 262 MB unpacked for darwin-arm64, too heavy. hnswlib-node 3.0.0 was last published 2024-03 and is stale; usearch 2.26.5 is active. (npm metadata, checked 2026-11-09.)
- **BM25:** MiniSearch 7.2.0 (MIT, last published 2025-09) indexed both books in about 250 ms (measured) and needs no native code. Alternatives: Orama 3.1.18 (Apache-2.0, has built-in hybrid search), and wink-bm25-text-search 3.1.2 (last published 2022). LearnHarness already hand-rolls BM25 (k1=1.2, b=0.75) in `learnharness/src/core/proposition-candidates.ts:66-73`; copying that may suit the copy rule better than adding a dependency.
- **Fusion:** plain RRF (k=60) lost the paraphrase hit in every model (measured). Recommendation (inferred from the lists above, not run as its own method): return the union of dense top 3 and BM25 top 3, then fill to k by RRF, and label each result with the method(s) that found it. Alternatively, let the agent choose `mode: meaning | words`. Down-weight or tag back-matter (index pages such as DDIA 579 and 610 appear in BM25 and dense results).
- **Rerank:** mxbai-rerank-xsmall-v1 (87 MB q8) on the hybrid top 20 gave no gain and cost 1.8–3.0 s per query on CPU (measured). Not worth it at this scale. The calling LLM already reads the passages and acts as the reranker.

## 5. Hosted embeddings

- **Sign in with ChatGPT:** the [models-and-inference page](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) names only `GET /v1/models` and `POST /v1/responses`. The [preview limitations page](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) covers only Responses fields, lists file search and the Files upload API as unsupported, and does not mention embeddings. Neither page is dated. pi-ai 1.4.0 has no embeddings code: `grep -ril embedding` over `packages/models/node_modules/@earendil-works/pi-ai/dist` finds nothing. Its SIWC flow requests scope `... resource.invoke chatgpt.tokens.use.direct` for resource `https://api.openai.com/v1` (`dist/auth/oauth/openai-chatgpt.js:18-24`). **Whether `/v1/embeddings` accepts the token is untested.** I did not call it, to avoid sending text with the user's token. Treat it as unsupported.
- **OpenCode Go:** the [docs](https://opencode.ai/docs/go/) list only chat, Responses, Messages and Google endpoints. The public `https://opencode.ai/zen/go/v1/models` returned 31 models, all `type: "chat"` (measured 2026-11-09). There is no embeddings endpoint.
- **OpenAI API key path:** both books are about 429k tokens. text-embedding-3-small at $0.02/1M costs about $0.009; -large at $0.13/1M about $0.056 ([pricing](https://developers.openai.com/api/docs/pricing), fetched 2026-11-09). It needs a separate API key and sends the full book text to OpenAI. The book is the learner's private, possibly copyrighted material, so local is the right default.

## 6. Recommendation for the app

1. **Shape:** a Node backend module, for example `packages/books`. It holds the pdfjs extraction (already used in LearnHarness), the passage chunker, a transformers.js embedder, a MiniSearch index and an in-memory scan. It exposes one tool such as `search_books({query, k, mode?})` that returns passages with `{book, pdfPage, printedPage, text, foundBy}`. No Swift changes beyond settings and progress UI. It follows the existing spec rule that the app owns what the backend sees (spec §10).
2. **Model and runtime:** EG2 text-only q8 through transformers.js on WebGPU, falling back to CPU if the adapter fails or the output has NaN, with a NaN check on a probe vector. Pin a Hugging Face revision and SHA-256 per file, and use the `task: search result | query:` and `title: {chapter or none} | text:` prompts from the card. Index each book once in a background job with progress shown (about 3 min for both books on WebGPU), and cache by PDF hash.
3. **Distribution:** download on first use when the learner enables book search: 314 MB plus tokenizer, saved to Application Support and verified by hash. Do not bundle it in the app: the app would grow by about 314 MB, plus about 45 MB of ORT that does need bundling. The download is a new network egress, to huggingface.co, and must be stated to the user. Offer bge-small (33 MB) as a "fast/small" option only if the owner wants one.
4. **Hybrid recipe:** as in §4: dense top 3 ∪ BM25 top 3, then RRF fill to k=8, with back-matter tagged. Also keep an exact or regex search (LearnHarness `pdf_search`, `src/agent/subagents/pdf-ops.ts:216-252`) for verbatim lookups. Before tuning, build a 30–50 query eval with known pages from these two books.
5. **Spec deviations and decisions this implies:**
   - LearnHarness has **no semantic search**. Its PDF tools are the researcher's text and regex tools (`src/agent/tools/pdf-read.ts:1-23`; `pdfSearch` is a regex in `src/agent/subagents/pdf-ops.ts:216-252`). It *removed* its embedding settings and BYOK `embeddingModel` (owner ruling 2026-09-23; `src/core/settings.ts:408-419, 766-771`). Semantic book search is therefore a deviation for spec §11, with reasons: books use different terms than learners (measured: the paraphrase query fails on BM25), and the app stays local and private.
   - The current slice refuses PDFs (spec.md:290 row; spec.md:149 for the probe). A PDF pipeline is new scope, so it needs a `decisions.md` entry and an owner go-ahead.
   - New items for `decisions.md`: the model choice and licence (EG2 Apache-2.0 avoids Gemma Terms in an AGPL app), the runtime, first-run download vs bundling, the cache location and keying, and the network egress. Books must stay inside the allowed-folders boundary (spec.md:290 row).
   - §13 "how the Node backend is bundled" gains a requirement: sign the `.node` and `.dylib` from onnxruntime-node (or node-llama-cpp) inside the app.

## Claims I could not verify

- Whether `POST /v1/embeddings` accepts a Sign in with ChatGPT token: not called; the docs are silent.
- MTEB retrieval sub-scores for EmbeddingGemma 1 and 2 (the cards give only Mean(Task)). All scores for arctic-embed v2, granite-r2, mxbai, MiniLM, gte and nomic's retrieval come from blogs or memory.
- That the pruned ORT darwin/arm64 binaries pass notarization and library validation inside the app bundle, and whether `sharp` can be dropped from transformers.js.
- node-llama-cpp, Ollama and MLX speed and quality with EG2 GGUF/MLX builds (not run).
- WebGPU timings are extrapolated from 160 passages; full-book WebGPU runs were not done. The CPU runs partly overlapped with other jobs (bge rerank and download), so they may be slightly pessimistic.
- Whether the WebGPU q4 NaN is a bug in the EG2 q4 export or in onnxruntime-node 1.30, and whether it occurs on other Macs. Likewise Qwen3's 0.84 cosine on WebGPU.
- The scaling estimate (brute force under about 20 ms to 10–20k passages) is extrapolation.
- The "union top-3 + RRF" fusion is inferred from the lists, not run as its own method; the quality conclusions rest on 8 queries.
- The Gemma Terms obligations for EmbeddingGemma 1 (use restrictions, passing on notices) are from general knowledge; I did not reread the terms.
