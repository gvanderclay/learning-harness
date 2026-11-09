# How AI agents let models read PDFs, and what fits a tutor

Research only. No repo files were edited. "Doc" means the vendor's documentation or source says it. "Inference" means my own reasoning.

## 0. Constraint in this repo (checked locally)

- pi-ai 1.4.0 is installed at `learning-harness/node_modules/@earendil-works/pi-ai`. Its content types are text and image only (`dist/types.d.ts:266-270` ImageContent). It has no document or PDF block. Tool results can carry `(TextContent | ImageContent)[]` (`dist/types.d.ts:420-424`).
- Upstream pi at `~/workspace/pi` (f09d01b) is the same: `packages/ai/src/types.ts:438-442`. Its coding agent's `read` handles "text files and images" only (`packages/coding-agent/src/core/tools/read.ts:96`). For PDFs pi points users to a skill (`packages/coding-agent/docs/skills.md:28-32`). A changelog entry from 0.10.5 says PDFs could be attached via `@path` (`CHANGELOG.md:6337`). Current source shows no PDF path.
- **Consequence:** the native "send the PDF to the API" route (Anthropic `document` blocks, OpenAI `input_file`) is not available without changing pi-ai. Any design here has to extract text and/or render pages to images itself. Inference: that is what the native APIs do internally anyway (below).

## 1. How agents and products handle PDFs

| Tool | Who reads the PDF | Mechanism | Limits / chunking | Citations | Evidence |
|---|---|---|---|---|---|
| Anthropic API (native) | main model | Each page is rendered to an image and its text is extracted; both go to the model | 600 pages per request (100 if the context window is under 1M); 128 MB; "dense PDFs ... can fill the context window before reaching the page limit"; text costs 1,500-3,000 tokens per page plus image tokens | Citations API: `page_location` plus `cited_text`, "guaranteed to contain valid pointers"; cited_text is free of output tokens; scanned PDFs with no text can't be cited; incompatible with structured outputs | Doc: https://platform.claude.com/docs/en/build-with-claude/pdf-support ; https://platform.claude.com/docs/en/build-with-claude/citations |
| OpenAI API (native) | main model | "extracts both text and page images and sends both to the model"; `detail` low/high affects images only | 50 MB per file and per request; recommends File Search (retrieval) "for retrieval over large files instead of passing them directly" | none built in | Doc: https://developers.openai.com/api/docs/guides/file-inputs |
| Claude Code `Read` | main model, directly | Short PDFs are read whole. Over 10 pages the model must pass `pages` ("1-5"), max 20 per call. Range reads render with poppler `pdftoppm` | 20 pages per call; images and PDFs keep their limits even with `allow_large` | the model cites in prose; no API citations | Doc: https://code.claude.com/docs/en/tools-reference (PDF bullet, and the large-file paragraph). Changelog has later PDF fixes (2.1.312, 2.1.317): https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md |
| OpenCode `read` | main model, directly | Whole PDF attached as a `file` part (data URI) with the text "PDF read successfully"; the provider does the parsing | no page parameter for PDFs; a media ingest limit exists | none | Source: anomalyco/opencode `packages/core/src/tool/plugin/read.ts:51, 322-331` (dev branch, read via gh API) |
| Aider | main model | Adds the PDF as an `image_url` attachment when the model metadata says `supports_pdf_input` | whole file | none | Source: Aider-AI/aider `aider/coders/base_coder.py:819-852`, `aider/utils.py:13` |
| Codex CLI | main model via shell/skills | Core has `view_image` for images only ("Local filesystem path to an image file") and no PDF reader in core; PDF work goes through skills (pypdf scripts, page-to-image conversion) | n/a | none | Source: openai/codex `codex-rs/core/src/tools/handlers/view_image_spec.rs:19,44`; skill examples in `codex-rs/skills/src/assets/samples/skill-creator/scripts/init_skill.py` (gh code search hit) |
| pi coding-agent | main model via skill/bash | see §0 | n/a | n/a | local source |
| Goose | main model | `computercontroller__pdf_tool`: `extract_text` (all text) or `extract_images` (saved PNGs) | whole document, no ranges | none | Source: aaif-goose/goose `crates/goose-mcp/src/computercontroller/mod.rs:811-835` |
| Cursor | unclear | Forum staff once said Cursor can't read PDFs; a 2025 blog found the CLI agent tried `pip install pypdf` | n/a | n/a | Unofficial: https://forum.cursor.com/t/add-local-pdf-via-docs/1945 ; https://dev.classmethod.jp/articles/ai-coding-agent-read-pdf-file/ |
| ChatGPT uploads | retrieval, or full text if small | Enterprise: up to ~110k tokens fully in context, otherwise hybrid keyword+semantic search; "Visual Retrieval" for PDFs on Enterprise only; other plans get text only, with images discarded | 512 MB, 2M tokens per file | none | Doc: https://help.openai.com/en/articles/10029836-optimizing-file-uploads-in-chatgpt-enterprise ; https://help.openai.com/en/articles/8555545-file-uploads-faq |
| Claude.ai Projects | in-context, switching to RAG automatically | "When possible, projects will use in-context processing"; RAG when knowledge nears the context limit | — | — | Doc: https://support.claude.com/en/articles/11473015-retrieval-augmented-generation-rag-for-projects |
| NotebookLM (now "Gemini Notebook") | source-grounded answers | Answers only from the uploaded sources; "If the answer isn't in the source material, it won't provide a response"; inline citations open the supporting passage | 500k words or 200 MB per source; 50+ sources | passage-level | Doc: https://support.google.com/notebooklm/answer/16269187 ; https://blog.google/technology/ai/notebooklm-goes-global-support-for-websites-slides-fact-check/ . Internal mechanism (RAG or long context) is not documented. |

