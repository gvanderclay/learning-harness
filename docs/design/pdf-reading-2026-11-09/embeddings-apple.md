# Apple on-device text embeddings for book retrieval (2026-11-09)

Machine: macOS 27.0.1 (26A434), Apple M1 Max, 64 GB, Swift 6.4.2, Xcode SDK MacOSX27.2. No repo files changed. Scripts and outputs are in `/tmp/embed-apple/`. No book text was sent to any network service. No asset downloads were triggered, because the Latin contextual model was already installed.

## Bottom line
**Apple's on-device embeddings are not good enough for retrieval over technical English books.** On 13 known-answer queries over DDIA and Alex Xu (1,219 passages), plain BM25 found a correct page in the top 5 for 11 of 13 queries. NLEmbedding.sentenceEmbedding got 5 of 13 and NLContextualEmbedding (mean-pooled) got 6 of 13. Adding either one to BM25 in a hybrid made results *worse* than BM25 alone (7 and 9 of 13). Apple offers no retrieval-trained text embedding API. Foundation Models only generates text. The one semantic-search API, Spotlight, is a black box tied to Core Spotlight. Recommendation: use an open retrieval-trained embedding model (for example through MLX Swift or Core ML) with BM25, or ship BM25 alone first.

## 1. NaturalLanguage
- `NLEmbedding.sentenceEmbedding(for:)` (macOS 11+), `wordEmbedding(for:)` (10.15+). See SDK `NaturalLanguage.framework/Headers/NLEmbedding.h:22-26`. **Measured:** sentence model dim=512, revision 1 is the only revision. Word model dim=300, vocab 57,171. No new NLEmbedding APIs since macOS 11 (header checked, no 26/27 availability).
- `NLContextualEmbedding` (macOS 14+, `NLContextualEmbedding.h:39`). This is a BERT model trained as a masked language model. There are 3 models (Latin, Cyrillic, CJK) covering 27 languages, with assets downloaded on demand via `hasAvailableAssets` / `requestAssets` (`.h:174-203`) (WWDC23 "Explore Natural Language multilingual models", https://developer.apple.com/videos/play/wwdc2023/10042/, fetched 2026-11-09). Apple presents it as an input layer for Create ML or PyTorch training. Apple says nothing about sentence vectors, pooling or similarity search.
  - **Measured:** Latin model dim=512, `maximumSequenceLength`=256 tokens, 20 languages, revision 1. Assets were already present for Latin and CJK but not for Cyrillic, Arabic or Devanagari. The output is per-token vectors only (`enumerateTokenVectors`, `.h:236`), so you have to pool them yourself. I used the mean. Text past 256 tokens is **silently truncated**: a 335-word passage gave sequenceLength=256, and 1,111 of the 1,219 passages of about 226 words were cut.
- No newer NaturalLanguage embedding API in the macOS 27.2 SDK. The headers are unchanged and there is no Swift overlay with new types.

## 2. Foundation Models / Spotlight
- **FoundationModels has no text embedding API.** I grepped `FoundationModels.swiftinterface` (3,831 lines, SDK 27.2). It contains no embedding, vector or retrieval types. The only "Embedding" symbols in the .tbd are `Transcript.AudioEmbeddingSegment_V1`, which is audio input. The WWDC26 summary (https://dev.to/hariharanjagan/whats-new-in-apples-foundation-models-framework-at-wwdc-2026-5227, fetched 2026-11-09) also lists no embedding API.
- **New in macOS 27: `SpotlightSearchTool`** (`_CoreSpotlight_FoundationModels.swiftinterface:330-395`, `@available(macOS 27.0)`). It is a Foundation Models `Tool` that lets a model (the system model or another `LanguageModel`) search the app's Core Spotlight index. It has `sources: [.coreSpotlight | .files]`, with `FileSource.scopes: [URL]` at `:23-31`. It also has a `GuidanceProfile(textMatch:, similarityMatch:, …)` at `:203-212`, custom pipeline stages, and a `searchResults` AsyncSequence of `ScoredSearchableItem`. WWDC26 session 246 "LLM search using Core Spotlight" (https://developer.apple.com/videos/play/wwdc2026/246/, fetched 2026-11-09) says it offers "semantic search over text" against "the semantic index". The content must be donated as `CSSearchableItem`s, and full text "is stored in a highly-compact representation that can be searched, but not recovered", so the app must hand text back through `CSSearchableIndexDelegate.searchableItems(forIdentifiers:)`.
- `CSUserQuery` (macOS 15+) has semantic search over the app's own index by default (`disableSemanticSearch`, `CSUserQuery.h:31`; `prepare`, `:50`). Passages could be indexed as CSSearchableItems that carry a page attribute.
- What this means for us: Spotlight is the only Apple semantic retrieval over our own data. It does not return vectors, so we cannot inspect the scores, combine it with our own BM25 or cache it with the book. It is also driven by an LLM tool call. **I have not tested its quality.** A test needs a signed app bundle that has a Spotlight index. The SDK also contains private `_MDItemPrimaryTextEmbedding` symbols in `CoreSpotlight.tbd`, which suggests Spotlight embeds text internally, but there is no public access.

## 3. Core ML / MLX paths (summary only)
- Core ML runs converted embedding models; `MLTensor` (macOS 15+) is enough for BERT-style models. One package that uses it is swift-embeddings (https://github.com/jkrukowski/swift-embeddings, a community package).
- MLX Swift: `MLXEmbedders` (BERT and Nomic-style models, pooling, normalisation) is in Apple's ml-explore Swift repos (mlx-swift-examples, now possibly mlx-swift-lm). Community packages build on it: VecturaKit, mzbac/mlx.embeddings (Qwen3-Embedding). Sources are search snippets only (2026-11-09). Another agent covers this in depth.

## 4. Hands-on test (measured)
Setup:
- `passages.mjs` uses pdfjs and splits each page into passages of about 250 words that never cross pages. Result: 1,219 passages (DDIA and Xu), extracted in 1.7 s.
- `embed.swift` is built with `swiftc -O` and run from the CLI.
- Page numbers below are PDF page indexes. For DDIA, printed page = PDF page - 22.
- The relevant pages for each query come from keyword-density checks, for example DDIA hot spots pp. 223-227 and 429-430, write skew 268-275, 2PC 375-383, read-your-writes 184-186, Xu rate limiter 50-62, consistent hashing 71-90, unique IDs 108-120.
- There were 8 queries from the brief and 5 paraphrases with little word overlap ("P-").

Cost of embedding both books (1,219 passages):

| Method | Wall time | Peak memory | Query embed |
|---|---|---|---|
| NLEmbedding.sentenceEmbedding | 143 s (about 117 ms per passage) | 230 MB | 4 ms |
| NLContextualEmbedding, mean-pooled | 57 s (47 ms per passage), model load 0.09 s | 337 MB | 13 ms |
| Contextual, 120-word windows averaged | 97 s | 382 MB | – |
| Sentence embedding per sentence, max-sim (12,551 sentences) | 199 s | about 210 MB RSS | – |

Results (hit@5 / MRR@20 over 13 queries):

| Method | hit@5 | MRR |
|---|---|---|
| BM25 (my Swift implementation) | **11/13** | **0.67** |
| NLEmbedding.sentenceEmbedding | 5/13 | 0.27 |
| NLContextualEmbedding, mean | 6/13 | 0.29 |
| Contextual, windowed | 2/13 | 0.16 |
| Sentence-level max-sim | 6/13 | 0.34 |
| Mean-centred vectors | sentence 2/13, contextual no gain | |
| Hybrid RRF, BM25 + sentence | 7/13 | 0.44 |
| Hybrid RRF, BM25 + contextual | 9/13 | 0.56–0.61 |

Top 5 for selected queries (`*` = relevant). Full output is in `/tmp/embed-apple/eval1.txt` and `sentmax.txt`.

| Query | BM25 | Sentence | Contextual |
|---|---|---|---|
| cache stampede / thundering herd | S18 S62 S16 S175 D318 (none in top 20) | D3 S221 D285 S266 D549 | S241 D577 D501 D500 D393 (first hit @9) |
| write skew | D270* D579 D269* D606 D362 | D3 S170 S105 S45 S144 | S241 D497 S170 S107 D11 |
| consistent hashing | S86* S85* S75* S71* D226* | D21 D3 S71* S11 D14 | D395 D97 D579 D576 D497 |
| rate limiter token bucket | S54* S68 S57* S56* S69 | S56* S247 D594 S51* S52* | S58* S56* D578 S55* S57* |
| two-phase commit | D378* D580 D377* D379* D610 | D580 D377* S70 S11 D380* | D580 D279 S107 S105 S241 |
| leader election | D352* D390* D389* D179 D390* | D390* D574 D163 D389* D292 | D497 D69 D579 D390* D390* |
| read-your-writes consistency | S92 D345 S96 D185* D373 | none in top 20 | none in top 20 |
| unique ID generation | S114* S117* S110* S128 D589 | S231 S207 D3 S224 S235 | none in top 20 |
| P: user sees own update after submitting a form | D540 D184* D185* … | none in top 20 | D540 D143 D200 D257 D185* |
| P: atomically commit across several databases | D396 D383* … | first hit @13 | D514 D545 D376* D376* D383* |
| P: adding a node moves few keys | S83* S82* S77* | none in top 20 | none in top 20 |
| P: many requests hit DB when popular item missing from cache | none | none | S259 D227* … |

My judgement:
- Both Apple vectors are pulled to "hub" passages that match nearly every query: the table of contents (D3), the index (D579, D497) and Xu chapter intros (S170, S241). This is typical of embeddings that were not trained for retrieval.
- The sentence model often misses even when the exact term is in the query ("write skew", "unique ID").
- Contextual mean-pooling is slightly better on the paraphrased queries (it found D227 for the stampede paraphrase), but it is unreliable.
- Neither model fixes the vocabulary-mismatch cases we care about, such as thundering herd → hot key.
- Both are also slow: the sentence model takes about 2.4 min for two books, against 1.7 s for BM25.
- **Neither model is good enough as the semantic half of a hybrid.**

## 5. Recommendation
- **Use an open retrieval-trained embedding model** (small BGE, E5, GTE, Nomic or Qwen3-Embedding class; another agent is choosing) **with BM25 through RRF**. Keep BM25 as the floor, since it already does well on technical terms.
- I do not recommend NLEmbedding or NLContextualEmbedding, even as a fallback.
- Integration shape: Apple's frameworks are reachable only from Swift, and so are MLX Swift and Core ML.
  - If the model is open, the runtime choice is between an ONNX/transformers.js-style runtime in the Node backend and a Swift helper. That decision belongs to the open-model study.
  - If we did use Apple's API, it would need a small Swift CLI helper or an in-app service speaking JSON over stdio. The embed loop is single-threaded CPU work and should run off the main actor, with vectors cached per book hash and model identifier and revision.
  - Pin `NLContextualEmbedding.modelIdentifier` and revision in the cache key, because assets can change.
- macOS constraints:
  - NLEmbedding: 11+. NLContextualEmbedding: 14+, with possible asset download. CSUserQuery semantic search: 15+. SpotlightSearchTool: 27+. All are fine for our 27.0 target.
  - SpotlightSearchTool also needs a Foundation Models session, Core Spotlight donation and app sandbox scopes. It returns no vectors or scores we control, so it cannot serve as the semantic half of our own hybrid.

## Claims not verified
- How good Spotlight/`SpotlightSearchTool`/`CSUserQuery` semantic search is, and whether it needs Apple Intelligence to be enabled. I did not run it.
- Whether `SpotlightSearchTool.searchResults` can be used without an LLM tool call.
- Whether `.files` sources index PDF body text page by page.
- What model backs NLEmbedding.sentenceEmbedding, and whether NLContextualEmbedding runs on the ANE or the CPU. The high sys time suggests CPU for the sentence model, which is inferred only.
- The current repo home and model list of MLXEmbedders, and the swift-embeddings details. These come from search snippets only.
- Whether the WWDC26 dev.to summary is accurate on non-SDK points (PCC models, `fm` CLI).
- The relevant-page sets are my keyword-based judgement, not expert labels, so the absolute scores are approximate. The gap between BM25 and the Apple embeddings is large enough that this does not change the conclusion.
