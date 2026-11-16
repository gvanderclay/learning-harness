# 04 — How much source material the builder can read

Research subagent, read-only, 16 Nov 2026. Written to `.scratch/reports/` because the
explorer profile denies writes everywhere else; the coordinator should move it to
`.scratch/wayfinder/curriculum-builder/research/04-reading-capacity.md`.

## Answer

**The reading tools are bounded per call, not per run, and the app's own compaction caps
what one run can hold at 150,000 tokens whatever model is selected.** That single number,
not the model's context window, decides whether a whole source fits.

1. **Local text.** One `read` returns at most 2,000 lines or 50 KiB, whichever comes first
   (`packages/sources/src/text.ts:8` for the byte cap, `:237` for the line cap;
   `readTextSlice` applies both). `ls` 500 entries, `find` 1,000 results, `grep` 100
   matches, each also 50 KiB; walks stop after 10 s (`packages/sources/src/tools.ts:63-66`,
   `text.ts:11`). A file bigger than 50 KiB needs several calls with `offset`.
2. **PDF.** The `pdf` tool takes a path and a *question*, runs a reader sub-agent, and
   returns a **brief of 2–6 sentences with page citations**, never the page text
   (`packages/pdf-reader/src/instructions.ts:40-42`, `packages/session/src/pdf.ts:99`).
   Inside one call: 14 model requests maximum, 24,000 characters per extract, 6 rendered
   pages, 40 search hits, 10 semantic passages (`packages/pdf-reader/src/index.ts:70-72`,
   `:290`, `packages/pdf-reader/src/tools.ts:64,74-77`). The whole book is stored on disk
   (per-page markdown + raw text + outline, keyed by content hash) and is searchable by
   exact words and by meaning, but it is never loaded into the tutor's context.
3. **Web.** `web_fetch` returns the full page markdown with **no app-side cap**
   (`packages/web/src/index.ts:51` — "No shell, timeout or output cap";
   `packages/session/src/web.ts:84-86` returns `wrapper + page.markdown` unchanged). The
   only ceiling is Ketch's silent 20 MiB read and the owner's Ketch `limit: 5` search
   default (`docs/web-reading-plan.md:37-38,154`). No result cap, domain list, quota or
   phase restriction (`docs/web-reading-plan.md:140`).
4. **Per-run bound.** There is no step cap in the agent loop or in `packages/session`
   (searched: no `maxSteps`/`maxTurns` in `pi-agent-core@1.5.2/dist/agent-loop.js` or
   `packages/session/src`). The figure maker has its own eight-round bound
   (`docs/spec.md:428`). The real reading bound is compaction: before every request the run
   checks `min(150,000, contextWindow − 16,384)` tokens and, when over, summarizes and
   keeps ~20,000 recent tokens (`packages/session/src/compaction-core.ts:15-17,78-84`;
   `docs/spec.md` §6.6). A run can therefore read without limit but cannot *see* more than
   ~150k tokens at once: older text becomes a summary.
5. **Consequence for the builder.** A source of up to ~150k tokens (≈600 KB of text, ≈100k
   words) can be read and held in one view. Above that — a 500-page book, a 100-page course
   site — a single run must either compact (losing verbatim access) or be staged: outline
   or index first, then one part per run. The PDF reader already works this way.
6. **Which model.** Any configured model with a window ≥166,384 gets the same 150k working
   ceiling, so a bigger window buys nothing inside one run. The choice is price and
   thinking, not context. Reading and figures must accept images
   (`packages/models/src/settings.ts:132`), which excludes the text-only
   `mistral/deepseek-v4-1-flash-1017` that is the current tutor.
7. **Where it runs.** PDF reading, web reads and figures are awaited inside the turn, not
   background jobs (`docs/spec.md` §6.5). A whole-book or whole-site read therefore holds
   one turn open for the whole time.

## Evidence

### Measured folder sizes (this machine, this session)

```
~/workspace/SDE-Interview-and-Prep-Roadmap
  68 files, 47 .md, 11,684 lines, 82,149 words, 574,901 bytes
~/workspace/system-design-primer
  136 files, 22 .md, 13,155 lines, 48,184 words, 757,788 bytes
  largest file README.md 109,830 bytes
```

Both are in `~/Library/Application Support/dev.learningharness.app/allowed-folders.json`
(the other two are `front-end-interview-handbook`, 141 files, and
`Android-Interview-Questions`).

### Measured book stores (this machine, this session)

