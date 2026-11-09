# PDF reading: copy plan (research only, nothing built)

Upstream: ~/workspace/learnharness at 713377f. Paths below are upstream-relative unless prefixed `ours:` (= ~/workspace/learning-harness). Read in full: src/agent/tools/{jobs,pdf-read}.ts, src/agent/subagents/{pdf-reader,pdf-ops,pdf-markdown,runner,headless}.ts, src/core/contracts/jobs.ts, src/agent/tools.ts, src/agent/tool-execute.ts, src/server/chat-handler.ts, src/server/jobs.ts, src/core/pending.ts, src/agent/image-processing/{index,types,resize}.ts, prompts teacher/40-jobs.md, prober/10-probe-doctrine.md, shared/30-learner-files.md. Read in part: src/core/settings.ts (slots/ROLE_SLOT, 40-120, 200-331), config.ts 30-80, native-messages.ts toLlmMessages 583-660, fs-shared.ts resolveSourcePath 182-188, prompt-segments.ts 30-100, read.ts (grep + 98-118), package.json / package-lock.json entries, components/artifacts/{job-card,steer-card}.tsx (grep only).

## 1. How upstream's PDF capability works

**Tool the teacher sees** (`pdf`, src/agent/tools/jobs.ts:173-184)
- Schema (jobs.ts:70-77): `{ path: string ("Path to the learner's PDF (relative or absolute), exactly as they gave it."), question: string ("What you need from the document ... The reader sees NOTHING else of the lesson.") }`.
- Description (jobs.ts:127-132): dispatches a background sub-agent that reads the PDF (triage, targeted extraction, visual page reading), returns a brief with page citations; async/fire-and-forget; use `read` for plain text/images; paths follow File access settings.
- Execute: on first sight of the toolCallId it runs `resolveSourcePath(input.path)` (jobs.ts:181) so a denied/protected path fails the call in-turn (fs-shared.ts:182-188); then `dispatch` (jobs.ts:83-94): create job record (idempotent by toolCallId), `spawn(job, input)`, return `Dispatched (job <id>). ` + PDF_ACK (jobs.ts:105-107: "fire-and-forget: continue your turn and keep teaching — do not wait, poll, or mention waiting. The document brief arrives as a new message when ready; weave it into the lesson and cite its pages."). Wrapped in `serverExecute` (tool-execute.ts:196-212; 30 s guard at :46 is irrelevant because dispatch is instant).
- Note: upstream `read` has no PDF handling; a non-image file is returned as UTF-8 text (read.ts:98, 102-118), so the prompt routes PDFs to `pdf`.

**Arming**
- Teacher: all job tools incl. `pdf` (tools.ts:465). Prober: `pdf` always, `research` too, demo/visual not (tools.ts:330-337, "research + pdf are ALWAYS available in every phase"). Practice also gets pdf (tools/practice.ts:246, grep only).
- `pdf` is user-toggleable (pending.ts:87 TOGGLEABLE_TOOLS); `filterEnabledTools` drops it when false (pending.ts:106-114). Activity label "Reading a PDF…" (pending.ts:170).
- Teacher prompt fragment 40-jobs is composed unconditionally, not filtered by toggles (prompt-segments.ts:76-82).

**Background job lifecycle** (contracts/jobs.ts:139-188 "THE ASYNC PROTOCOL")
1. Dispatch saves input on the job (JobRecord, contracts/jobs.ts:18-43) and fires `jobRunner.runJob(job.id, input)` without awaiting (chat-handler.ts:501, 517).
2. `runJob` (runner.ts:192-273): picks the engine for role `pdfReader` (KIND_ROLE, runner.ts:122-127; engine from settings, chat-handler.ts:105-106, 153-156); with no engine or no provider key it "refuses" by finishing with the failure shape `brief: "PDF failed: <reason>"` (runner.ts:214-261, pdf shape 235-241). Registers an AbortController (runner.ts:144-145) and folds per-call usage into the job (runner.ts:149-153).
3. `runPdfJob` (runner.ts:493-528): activity "reading pdf", calls `runPdfReaderAgent({path, question})`, any throw becomes a `PDF failed:` result; aborted runs unwind silently.
4. `finishJob` (runner.ts:304-323): saves result + status + `delivery: {kind:"result", status:"pending"}` in one update, then `deliver(buildSubagentSteer(job, result))` un-awaited.
5. Steer message (contracts/jobs.ts:379-397): native custom marker, id `steer_<jobId>`, customType `subagent-steer`, `content` = model text, `details` = full PdfResult for the UI. PDF success text (:359-360): `PDF reading complete — the reader's brief on "<path>" follows, with page citations. Weave it into the lesson and cite pages when you use it:\n\n<brief>`. Failure text (:353-354): `<brief>\n\nContinue with what you can establish from the session and flag the gap to the learner.` Abort text (:424-425).
6. Delivery (src/server/jobs.ts:1-55, pump 471-604): if a teacher turn is live, the marker is handed to `agent.steer` and injected at the next turn boundary of the same run; otherwise an "idle wake" waits for no running turn and no unanswered question (waitForIdle 723-743, 750 ms grace, 400 ms poll), then starts a server-side turn whose input is the marker(s) (chat-handler.ts:142-148, 326-329). Idempotent by steer id; 409 retries with backoff; failed starts stay pending; restart recovery re-delivers or respawns (recoverStaleJobs 705-737). The marker reaches the model as a user-role message (native-messages.ts:621-637).
7. UI: dispatch card with live activity and a "PDF" badge/brief card (components/artifacts/job-card.tsx:22-55, steer-card.tsx:52-56, 78-101; grep only). Abort from the UI kills the run and steers an abort note (server/jobs.ts:430-447).

