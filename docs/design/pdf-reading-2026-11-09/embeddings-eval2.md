# Book search eval 2: 49 frozen questions, dense vs BM25 vs fusion, llama.cpp on Metal (2026-11-09)

Machine: M1 Max, 64 GB. System Node is v25.7.0 (not 24). transformers.js 4.3.2 and MiniSearch 7.2.0 were loaded by absolute path from the earlier `/tmp/embed-models/dl/` install. llama.cpp is Homebrew `llama-server` 0.8.0 (build 11960). No book text left the machine. No repo files changed. The owner's three llama-server processes (ports 8012, 59618 and 65145) were not touched. Mine ran on 127.0.0.1:18431 and is now stopped.

Files:
- `/tmp/embed-eval2/questions.json`: the frozen set (read-only, sha256 `22821b13…aa313b`). It was frozen at 15:57:47, before the first retrieval output at 15:58:42.
- `/tmp/embed-eval2/questions.src.mjs`: the source of the set, with how each label was found.
- `/tmp/embed-eval2/per-question.md`: every question with its labels, how they were found, the rank under 11 methods, the top-1 scores, and EG2's top 5.
- `/tmp/embed-eval2/out/run2/`: `perq-*.tsv` (top 5 for each method and question), `ranks.tsv` and `summary.json`.
- `/tmp/embed-eval2/scripts/`: all scripts.
- `/tmp/embed-eval2/dl/gguf/`: the two GGUF files (929 MB).

## Bottom line

- **Model: EmbeddingGemma 2.** Qwen3-Embedding-0.6B scored slightly higher (MRR 0.91 vs 0.87, hit@5 38 vs 37 of 39). It was better on 6 questions and worse on 3, which is within noise at n=39. It also costs twice the time, about three times the memory and twice the download. EG2 is the better trade.
- **Runtime: llama.cpp on Metal beats transformers.js WebGPU** (both measured on full books here):

  | | Time for both books | Memory | Download |
  |---|---|---|---|
  | llama.cpp, Metal | 74 s | 0.55 GB RSS | 310 MB GGUF |
  | transformers.js, WebGPU | 216 s | 1.1–1.4 GB RSS, 6.6 GB peak footprint | |

  The two give the same vectors (cosine 0.9998) and the same ranking quality.
- **Fusion: none of the tested fusions beat dense-only.** Plain RRF lowers MRR from 0.87 to 0.79. Union-top-3 then RRF gives 0.81. A 0.7/0.3 normalised weighted sum ties dense. Every method's hit@5 falls between 36 and 38 of 39. Use dense as the default, and keep BM25 as a separate "exact words" mode, or fuse with the 0.7/0.3 weighted sum.
- **No-answer threshold: the top-1 cosine separates well (AUC 0.99 for EG2) but the margin is thin.** At a cosine of 0.70, EG2 flags 8 of 10 out-of-book questions and keeps all 39 answerable ones. The lowest answerable question scored 0.703. Use it as a soft "probably not in the books" hint shown to the tutor, not as a hard filter.

## Step 1: the question set (frozen before any retrieval)

There are 49 questions, all drawn from P0 topics in the roadmap README (Databases, System Architecture, System Design, Scalability):

| Type | Count | Share | Notes |
|---|---|---|---|
| Books' own terms | 18 | 37% | e.g. "What is write skew…", "token bucket", "fencing tokens" |
| Learner or interview phrasing | 21 | 43% | e.g. "user refreshes and sees the old profile" (read-your-writes), "customer charged twice on retry" (idempotence), "celebrity overloading one server" (hot spots) |
| Not in the books | 10 | 20% | OAuth PKCE, JWT key rotation, circuit breaker, distributed tracing, ISP/SOLID, HNSW, bcrypt/Argon2, cache stampede, Kubernetes probes, Strategy vs Observer |

How the labels were found:
1. I dumped every page's text with pdfjs into `pages/*.json`, and took the PDF outlines with page indices.
2. For each question I found candidates from the outline section, regex hits and, for DDIA, the back-of-book index. I checked the index offset: printed page + 22 = PDF page. For example, the index entry "write skew 246-251" maps to PDF pages 268–273.
3. I then read the candidate pages' text (`scripts/page.mjs`) and trimmed or extended the ranges.

Xu has no back-of-book index, so its labels come from the outline plus reading. For each "not in the books" question I ran regex checks on both books and recorded any passing mentions or lexical traps. For example, DDIA pp. 330–331 use "liveness" for safety and liveness properties, not Kubernetes probes.

Post-run label audit (I did not change the frozen labels): reading the dense misses showed I under-labelled three questions:
- **L02:** DDIA p.545 (deduplicating a money transfer by request ID) answers it.
- **L16:** DDIA p.112 is the start of "Transaction Processing or Analytics?".
- **L07:** DDIA p.522 (unbundling: keeping indexes in sync) is arguably relevant.

All three would raise the dense scores, not BM25's. The tables below use the frozen labels.

## Step 2: retrieval results (1,219 passages; 39 answerable questions)

R@10 is passage recall capped at min(10, number of relevant passages).