```
pdf-store/3480da…/text.json  3,024,462 bytes  "pageCount":613   (Kleppmann, DDIA)
pdf-store/1556d7…/text.json    622,279 bytes  "pageCount":269   (Xu)
```

`docs/decisions.md:916` records Kleppmann as 613 pages;
`.scratch/reports/pdf-step1-implementation.md:256-257` records 613 and 269 pages with
1,576,288 and 327,583 entry bytes at the older schema. The JSON holds `markdown` and
`rawText` per page plus fields (`packages/sources/src/pdf-store.ts:56-88`), so readable
text is roughly 40–45% of the file: ~2,000 chars/page for Kleppmann, ~1,000 for the
diagram-heavy Xu.

### Arithmetic

Estimator is the app's own: `ceil(chars/4)` (`packages/session/src/compaction-core.ts:60-76`).
Caveat from `docs/spec.md:179`: for numbered/code-like lines the real tokenizer ran
~4,000–6,000 tokens where the estimator said ~2,223, i.e. up to ~2× under.

**A. Repository folder**

| | SDE repo | primer |
|---|---:|---:|
| bytes | 574,901 | 757,788 |
| tokens (bytes/4) | 143,725 | 189,447 |
| reads at 50 KiB | 574,901/51,200 = 11.2 → **12** | 757,788/51,200 = 14.8 → **15** |
| reads at 2,000 lines | 11,684/2,000 = 5.8 → 6 | 13,155/2,000 = 6.6 → 7 |
| binding cap | bytes | bytes |
| tool calls (reads + 1 ls + 1 find) | ≥14 | ≥17 |
| model requests, 4 reads per turn | ~6 | ~7 |
| model requests, 1 read per turn | ~14 | ~17 |
| against the 150k threshold | 96% — fits, barely | 126% — ≥1 compaction |

**B. 500-page PDF book**

- Text: 500 × 2,000 chars = 1,000,000 chars = **250,000 tokens** (text-heavy);
  500 × 1,000 = 500,000 chars = **125,000 tokens** (diagram-heavy); middle ≈ **187,500**.
- One `pdf_extract` covers 24,000 chars ≈ 12 pages at 2,000 chars/page.
- One `pdf` call is ≤14 reader requests; with triage, search and render it touches roughly
  10–40 pages. Covering 500 pages takes **~13–50 `pdf` calls**, i.e. **~100–400 reader
  model requests** plus one tutor request each.
- The book text never reaches the tutor: it receives 15–30 briefs of ~0.5–3k tokens,
  ≈15–90k tokens total.

**C. 100-page web course site**

- Measured page sizes: 17,212 / 27,773 / 38,074 chars; one page ~110,000 chars
  (`docs/web-reading-plan.md:38`). Take 30,000 chars/page.
- 100 × 30,000 = 3,000,000 chars = **750,000 tokens**.
- Requests: 100 `web_fetch` calls (one per page) plus searches; 20 turns at 5 fetches per
  turn, up to 100 at one per turn.
- 750,000 / 150,000 = **5× the working ceiling**, so ≥4 compactions in one run.

**Cost.** Prices are the installed pi-ai catalog, per million tokens, input/output
(`node_modules/@earendil-works/pi-ai/dist/providers/data/openai.json` and `mistral.json`;
the same numbers Settings shows, `packages/models/src/settings.ts:213`):

| model | ctx | $in | $out | image |
|---|---:|---:|---:|---|
| openai/gpt-6-luna (default tutor) | 272,000 | 0.10 | 0.50 | yes |
| openai/gpt-6.1-terra (current reading) | 272,000 | 1.00 | 5.00 | yes |
| openai/gpt-6.1-sol (current checker) | 272,000 | 2.00 | 10.00 | yes |
| openai/gpt-6-astra | 272,000 | 10.00 | 50.00 | yes |
| mistral/deepseek-v4-1-flash-1017 (current tutor) | 1,048,576 | 0.30 | 1.20 | **no** |
| mistral/mistral-large-4 | 1,048,576 | 0.70 | 2.10 | yes |
| mistral/mistral-medium-latest | 262,144 | 1.50 | 7.50 | yes |

Billed input is the sum of the context sent on every request, so it is a multiple of the
source size. Estimates assume ~1,500 output tokens per request.

