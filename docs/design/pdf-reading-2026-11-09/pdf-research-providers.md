# PDF reading: native provider/model PDF input (research only)

Date of research: 2026-11-09. None of the provider doc pages I fetched showed a "last updated" date, so read every doc claim below as "as fetched on 2026-11-09". Paths prefixed `pi-ai/` are `packages/models/node_modules/@earendil-works/pi-ai/dist/` (pi-ai 1.4.0, pnpm-lock.yaml:404, :1911; pi-agent-core 1.4.0, pnpm-lock.yaml:400).

## 0. What the app actually uses

- **The shipped live path is ChatGPT only.** `scripts/live-backend.ts:35-38` calls `chatgpt({credentials, modelId})`. `packages/models/src/index.ts:91-110` registers `openaiProvider()` (:87) and defaults to `gpt-6-luna` (:102). `app/README.md:71,81` names `gpt-6-luna` and `gpt-6.1-sol`.
- **OpenCode Go is defined but not wired into the live launcher.** `index.ts:53-76` defines it with `opencodeGoProvider()`, but no live caller uses it (grep finds only tests and `index.ts`). `docs/decisions.md:134` says version 1 supports both.
- **No other providers are in use.** Faux is test-only (`index.ts:117-127`).
- **The ChatGPT path sends the sign-in token straight to `api.openai.com/v1` (Responses API).** It does not use `chatgpt.com/backend-api/codex`:
  - `pi-ai/auth/oauth/openai-chatgpt.js:1-6` says "sends the resulting user access token directly to api.openai.com". `RESOURCE` is set at :18.
  - `pi-ai/providers/openai.js:14-18,27` uses `openAIResponsesApi()`.
  - `pi-ai/api/openai-responses.js:26-31` (`isChatGPTSignIn`) and :262 strip fields that this route rejects.
  - pi-ai also ships a separate `openai-codex` OAuth (`auth/oauth/load.js:29-33`). We don't use it.

## 1. Does pi-ai support PDFs or document blocks? No: text and images only, for every provider.

- **The content types are text and image only.** `pi-ai/types.d.ts:252-270` defines only `TextContent` and `ImageContent {type:"image", data, mimeType}`. `UserMessage.content` is `string | (TextContent|ImageContent)[]` (:363-366), and `ToolResultMessage.content` is the same (:420-424). The model input modality enum is `["text","image"]` (`pi-ai/providers/model-schema.d.ts:9`). A grep of `pi-ai/dist` for `input_file`, `application/pdf` and `"document"` finds nothing, and the README doesn't mention PDFs.
- **Each adapter maps `ImageContent` straight to its image type:**
  - OpenAI Responses: `input_image` data URL, in user messages (`pi-ai/api/openai-responses-shared.js:198-221`) and tool results (:37-58). Tool-result images are dropped if `model.input` lacks `"image"` (:44).
  - Anthropic: `{type:"image", source:{base64, media_type}}` (`pi-ai/api/anthropic-messages.js:78-87`).
  - OpenAI Chat Completions: `image_url` data URL (`pi-ai/api/openai-completions.js:951-955`).
  - Google: `inlineData {mimeType, data}` (`pi-ai/api/google-shared.js:172`, :265).
- **Implication (inferred, not tested):** stuffing a PDF into `ImageContent` with `mimeType:"application/pdf"` would most likely produce an invalid `input_image` or `image` block on OpenAI and Anthropic. Only Google's `inlineData` passes the MIME type through as-is, so Gemini might accept it by accident. I have not tested any of this.
- **Escape hatch:** `StreamOptions.onPayload(payload, model)` can replace the provider payload before it is sent (`pi-ai/types.d.ts:66-69`). It is called in `openai-responses.js:140` and `anthropic-messages.js:439`. Our `runtimeFor` (`index.ts:32-50`) is where it would be set. That is the only way to send `input_file` or `document` blocks without patching or forking pi-ai.

## 2. OpenAI