**Reader sub-agent** (src/agent/subagents/pdf-reader.ts)
- Model: role `pdfReader` → "vision" slot (settings.ts:70-75, ROLE_SLOT 322-331; config.ts:47-55). Thinking level = the engine's level (pdf-reader.ts:191-194). Hand-rolled loop, not pi Agent: one `streamFn` call per iteration via `normalizeContext({systemPrompt, messages, tools})` (pdf-reader.ts:420-453).
- Prompt (pdf-reader.ts:29-58), verbatim strategy: triage with `pdf_info` first; SHORT ≤10 pages extract all + render math/image pages; MEDIUM 11-40 extract promising, render flagged; LONG >40 `pdf_search` first; render garbled/math pages; DPI 100/150/200; adapt to error strings; say so if the document cannot answer. Final message: "2-6 sentences (or short sections) ... each claim cited as (p. N). End with a line "Pages consulted: N, N, …"". User message (198-203): `PDF path: …` / `Question (what the teacher needs from this document): …` (or "give a structural overview").
- Tools (declarations only, executed inline; 87-124): `pdf_info {}`, `pdf_extract {pages}`, `pdf_render {pages, dpi? 72-300}` (max 6 pages/call, RENDER_BATCH_CAP 63), `pdf_search {query, context_lines? 0-8, literal?}`.
  - info → per-page `len/img/math` lines (126-138; pdf-ops.ts:115-144; math density = share of math-range code points, pdf-ops.ts:85-104; image count = paintImageXObject ops).
  - extract → rule-based Markdown per page under `--- Page N ---` (pdf-ops.ts:198-204; pdf-markdown.ts:256-275: headings by font size, bullets, two-column split, image-only/empty pages give ""), capped at 24,000 chars with a "narrow the page spec" notice (pdf-reader.ts:65, 141-147).
  - search → regex/literal over the same Markdown, hits with `>>>` context; first 40 hits shown (pdf-reader.ts:278-294; pdf-ops.ts:216-252). Hit pages count as "consulted", not "read".
  - render → pdfjs paints into @napi-rs/canvas in-process (headless.ts:523-575), canvas capped at 16 MP / 8192 px side (headless.ts:469-513), PNG IDAT-canonicalised (headless.ts:369-415), then `processImage` resizes to the model's `inputLimits.images.resize` (pdf-reader.ts:303; image-processing/index.ts:37-59). Images go to the model as a following **user** message with `Page N` labels (pdf-reader.ts:335-355); the tool result is only text. Rendered images never leave the reader (contracts/jobs.ts:234-238).
- Output: `PdfResult {path, question, brief, pagesRead, pagesConsulted}` (contracts/jobs.ts:239-260). The teacher only ever sees text.
- Limits/errors: path resolved through file-access policy and `probeReadable` (stat, non-empty, pdfjs parse) before any model call; failure → `PDF failed: <msg>` brief (pdf-reader.ts:171-183, 403-416). MAX_ITERATIONS 14 (:60); iteration limit returns any final text or `PDF failed: iteration limit` (:365-372). Unread-finish gate: if it finishes having consulted no page, it is nudged once (:163-164, 246-253). Tool exceptions → `ERROR: …` tool result (:327-330). Model/stream crash → `PDF failed: the reader crashed — …` (:357-360). No byte-size or page-count cap on learner PDFs (MAX_PDF_BYTES 25 MB applies only to researcher web downloads, pdf-read.ts:29). No check that the model accepts images.
- pdf-read.ts is the **researcher's** web-PDF toolset (web_fetch_pdf / pdf_info / pdf_extract / pdf_search, no render because "the researcher's model slot has no vision", pdf-read.ts:8-23). Not part of the teacher path; skip unless research is copied.