Pattern (inference from the rows above):
- Coding agents mostly have the **main model read the PDF directly**: whole file (OpenCode, Aider) or page ranges (Claude Code).
- I found **none** that ships a dedicated PDF-reading sub-agent.
- Consumer products fall back to **retrieval** when documents get large.
- The native APIs all send **text plus a rendered image of each page**.

## 2. PDF MCP servers

- **jztan/pdf-mcp** (169 stars; checked via gh API 2026-11-09). It has 13 tools and documents the workflow "`pdf_info` to plan, `pdf_search` to locate ..., `pdf_read_pages` when you need more". Tools include `pdf_render_pages` (PNG for vision models), OCR, tables, corpus search and a SQLite cache. Search hits "carry ... the page it came from". It flags hidden text and injected instructions as untrusted. Source: README, https://github.com/jztan/pdf-mcp
- **SylphxAI/pdf-reader-mcp**, now "anymd" (1,068 stars). It has 4 tools: `outline`, `read` (with `pages` "1-5,8", `max_tokens` default 20000, and a cursor), `search`, and `inspect` (render_page, OCR, cite_check in the Pro tier). Pages come back as Markdown with `<!-- page 3 -->` anchors. Source: README, https://github.com/SylphxAI/pdf-reader-mcp
- The common shape across both (inference): **info/outline → search → read page ranges → render a page when the text is doubtful**, with every result tagged by page. It is the same toolset the LearnHarness reader uses internally (`pdf_info`/`pdf_search`/`pdf_extract`/`pdf_render`, per /tmp/lh-reports/pdf-copy-plan.md line 30). The difference is that the MCP servers give these tools to the **main** agent.

## 3. Trade-offs, with evidence