| Method | hit@5 (all) | MRR@10 | R@10 | Book terms hit@5 / MRR | Learner phrasing hit@5 / MRR |
|---|---|---|---|---|---|
| BM25 (MiniSearch defaults, as before) | 27/39 | 0.50 | 0.33 | 16/18 / 0.68 | 11/21 / 0.36 |
| BM25 + stop-words | 31/39 | 0.62 | 0.35 | 17/18 / 0.82 | 14/21 / 0.46 |
| **EG2 (ONNX q8)** | **37/39** | **0.87** | **0.58** | 18/18 / 1.00 | 19/21 / 0.76 |
| EG2 (llama.cpp Q8_0) | 37/39 | 0.87 | 0.58 | 18/18 / 1.00 | 19/21 / 0.77 |
| **Qwen3-0.6B (llama.cpp Q8_0)** | **38/39** | **0.91** | 0.57 | 18/18 / 1.00 | 20/21 / 0.83 |
| Qwen3-0.6B (ONNX q8, cached vectors) | 37/39 | 0.89 | 0.53 | 18/18 / 0.97 | 19/21 / 0.81 |
| EG2 + BM25, RRF k=60 | 36/39 | 0.79 | 0.50 | 18/18 / 0.88 | 18/21 / 0.71 |
| EG2 + BM25, union top-3 then RRF | 37/39 | 0.81 | 0.51 | 18/18 / 0.88 | 19/21 / 0.75 |
| EG2 + BM25-stop, union top-3 then RRF | 38/39 | 0.82 | 0.50 | 18/18 / 0.94 | 20/21 / 0.72 |
| EG2 + BM25, min-max weighted sum 0.5/0.5 | 38/39 | 0.80 | 0.51 | 18/18 / 0.94 | 20/21 / 0.69 |
| EG2 + BM25, min-max weighted sum 0.7/0.3 | 37/39 | 0.87 | 0.56 | 18/18 / 1.00 | 19/21 / 0.76 |
| EG2 + Qwen3 + BM25, RRF | 38/39 | 0.87 | 0.53 | 18/18 / 1.00 | 20/21 / 0.75 |

Qwen3 fusions follow the same pattern; see `summary.json`.

Paired question-by-question comparison (first-relevant rank, capped at 11):
- EG2 vs EG2+BM25 RRF: dense was better on 10 questions and worse on 6. Union-top-3: better on 10, worse on 4. Weighted sum 0.7/0.3: better on 3, worse on 4.
- EG2 vs BM25 with stop-words: better on 18, worse on 2.

Most fusion losses are a correct rank 1 pushed to 2 or 3. In a few, the drop is larger: L03 goes from 1 to 9 and L06 from 1 to 5, because Xu's sharding pages and the general "concurrent edits" vocabulary outvote the right pages. The fusion gains are L01, L02, L07, L15 and L16. In L16 ("reporting queries over billions of sales rows"), BM25 reaches the column-store pages at rank 2, while EG2 alone has them at rank 6.

**Both earlier reports were right in their own way.** BM25 does well when the learner uses the book's words (16–17 of 18). It fails on learner phrasing (11–14 of 21). Examples:
- L06 "one person's change silently disappears" (lost update): BM25 rank 44, dense rank 1.
- L03 "users table too big for one server" (sharding): BM25 rank 30, dense rank 1.

**Questions every method finds hard:**
- L18 "queued job, worker crashes halfway" (acknowledgement and redelivery, DDIA 467–468): EG2 ranks it 10th, Qwen3 30th, BM25 26–30th.
- L16 (above).

**No-answer questions, top-1 score:**

| Method | AUC (answered vs none) | Answered: min / 10th pct / median | None: min / median / max | None below the lowest answered |
|---|---|---|---|---|
| EG2 | 0.99 | 0.703 / 0.720 / 0.795 | 0.640 / 0.671 / 0.712 | 8/10 |
| Qwen3 (llama.cpp) | 0.98 | 0.472 / 0.582 / 0.704 | 0.367 / 0.425 / 0.605 | 7/10 |
| BM25 + stop-words | 0.91 | 21 / 61 / 107 | 20 / 33 / 90 | 1/10 |

The two out-of-book questions that pass the cutoff are N08 (cache stampede: EG2 returns Xu p.15, the cache "expiration policy" page, which is a fair near-miss) and N03 (circuit breaker: it returns pages that mention cascading failures). The lowest-scoring answerable questions are learner phrasings (L02 0.703, L18 0.718, L16 0.719, L01 0.720). A hard cutoff tuned on these 49 questions would therefore start dropping real paraphrased questions on new data. BM25 scores cannot be used as a threshold.

## Step 3: llama.cpp on the GPU (measured)

GGUF files (SHA-256 checked against the Hugging Face LFS oids):
- `ggml-org/embeddinggemma-2-GGUF` Q8_0, 310 MB. ggml-org is the llama.cpp org's automated conversion of `google/embeddinggemma-2`; Google has no GGUF repo that I could access.
- `Qwen/Qwen3-Embedding-0.6B-GGUF` Q8_0, 639 MB, from the model author.