| case | requests | billed input | gpt-6.1-sol | mistral-large-4 | gpt-6-luna |
|---|---:|---:|---:|---:|---:|
| A repo (143.7k tokens, ~6 req, ~80k avg ctx) | 6 | 0.48M | **$1.05** | **$0.36** | **$0.05** |
| B book (20 pdf calls × 8 req, 25k avg ctx) | 160 | 4.0M | **$9.60** | **$3.14** | **$0.42** |
| C web (20 req, 120k avg ctx + 4 summaries) | 24 | 3.0M | **$6.50** | **$2.20** | **$0.28** |

Worked example, B on gpt-6.1-sol: 4.0M input × $2/M = $8.00; 0.16M output × $10/M = $1.60;
total ≈ $9.60. Reading only the third of the book that becomes lessons gives ≈ $3.20.

Time: no provider latency was measured in this session, so this is inference from request
counts at 30–90 s per request with thinking on — A ≈ 3–9 min, B ≈ 1–2.5 h, C ≈ 10 min–2 h.
Treat as unverified.

### How a model is picked per task today

- Three tasks, each with its own model + thinking level: **Tutor**, **Question checker**,
  **Reading and figures** (`docs/spec.md:198`; `docs/decisions.md:2704` §46;
  `packages/models/src/settings.ts:14-24`). Checker and reading default to *Same as tutor*.
- Choices live in non-secret `models.json` beside `allowed-folders.json`
  (`docs/spec.md:200`), resolved once at each run's start
  (`settings.ts:280-323`). Default tutor is `openai/gpt-6-luna` (`settings.ts:81-104`).
- This machine's `models.json` today: tutor `mistral/deepseek-v4-1-flash-1017` thinking
  `max`; checker `openai/gpt-6.1-sol` thinking `high`; reading `openai/gpt-6.1-terra`
  thinking `medium`.
- Providers are exactly two: ChatGPT (OAuth) and Mistral (API key)
  (`settings.ts:54-58`). Selectable models are everything in those two catalog files;
  six IDs are marked recommended (`settings.ts:59-68`).
- The `pdf` tool and the figure maker run on the reading runtime
  (`packages/session/src/index.ts:682,718`); the checker on the checker runtime
  (same file, `context.runtime: models.checker` in the source-grounded prober block); the
  conversation on the tutor runtime. Web reading and local PDF embeddings have no model
  selector (`docs/spec.md:198`).

### What the PDF store and semantic search offer for a whole book

- Per-file store keyed by content hash holding every page's markdown, raw text, text
  length, image count, math density, printed label and the outline; private 0700/0600
  (`packages/sources/src/pdf-store.ts:56-120`; `docs/design/pdf-reading-step2.md:73-75`).
  Any page can be extracted or searched without re-parsing the PDF.
- Semantic index: 250-word passages, flush at page end when ≥120 words
  (`packages/pdf-search/src/chunker.ts:6-60`); EmbeddingGemma 2 Q8_0, 768 dims, ~310 MB
  download with explicit consent (`docs/design/pdf-reading-step2.md:78-90`); cosine
  search, weak-match hint below 0.7, query ≤16,384 chars
  (`packages/pdf-search/src/index.ts:47-48,166-215`). Calibration: 1,219 passages across
  the two books, 37/39 hit@5, MRR@10 0.874644 (`docs/pdf-reading-plan.md:4-6`).
- The reader exposes `top_k` ≤10 to the model (`packages/pdf-reader/src/tools.ts:74-77`),
  although the library accepts up to 100 (`packages/pdf-search/src/index.ts:190`).

## Not checked

- No live model call, no app run, no test or build. Every latency and cost figure is
  arithmetic from counts, not a measurement.
- Words-per-page for a 500-page book is inferred from two stored books' JSON sizes and the
  chunker's 250-word passages, not counted from page text.
- The real tokenizer ratio for prose; only the app's `chars/4` estimator and the
  spec's numbered-line caveat were read.
- Whether a future builder run would reuse the existing compaction policy; the builder is
  not built, so its run shape is unknown.
- Ketch's 20 MiB limit is taken from `docs/web-reading-plan.md`, not re-measured here.
- Provider-side rate limits, per-request timeouts and the ChatGPT plan's quota.
- Whether `pi-ai` applies further truncation to tool results on the OpenAI Responses path
  (the Mistral adapter trims tool-result text, per `docs/spec.md` §6.3).
- The exact checker-runtime line in `packages/session/src/index.ts` (the `models.reading`
  lines were confirmed; the checker line was seen in the same read but not line-numbered).