- **Long context gets worse as it grows.** Chroma tested 18 models and found performance "grows increasingly unreliable as input length grows". "Even a single distractor reduces performance", and coherent filler text hurts more than shuffled text (https://www.trychroma.com/research/context-rot). Anthropic's own PDF doc says to "split large PDFs into chunks" and use logical page numbers (pdf-support, "Improve performance"). Inference: dumping a whole textbook into a long tutoring session is the worst option.
- **Long context vs RAG.** With enough resources, long context beats RAG on average, but RAG is much cheaper. The hybrid "Self-Route" (try retrieval first, fall back to full context when the model says the chunks are insufficient) kept performance comparable at 39-65% lower cost (Li et al., https://arxiv.org/abs/2407.16833; abstract and search excerpt only, full paper not read). Embedding RAG also needs an index, which is heavy for a local app and one learner's few PDFs (inference). Keyword search plus page reads gets most of the benefit (pdf-mcp's design).
- **Sub-agent vs direct read.**
  - For a reader: a sub-agent condenses findings in its own context, so the main context stays clean. "Subagents facilitate compression by operating in parallel with their own context windows" (https://www.anthropic.com/engineering/multi-agent-research-system). Claude Code itself uses subagents mostly for "answering a question, not writing any code" (https://cognition.com/blog/dont-build-multi-agents). A PDF reader is exactly that kind of read-only question.
  - Against: multi-agent systems use "about 15× more tokens than chats". Domains "that require all agents to share the same context" fit poorly. Synchronous subagents block the lead agent (Anthropic, same post). Cognition: "Share context ... not just individual messages". A sub-agent that sees only `{path, question}` misses why the tutor asked.
  - For tutoring (inference): the main risk is a **lossy two-hop paraphrase**. The tutor can only quote what the 2-6 sentence brief happened to include. It cannot check the brief, and it may present the reader's paraphrase as the learner's text.
- **Citation accuracy.** Prompt-based "(p. N)" citations are not verified. Anthropic says API citations are "significantly more likely to cite the most relevant quotes ... than purely prompt-based approaches" and always point to real passages (citations doc). pi-ai cannot use that API (§0). The practical substitute (inference) is to have the page text with page markers in context, so quotes can be checked, possibly by code.
- **Cost.**
  - Native PDF input costs 1,500-3,000 text tokens per page plus image tokens (Anthropic doc). OpenAI likewise says both parts "increase token usage".
  - Rendering every page is the expensive part. Text-first with selective rendering is what both MCP servers and the LH reader do.
  - The LH reader resends its whole context on each of 3-14 calls, so input tokens add up (plan line 88, an estimate).
- **Latency (sync vs background).** Background jobs keep the conversation responsive but need wake/steer infrastructure (LH's async protocol, plan lines 20-25). Anthropic notes that synchronous subagents block the lead agent. Claude Code's direct page reads are a single tool call (inference: seconds, no extra model loop).
- **Security.** PDFs can carry hidden or injected text. pdf-mcp treats all extracted text as untrusted and flags hidden text (README). A reader sub-agent with only read tools limits what injected text can do. A direct read puts that text straight into the tutor's context (inference).

## 4. Tutoring-specific

- Grounding in course material is the standard way to reduce hallucination in educational tutors. Examples:
  - a Stanford VHIL classroom study: RAG over about 2.3M words, with students logging "egregiously wrong answers" (https://vhil.stanford.edu/publications/learning/explication-and-classroom-field-study-virtual-human-interaction-labs-expert)
  - a robotics lecture tutor that found RAG valuable for factuality (review: https://www.themoonlight.io/review/evaluating-the-impact-of-advanced-llm-techniques-on-ai-lecture-tutors-for-a-robotics-course)
  - RAGMan (https://arxiv.org/html/2506.23026v1)
  - LearnLM evaluations pass "grounding material" as context (https://arxiv.org/abs/2412.16429)
  - These are mostly small studies. I read only the abstracts and summaries.
- NotebookLM is the clearest product precedent for "teach from my material": it answers only from the sources, refuses otherwise, and gives passage-level citations (§1).
- Inference: what this tutor needs is
  1. **verbatim** quotes with page numbers it can show the learner;
  2. an honest record of which pages were actually read, so it does not overclaim;
  3. the ability to go back to a specific page when the learner asks "what does p. 12 say?"

  A brief that only paraphrases meets (2) ("Pages consulted") but is weak on (1) and (3). A direct page-range read meets all three, but costs context in a long session.

## 5. Recommendation

**Inference.** Best practice for a single learner's PDFs is **targeted page-range reading with text plus page markers, and a page image when the text is doubtful**: triage first, search second, then read only the relevant pages, with every passage tagged by page. Every source in §1-2 converges on this. The open question is only *which model* runs that loop.

For this app, under the copy rule:
1. **Take LearnHarness option B as the copy** (synchronous `pdf {path, question}` → reader sub-agent → cited brief), as the plan recommends. Its reader already follows the industry workflow (info → search → extract → render, page citations, "Pages consulted", says so when the document can't answer). The sub-agent also keeps raw pages and images out of a long teaching context, which the context-rot and Anthropic sub-agent evidence supports. It also limits prompt injection from the PDF.
2. **Main gap versus best practice for tutoring:** the brief's 2-6 sentences of paraphrase. If the owner accepts a §11 deviation, the smallest fix is to change the reader's final-message spec to **include short verbatim quotes with page numbers** for the claims the tutor will teach from. Then the tutor quotes the learner's text rather than the reader's paraphrase. Optionally, code could check each quote against the extracted page text before returning it. No outside agent does this exactly; it is my suggestion.
3. **Not recommended now:**
   - native PDF content blocks (pi-ai has none, §0);
   - embedding RAG (needs an index; little gain for a few learner PDFs);
   - whole-PDF injection in the OpenCode/Aider style (context rot, cost, no page discipline).

   A Claude-Code-style `pages` read for the tutor itself would be the strongest option for exact quoting. It would be a larger deviation from upstream (LH's `read` never handles PDFs). Keep it as a fallback if briefs prove too lossy in trials.
4. **Comparison with LH:** LH matches best practice on triage, search, selective rendering, page citations and failure honesty. It differs from mainstream agents in using a separate model loop (more tokens and latency; the main model can't re-check) and in returning paraphrase rather than quotes. Its async delivery has no equivalent in the coding agents I checked. Plan B already drops it.

## Claims I could not verify
- Whether OpenAI/ChatGPT-OAuth (Codex responses) and the OpenCode Go providers accept `ImageContent` inside tool results through pi-ai. LH puts page images in a following user message instead (plan line 34), which hints at a provider limitation. Not checked.
- How NotebookLM works internally (RAG or long context): not documented by Google.
- Cursor's current PDF behaviour: only forum and blog evidence.
- Whether Codex CLI's bundled or system skills include a PDF reading skill by default. I saw only references in skill-creator samples.
- OpenCode's ingest size limit for PDFs (`MediaIngestLimitError` exists; value not read).
- The full text of Li et al. 2407.16833 and the education studies in §4: I read only the abstracts and summaries.
- ChatGPT Enterprise context figures: the help-page versions differ (110k vs 128k).
- Cost and latency of LH's reader per PDF: an estimate in the plan, not measured.