- **How PDFs are processed (Responses API, `input_file`).** On vision models, "the API extracts both text and page images and sends both to the model." `detail` (`auto|low|high`) controls the page images. "For GPT-5.6 and later models, `auto` uses `high`." Sources: https://developers.openai.com/api/docs/guides/pdf-files and https://developers.openai.com/api/docs/guides/file-inputs.
- **Limits.** Each file must be under 50 MB, with 50 MB combined per request. Neither guide states a page limit. Input can be `file_data` (base64), `file_id` or `file_url` (same pages).
- **Image tokens (vision guide).**
  - Patches = ceil(w/32)·ceil(h/32), multiplied by a model multiplier (1.2 for gpt-5.6-*/gpt-6-astra). `high` is about a 2,500-patch budget.
  - A letter-size page works out to about 2,900 tokens at `high` and about 250 at `low` (https://developers.openai.com/api/docs/guides/images-vision).
  - I did not verify that PDF page images follow this exact sizing, or the multiplier for gpt-6-luna and gpt-6.1-sol.
- **Tool results can carry files.** In the Responses API, `function_call_output.output` accepts "array of ResponseInputTextContent or ResponseInputImageContent or ResponseInputFileContent" (https://developers.openai.com/api/reference/resources/responses/methods/create). A read tool could therefore return a PDF. pi-ai's `convertToolResultOutput` only emits text and image (`openai-responses-shared.js:37-58`).
- **Does the ChatGPT-plan (Sign in with ChatGPT) route accept files? Yes per docs, but no Files upload API.** https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations.md, line 16: "**Inputs:** Text, images, and files are supported when the selected model accepts them. Audio/video input, the Files upload API, and the transcription API are not supported by this flow."
  - So we would have to send `file_data` inline. `file_id` is ruled out, and `file_url` is untested.
  - The same page requires `store:false` and stream, omits `previous_response_id`, and requires sending the full history in `input` every request. A PDF left in history is therefore re-sent and re-billed against plan usage on every turn. Prompt caching may soften this; I have not verified that.
- **Codex CLI or app-server does not help here.** Codex's wire `ContentItem` has only `InputText`, `InputImage`, `InputAudio` and `OutputText`, with no file variant (openai/codex `codex-rs/protocol/src/models.rs:882-900`, main @ 6bd17ba). The SIWC page says app-server "does not accept arbitrary Responses parameters" (line 22). This doesn't affect us, because pi-ai calls `/v1/responses` directly.
- **Cost.** On the ChatGPT plan there is no per-token charge; requests use the user's plan limits (SIWC overview, https://developers.openai.com/siwc/token-sharing-open-source.md). For reference, pi-ai's catalog (`pi-ai/providers/data/openai.json`) lists:
  - gpt-6.1-sol: $2/M input ($4 above 272k), $0.10 cache read.
  - gpt-6-luna: $0.10/M input.
  - Both have a 272k context window.
  - Not live-tested: an `input_file` request with a real ChatGPT token.

## 3. Anthropic (Claude)

Source for this section: https://platform.claude.com/docs/en/build-with-claude/pdf-support.

- **Delivery.** PDFs go in a `document` block (base64, URL or Files API `file_id`). Supported models include claude-haiku-5-5, sonnet-5-5 and opus-5-5.
- **Limits.** 128 MB per request on the first-party API. 600 pages per request, or 100 "when the request's context window is under 1M tokens". "Dense PDFs ... can fill the context window before reaching the page limit."
- **Processing.** "The system converts each page of the document into an image. The text from each page is extracted and provided alongside each page's image."
- **Tokens.** Text is "typically 1,500–3,000 tokens" per page. Image tokens follow the vision formula on top of that. I estimate about 1,600 per page using the vision page's ≈w·h/750 rule; I did not verify this figure for PDFs. No PDF surcharge applies.
- **Citations.** The PDF type returns `page_location` with 1-indexed start and exclusive end pages. `cited_text` is not counted as output tokens, nor as input when passed back. Citations apply to "PDF files with text content" (https://platform.claude.com/docs/en/build-with-claude/citations).
- **Relevance to us:** we reach Claude only through OpenCode Go (claude-haiku-5-5, api `anthropic-messages`, `opencode-go.json`). I could not confirm whether OpenCode Go passes `document` blocks through.

## 4. Google Gemini

Source for this section: https://aistudio.google.com/docs/document-processing (redirected from ai.google.dev).

- **Limits.** "Gemini supports PDF files up to 50MB or 1000 pages," inline or via the Files API.
- **Tokens.** "Each document page is equivalent to 258 tokens." Native text is extracted and "not charged". Pages are processed as images, counted under the `IMAGE` modality, and scaled to fit within 768–3072 px. `media_resolution` (low, medium or high) can be set per part.
- **Cost via OpenCode Go, Gemini 4 Argon:** $2/M input after a 50% discount that runs through 2026-11-30; the list price is $4/M (https://opencode.ai/docs/go/).
- **Unverified:** whether the 258-token figure applies to Gemini 4 at default resolution.

## 5. OpenCode Go

The plans are $10/$40/$20-per-member per month. Each model has a monthly dollar cap with 5-hour and weekly sub-limits (https://opencode.ai/docs/go/). The docs page says nothing about images, attachments or PDFs.

Image-capable models according to pi-ai's catalog (`pi-ai/providers/data/opencode-go.json`, field `input`), grouped by API:

| API | Accepts images | Text only |
|---|---|---|
| openai-responses | gpt-6-luna, gpt-5.6-luna, grok-4.7, muse-spark-1.2/1.3 | |
| anthropic-messages | claude-haiku-5-5, minimax-m3, qwen3.7-plus, qwen3.8-flash/max | |
| google | gemini-4-argon-contributor | |
| openai-completions | deepseek-v4.1-flash, glm-5.3-flash, kimi-k2.7-code, kimi-k3, longcat-2.5-preview-free, mimo-v2.5, mimo-v2.6-flash/pro, minimax-m3.1-flash-free, step-5-preview | glm-5.2, glm-5.3, deepseek-v4-pro, hy3, hy4-preview, longcat-2.0, mimo-v2.5-pro, beam-free |

- **File or PDF passthrough is undocumented for every Go model.** It is plausible only where the upstream model natively takes PDFs (GPT via Responses `input_file`, Claude Haiku via `document`, Gemini via `inlineData`). Non-Claude models behind the Anthropic-format endpoint and the Chat Completions models are very unlikely to accept PDFs (inference, not checked).

## 6. Quality: native PDF input vs extract-text + render-pages

- **Mechanically the two are the same method.** OpenAI and Anthropic both document native PDF input as "extracted text + page images" (§2, §3). Gemini sends native text plus page images (§4). Native input is therefore the LearnHarness method run on the provider's servers.
- **What we lose with native input:** control over DPI and resolution (beyond `detail`/`media_resolution`), page selection (we would have to split the PDF ourselves), and the ability to send only text for text-heavy pages.
- **No credible head-to-head benchmark was found.** Nothing compares native provider PDF input against client-side extract-and-render on technical documents (equations, diagrams, tables). What exists:
  - Reddit-posted MMLongBench-Doc run (30 PDFs, 171 questions, Claude Sonnet 4.5): native PDF input ranked 5th of 6 at 52.0%, against 59.6% for the best OCR+layout pipeline, with a 7% failure rate tied to file size (via https://reddit.sentinel-team.org/posts/1tm0jip/..., snapshot 2026-05-29). This is anecdotal and unreviewed.
  - olmOCR-Bench (1,403 PDFs, 7,010 binary tests including arXiv math and tables): frontier models score close together, e.g. Claude Sonnet 4.6 69.3 overall with 87.5 arXiv math and 86.0 tables, and GPT-5.2 68.7 overall. These come from a third-party leaderboard mirror (https://idp-leaderboard-frontend-six.vercel.app/benchmarks/olmocr; dataset https://huggingface.co/datasets/allenai/olmOCR-bench). It measures page-to-text conversion, not native-PDF Q&A.
  - Vendor blog arguing that PDF-native text extraction beats vision models for born-digital PDFs: https://artifex.com/blog/pdf-native-vs-vision-models-gemini-3. Artifex sells PDF tooling, so this is biased.
- **Conclusion:** the evidence does not favour native input for quality. The real differences are cost, control and portability.

## 7. Implications for our app

**Could the tutor just attach the PDF?**
- **On the ChatGPT path: yes, technically.** We would send `input_file` with `file_data` through an `onPayload` rewrite, or by patching pi-ai, because pi-ai has no type for it (§1). It could go in a user message or a `function_call_output`.
- **The PDF must be re-sent every turn.** SIWC has no Files API and no `previous_response_id` (§2). In the tutor's main transcript, a 50-page PDF would ride along on every turn, with up to 50 MB base64 per request. A reader sub-agent with a short, disposable context avoids that.

**What breaks across providers:**
1. **No common block type.** Each API needs a different shape: `input_file` (Responses), `document` (Anthropic), `inlineData application/pdf` (Gemini), and nothing at all for most Chat Completions models on OpenCode Go.
2. **pi-ai's types and session record don't carry PDFs.** Our session record and debug timeline (`packages/session/src/debug-timeline.ts`) would see opaque payload rewrites.
3. **Page caps and context windows differ.** Our OpenAI models have 272k context (catalog), so roughly 75 pages at `high` and fewer for dense pages. Anthropic allows 600/100 pages within 1M. Gemini allows 1,000 pages.
4. **Text-only Go models (glm-5.x, deepseek-v4-pro, etc.) can't read PDFs at all.** A client-side text-extraction fallback is still required.
5. **Page ranges mean splitting the PDF ourselves** (e.g. pdf-lib or pdfjs), since none of the APIs take a page-range parameter (I saw none in the docs read).

**Rough input cost per send.** These are my estimates, not measured. Per-page assumptions:
- OpenAI `high`: about 3,500 tokens (≈600–1,000 text + ≈2,900 image).
- Claude: about 4,000 tokens.
- Gemini: 258 tokens (text free).

| Pages | gpt-6.1-sol ($2/M) | gpt-6-luna ($0.10/M) | Claude Haiku 5.5 via Go ($0.10/M ≤100k, $0.50 above) | Gemini 4 Argon via Go ($2/M) |
|---|---|---|---|---|
| 10 | ~35k tok, $0.07 | $0.004 | ~40k, $0.004 | ~2.6k, $0.005 |
| 50 | ~175k, $0.35 | $0.02 | ~200k, ~$0.10 | ~13k, $0.03 |
| 300 | ~1.05M: **exceeds 272k context** (even `low` ≈300k) | exceeds | ~1.2M: **exceeds 1M context** | ~77k, $0.15 |

- On ChatGPT these are plan-usage equivalents, not dollars. On OpenCode Go they draw down the per-model monthly dollar cap.
- The cost is multiplied by the number of turns the PDF stays in context. Cache reads are 10–20× cheaper per the catalog.
- **300-page PDFs need chunking or triage on every provider except Gemini.** Doing that is the LearnHarness sub-agent design.

**Net:** native input could replace LearnHarness's render-pages step for OpenAI on the ChatGPT path, sending a page-range sub-PDF from a reader sub-agent. It can't replace the text-extraction and triage parts: they are needed for large PDFs, text-only models, and to keep PDFs out of the tutor's own transcript.

## Claims I could not verify

- That a real Sign-in-with-ChatGPT token accepts `input_file` with `file_data` in practice. The docs say files are supported; I made no live call.
- Whether `file_url` works on the SIWC route.
- The PDF page-image token count and render size for gpt-6-luna and gpt-6.1-sol. OpenAI publishes no per-page PDF figure; my ~2,900 tokens comes from the vision formula, and the multiplier for these two models is unconfirmed.
- Whether an OpenAI PDF page limit exists (older docs said 100 pages / 32 MB; current pages state only 50 MB).
- Whether OpenCode Go passes through `input_file`, Anthropic `document` or Gemini PDF `inlineData`, and its request size limits.
- Whether 258 tokens per page applies to Gemini 4 Argon.
- Claude's per-page image tokens (~1,600) for PDFs.
- Whether Anthropic `tool_result` blocks accept `document` content (not checked).
- How putting `application/pdf` in pi-ai `ImageContent` would actually fail per provider (inferred from code, not run).
- Whether prompt caching applies to `input_file` content on the SIWC route.
- The Reddit MMLongBench-Doc numbers and the olmOCR-Bench leaderboard-mirror scores (secondary sources).
- That no page-range parameter exists in any of the APIs (absence seen only in the pages read).