**Prober** — doctrine grounding (prober/10-probe-doctrine.md:37-39): "If he references a local file, the `read` tool can inspect it directly; PDFs go through the `pdf` tool (cited brief); `research` sparingly — probing is measurement, not exploration." Teacher 40-jobs.md:14-16: for PDFs dispatch `pdf` instead of `read`; brief with page citations arrives as a new message, "the same fire-and-forget discipline as research"; give it the path plus the specific question.

## 2. Dependencies

- `pdfjs-dist` ^6.3.289 (package.json:64; lock 6.3.289, engines node >=22.13 || >=24, package-lock.json:14949-14960), legacy build `pdfjs-dist/legacy/build/pdf.mjs`, no worker, plus its `standard_fonts/` directory resolved by path (pdf-ops.ts:44-56). Pure JS for text.
- `@napi-rs/canvas` 1.0.9, an **optional dependency of pdfjs-dist** (lock 14957-14959, 2467-2491), not in package.json directly. Skia prebuilt native addon per platform (darwin-arm64/x64 listed). Only rendering needs it. No poppler, mupdf, pdfium, Chrome or Electron for PDFs (headless.ts:9-12; pdf-reader.ts:185-187).
- Image resize: upstream's port of pi-coding-agent 1.1.0 image utils (src/agent/image-processing/, MIT) using `@silvia-odwyer/photon-node` 0.3.4 WASM (package.json:34; photon.mjs) in a worker thread with in-process fallback (resize.ts:49-59). ~650 LOC incl. .mjs files.
- Visual reading needs an image-capable model. Upstream assigns the "vision" slot (settings.ts:72). Ours: one runtime for every role (ours:packages/models/src/index.ts:26-50, spec §6.4). Default live model `gpt-6-luna` (ours:scripts/live-config.ts:51) is `input: ["text","image"]` in the pi-ai 1.4.0 catalog, image resize limit 2000×2000 / 4.7 MB; several OpenCode Go models are text-only (glm-5.2, glm-5.3, deepseek-v4-pro, hy3, …).
- Text-only triage/extract/search work with any model.

## 3. What our app lacks, and where it would go

| Piece | Upstream | Ours today | Where it would go |
|---|---|---|---|
| PDF ops (pdfjs info/extract/search, Markdown) | pdf-ops.ts 267, pdf-markdown.ts 280 | none; `read` refuses binaries (ours:packages/sources/src/tools.ts:230, 234-238) | packages/sources (same file-access policy; add pdfjs-dist dep) |
| Page render + PNG canonicalise | headless.ts 369-415, 465-575 | none | packages/sources (pdf-render.ts; @napi-rs/canvas dep) |
| Image resize to model limits | image-processing/ ~650 LOC | none | copy, or render at a DPI that fits the limits (deviation) |
| Reader loop | pdf-reader.ts 453 | no sub-agent runner; Session builds one pi Agent per turn (ours:packages/session/src/index.ts:550-578) | new package (e.g. packages/readers or jobs) depending on models + sources; sources must stay model-free |
| Path policy | resolveSourcePath | `guardedPath(path, policy)` + `snapshot` (ours:packages/sources/src/tools.ts:1-13, 155-196) | reuse ours |
| Model | vision slot engine | single ModelRuntime `{model, stream, thinking}` | pass the session's runtime |
| `pdf` tool + arming | jobs.ts, tools.ts | teacher tools appended in Session#turnPlan (ours:session/src/index.ts:503-527); prober gets `fileTools` (ours:phases/src/index.ts:349-369) | build next to `sourceTools(...)` in #turnPlan for both phases |
| Job record / store, spawn, abort, usage | runner.ts, contracts/jobs.ts, aborts.ts | none (spec §6.5 describes it, unbuilt) | async options only: new store beside the record |
| Steer marker in transcript | custom marker → user message | record entries are user/assistant/tool/probe-handoff only (ours:packages/record/src/schema.ts:223-251); projectHistory maps probe-handoff to user (ours:phases/src/index.ts:399-418) | async: new `job-result` entry kind + record change + projection |
| Delivery at safe point / server-started turn | server/jobs.ts 768 | turns start only from commands or the teacher handoff (ours:session/src/index.ts:694-741) | async: Session-level wake after settle when no question pending |
| Wire + Swift display | job/steer cards | `source-read` history item, tool union read/ls/find/grep (ours:packages/contract/src/index.ts:210-224; session/src/history.ts:52, 326) | add `pdf` (sync) or a new item kind (async); OpenAPI regen; Swift view |
| Prompts | 40-jobs, prober grounding | 40-jobs omitted; "no PDF" sentences | §5 below |