Server: `llama-server --embeddings -ngl 99 -c 8192 -b 2048 -ub 2048 -np 4` (plus `--pooling last` for Qwen3). Each request carried 16 passages to `/v1/embeddings` with the same prefixes as the ONNX runs. The times include HTTP and JSON overhead.

| Runtime / model | Both books (1,219 passages) | Query | Memory | Same as ONNX? |
|---|---|---|---|---|
| **llama.cpp Metal, EG2 Q8_0** | **74 s** (83 s at batch 64) | 20–22 ms | 0.55 GB RSS, 150–161 MB physical footprint (weights are memory-mapped) | cosine 0.9998–0.9999; same metrics (37/39, 0.87) |
| llama.cpp Metal, Qwen3 Q8_0 | 155 s | 23 ms | 1.67 GB RSS, 1.0 GB footprint | see below |
| transformers.js WebGPU, EG2 q8 (full run, new) | 216 s, plus 1 s load | – | 1.07 GB RSS in-process, 1.40 GB max RSS, **6.6 GB peak footprint** | cosine 1.0000 vs CPU, no NaN |
| transformers.js CPU, EG2 q8 (earlier report) | 637 s | 33 ms | 4.5 GB | reference |

**Qwen3 in ONNX q8 is not faithful.** The cached ONNX passage vectors differ from the same passages embedded one at a time (cosine 0.86–0.92). They also differ from llama.cpp's vectors (cosine about 0.85), and llama.cpp's query vectors differ from the ONNX single-input ones by 0.74–0.88. Padding is not the cause: the tokenizer pads on the left and appends EOS, and even unpadded rows change when batched. I infer, without checking the graph, that q8 dynamic activation quantisation is used with per-batch scales. That would also explain the earlier report's "0.84 cosine on WebGPU". EG2's q8 export has no such problem: batched and single give cosine 1.0000. Ranking still came out close (ONNX 0.89 vs llama.cpp 0.91 MRR), but use Qwen3 through llama.cpp if it is ever chosen.

## Step 4: recommendation

1. **Model: EmbeddingGemma 2** (Apache-2.0, 768 dimensions, 310 MB Q8_0).
   - Measured: equal to Qwen3 on book-term questions; 1–2 questions behind on learner phrasing; half the time, memory and download.
   - Keep Qwen3-0.6B as the option if a larger set shows its learner-phrasing lead is real.
2. **Runtime: llama.cpp (Metal).**
   - Measured: 3× faster than transformers.js WebGPU and 9× faster than CPU, with far less memory, and the same vectors.
   - Inferred: inside the app this means **node-llama-cpp** (Metal prebuild, about 19 MB) or a bundled `llama-server` binary. I measured only the Homebrew `llama-server`, not node-llama-cpp. node-llama-cpp wraps the same library, so similar speed is likely but unverified.
   - transformers.js WebGPU stays a workable fallback with no native addon beyond ORT. It needs the NaN probe noted earlier.
   - Do not rely on the owner's own llama-server instances. The app should own its process or library.
3. **Search: dense-first.** Return EG2's top k. Add BM25 (with a stop-word list) as either:
   - a separate `mode: "words"` for exact terms, or
   - a 0.7/0.3 min-max weighted sum. It is neutral here and protects the L16-type case only slightly.

   Neither RRF nor union-top-3 earned its place on this set (MRR −0.06 to −0.08, the same hit@5). This reverses the earlier report's inferred "union top-3" recipe.
4. **"Not in the books": show a confidence hint, not a cutoff.** When EG2's top-1 cosine is below about 0.70–0.72, label the results as "weak match; the books may not cover this" and let the tutor decide. The threshold depends on the model, the prompt prefixes and the chunker, so recalibrate it whenever any of them changes.
5. **Caveats:**
   - n=39 answerable questions. One question moves hit@5 by 2.6 points, and most method differences here are 1–3 questions.
   - I wrote and labelled the questions myself. They were frozen before any run, but the same person chose topics the books cover.
   - Labels err towards under-labelling (three misses found after the run, all of which hurt dense).
   - There are no verbatim-lookup questions (figure numbers, product names such as "Bitcask"), where BM25 should beat dense.
   - Only two books, both technical English.

## Not verified

- node-llama-cpp speed, memory and packaging or signing inside the app. Only Homebrew `llama-server` was measured.
- That the Qwen3 ONNX mismatch comes from dynamic activation quantisation. This is inferred from the batch-dependence, not from inspecting the ONNX graph. I did not test which Qwen3 path is "true" against a full-precision reference (the f16 GGUF and ONNX fp32 were over the download budget). So "llama.cpp Qwen3 is the faithful one" is an inference.
- Whether the 0.70 EG2 threshold holds on other books, other chunk sizes or other question writers.
- Whether the Metal footprint figures (from `footprint`) capture all GPU-side allocations for llama.cpp. RSS and footprint differ a lot because of memory-mapped weights.
- Fusion with other weights or k values. I deliberately did not tune them on this set; only 0.5/0.5 and 0.7/0.3 were run.
- Node 24 specifically: the runs used Node 25.7.0.
- The labels of the passing-mention pages for "not in the books" questions (for example, DDIA 154's one OAuth mention) were judged by me as "does not answer".