## 4. Options

Sizes are rough; "copied" = upstream lines carried over, "new" = adapter/plumbing we write. Tests: upstream has tests/pdf-{ops,markdown,native-render,reader}.test.ts (867 lines, plus fixtures sample-3page.pdf, tiny-pdf.ts) to port to node --test.

**A. Full copy: async job + wake delivery.** pdf tool with ack; job store; runner (pdf kind only); steer marker entry; live-run steering + idle wake; abort; restart recovery; job/brief cards in Swift.
- Size: ~25 files, ~3,000-4,000 LOC (≈1,100 copied PDF/reader code, ≈1,500-2,500 new job/wake/record/contract/Swift).
- Deviations: model is the single runtime, not a vision slot (§6.4 already says one provider for every role); pdf_render withheld when the model lacks image input (upstream has no such guard); no user toggle for `pdf` (we have no tool settings); 40-jobs research section omitted; prober arms `pdf` without `research`.
- Also builds the §6.5 machinery research will need later.

**B. Synchronous `pdf` tool, full reader (recommended).** Same tool name, schema, reader prompt, reader tools incl. render, limits, error strings, PdfResult. Difference: `execute` runs the reader inline and returns the steer text (contracts/jobs.ts:353-354/359-360) as the tool result, with `details: PdfResult` saved as an ordinary tool entry; the run's abort signal aborts the reader.
- Size: ~10-12 files, ~1,300-1,600 LOC (≈1,000 copied: pdf-ops, pdf-markdown, render slice of headless, pdf-reader, PdfResult/steer text; ≈300-500 new: tool wrapper, sources policy hook, history/contract `pdf` item, Swift label, tests). +2 deps (pdfjs-dist, @napi-rs/canvas), +photon-node if image-processing is copied.
- Deviations to record in §11: (1) `pdf` blocks the turn and returns the brief as its own result instead of fire-and-forget + new message — reason: no job/wake infrastructure yet (§6.5 unbuilt), turns are one-at-a-time with 409 on new input, so the learner could not talk during the job anyway; the tool description's ASYNC sentence and PDF_ACK are replaced, and the brief text is upstream's steer text verbatim. (2) Reader runs on the session's single model, not a vision slot. (3) When the model lacks image input, `pdf_render` is left out of the reader's tools (upstream has no such guard). See the open choice under the recommendation. (4) No toggle. (5) 40-jobs copied without its research section; learner-source paragraph says the brief returns as the tool's result. (6) Prober arms `pdf` but not `research`; grounding line restores the `pdf` clause only. (7) Allowed-folders row: PDFs no longer refused; `read` still text only but its refusal points at `pdf`. (8) Image resize: copy upstream or derive DPI cap from model limits (whichever is chosen).
- Upgrade path: when research jobs land (§6.5), swap the transport to A without touching the reader.

**C. Synchronous, text-only reader (no render).** As B but drop pdf_render, headless render, image processing, @napi-rs/canvas; strip the render lines from the reader prompt.
- Size: ~8 files, ~900-1,100 LOC, only pdfjs-dist.
- Extra deviations: no visual page reading (equations/diagrams/scanned pages unreadable; image-only pages extract as ""), reader prompt edited. Loses the main reason the reader is a sub-agent.

**D. `read` extracts PDF text directly (no sub-agent).** pdfjs + pdf-markdown inside our `read`, paged by `--- Page N ---`.
- Size: ~3 files, ~400 LOC.
- Not a copy: upstream `read` never handles PDFs, and the teacher would see raw extracted pages instead of a cited brief. Would need a large §11 entry. Not recommended under the copy rule.

**Cost per PDF read (B, estimated, unverified):** reader makes 3-6 model calls typical, max 14; full context is resent each call (pdf-reader.ts:205, 231, 334), so input is cumulative. Short 10-page text PDF: info (~0.5k tokens) + extract ≤24k chars (~6k tokens) + 1-3 renders (a 150-DPI letter page is 1275×1650 px, within the 2000 px limit; per-image token count for gpt-6-luna unknown) + brief → roughly 30-80k cumulative input tokens, 1-3k output. On ChatGPT sign-in this is subscription usage, not per-token billing. At the catalog's gpt-6-luna API price ($0.10/M in, $0.50/M out) it would be under $0.01. Teacher-side cost: one extra tool result of a few hundred to ~1k tokens.

**Recommendation: B.** It copies everything the learner experiences as "the tutor read my PDF": same tool, same reader doctrine, visual reading, page-cited brief, same failure wording. It avoids building the job/wake system for one tool when the spec already plans it for research. One open choice for the owner: on a text-only model, B either (i) drops pdf_render and adds one line to the reader prompt saying rendering is unavailable, or (ii) does not arm the `pdf` tool at all. I'd pick (i): text extraction still answers most questions.

## 5. Prompt changes

- ours:packages/phases/prompts/teacher/40-jobs.md (new): copy 40-jobs.md:14-16 "Learner source files", adapted to our restricted wording ("inside the folders he has allowed" instead of "home-anchored"); drop lines 1-12 (research). For B/C change "a background reader … returns a brief with page citations as a new message, the same fire-and-forget discipline as research" to say the brief comes back as the tool's result. Not added to REQUIRED_TEACHER unless we want startup to fail without it (ours:phases/src/index.ts:147-153); the loader composes every numbered fragment in teacher/ (ours:phases/src/index.ts:104-124).
- ours:packages/phases/prompts/teacher-shared/30-learner-files.md: "All read-only, and text files only." → text files with `read`, PDFs with `pdf`; "You have no execution, PDF, image, web or research tools" → drop "PDF".
- ours:packages/phases/prompts/learning-shared/30-learner-files.md: same two edits.
- ours:packages/phases/prompts/learning-prober/10-probe-doctrine.md grounding: restore upstream's `; PDFs go through the \`pdf\` tool (cited brief)` clause (prober/10-probe-doctrine.md:39), still without the `research` clause.
- Tool description: upstream PDF_DESCRIPTION (jobs.ts:127-132) verbatim except the ASYNC/fire-and-forget sentence (B/C) and "Local PDF paths follow File access settings" → our allowed-folders wording.
- Our `read` description/refusal (ours:packages/sources/src/tools.ts:230, 238): name `pdf` for PDFs.
- Reader prompt (pdf-reader.ts:29-58) copied verbatim (C edits out render lines).
- Legacy selected-lab prober prompt (prompts/prober/) unchanged; it has no file tools.
- Tests to update: ours:packages/phases/test/learning-prompts.test.ts:18-21, 44 (asserts no `pdf` and the "no execution, PDF…" sentence); ours:packages/phases/test/teacher.test.ts:59 (fragment list comment).
- Docs: spec §6.3, §6.5 note, §11 rows "Teacher 10-planning omits … 40-jobs … not armed" and the allowed-folders row; decisions.md new section (§13 says no PDF workers; §13 Pass 2 says "text only: no image or PDF reading").

## 6. Not verified

- Image token cost per rendered page for gpt-6-luna, and whether the ChatGPT OAuth (Codex/responses) path accepts image input in a user message as pi-ai's catalog claims. The cost figures above are estimates, not measurements.
- Whether `@napi-rs/canvas` installs and loads under our pnpm + Node 24 setup, and how it and pdfjs `standard_fonts/` ship in the planned esbuild bundle / app bundle (spec §6.7). pdf-ops.ts:54-56 assumes `node_modules/pdfjs-dist` at repo root; under pnpm it needs resolution via the package.
- Whether pi-coding-agent exports its image-process utilities usable instead of copying image-processing/ (we don't depend on it at present; not checked).
- Reader timing on large PDFs: `pdfInfo` walks every page's text and operator list (pdf-ops.ts:120-137); no measurement of a 300+ page document, and no page/byte cap exists upstream.
- How pi-agent-core 1.4.0 handles a multi-minute tool execute inside our Session (no timeout found in our sources tools; pi's own behaviour not checked).
- UI details of upstream job/steer cards (grep only, not read in full).
- settings.ts, native-messages.ts, read.ts, prompt-segments.ts, config.ts were read in the relevant parts, not in full.
- Practice-agent arming of `pdf` (tools/practice.ts:246) seen by grep only; practice is not in our scope.
