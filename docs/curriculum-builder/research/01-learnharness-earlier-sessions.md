# How LearnHarness lets a lesson read earlier sessions

Research ticket 01 (curriculum-builder map). Source read: `~/workspace/learnharness`, commit `cb25c8e49b85eed9e78315584731cad73a0118a6` (2026-11-12, "docs: list the security contacts"). GitHub `main` was at the same commit when checked (see §9).

> **Location note.** The explorer agent's permission policy allows writes only under `.scratch/reports/`, so this file lives here instead of `.scratch/wayfinder/curriculum-builder/research/`. The coordinator can move it.

## Answer

**A lesson sees a names-only index of what earlier sessions *taught*. It sees nothing about what the learner *did*.**

The prober — the assessment phase that runs before teaching — has exactly two tools for reading the past, registered only when the graph master switch and the graph-tools toggle are both on:

- **`list_sessions`** (no arguments). One line per session that has ever produced at least one extracted proposition, most recent first:
  `1. <title> (chat|file, N propositions, born <date>, last active <date>) — id: <id>`.
  The title is the session's stored title — in practice the learner's opening goal text, cut at 72 characters — or, for an imported notes file, its file path. A session that produced no propositions (or whose extraction has not run) does not appear at all.
- **`list_propositions`** (one argument: the session id). The **names only** of the propositions that were *born* in that session, one per line: `- Water cycle`. No statement text, no dates, no "levels", no answers, no assessment, and no sign that a proposition was met again in a later session.

The **teacher** — the phase that plans and teaches — has neither tool. It can only see what is in the current session's transcript, which includes the prober's `probe_done` assessment (floor, ceiling, misconceptions, what to build from, per strand) because that call is part of that session. Nothing carries that assessment to the next session.

The **practice** agent gets the same two readers, behind the same switch. A practice session can also be started from up to 64 propositions the learner picks on the map; those arrive with their full statements in the session's first message — the only path where a statement reaches a lesson, and it is learner-driven.

**So, precisely:**

| Question | What the tutor gets |
|---|---|
| What was taught | Yes, but only the extractor's shortlist of "load-bearing" proposition **names** per session, plus the session title. Not the teaching prose, not the statements. |
| What was assessed | **No.** `probe_done` strands live in that session's transcript only. The graph never stores them. |
| The learner's answers | **No.** Learner messages, thinking, confidence, quiz verdicts and tool results are invisible to extraction by design. |
| Practice outcomes | **No.** Practice sessions write nothing to the graph and never appear in `list_sessions`. |
| Names and dates | **Yes** — session title/path, kind, proposition count, session created/last-active dates, ids, and proposition names. |

**How far that is from "a lesson reads everything the learner has done before": about one tenth.** The graph is a map of what teaching *said*, not of what the learner *did*. Everything on the learner's side — answers, confidence, free-text thinking, quiz right/wrong, the probe's assessment, practice problems and verdicts — is stored in the session records but is unreachable from inside a lesson by any built-in tool. Three escape hatches exist, none of them part of the tutor:

1. The **bundled skill** (`skills/learnharness/`) lets an *external* agent (Claude Code, etc.) read the full records, including answers and thinking — but it is not wired into the app's agents.
2. The **plugin API** gives plugin code `getSession(id)` (the complete session record, "learner answers/thinking not represented by the graph") and the graph snapshot, and a plugin can contribute tools to the prober, teacher and practice agents. No core plugin does this today.
3. The generic **file tools** (`read`, `ls`, `find`, `grep`) are not blocked from the app's own data directory — only credentials and a fixed list of sensitive locations are denied, and the source says "learning data remains readable". So a model that knew the path could read raw session JSON. No prompt tells it the path, and this is not a designed feature.

**Where the data comes from and what it costs.** A three-stage extraction pipeline (extractor → identity auditor → deterministic merger) is the only writer. It runs fire-and-forget after a turn settles, only for non-practice sessions, only when the session has at least `graph.extractionChunkTokens` (default 4096) uncovered tokens, and never under tests. It reads **teacher prose only** — assistant text and successful `send_to_user` text, each tagged `TEACHER [id]`; learner messages, thinking, quiz blocks and tool results are invisible. Each batch of ≤4096 estimated tokens costs at least two model calls on the **cheap** model slot by default (per-role overrides can change it; extractor, up to 4 turns; auditor, up to 16 turns), and the auditor also sees five ranked candidates per new proposition. Results are appended to JSONL ledgers (`nodes.jsonl`, `chains.jsonl`, `sessions.jsonl`, `coverage.jsonl`, plus `sources.json`). The prober's two tools re-read those ledgers on every call and cost no model call; their output is unbounded (one line per session, one line per proposition) and there is no pagination.

**How the prober is told to use it** (`src/agent/prompts/prober/10-probe-doctrine.md:9`, verbatim):

> `list_sessions` and `list_propositions` show what he already holds from earlier sessions — a strand held solid needs no re-probing. If the tools aren't there, the map is off — just probe.

That sentence claims more than the tools deliver: they cannot distinguish "a strand held solid" from "a proposition mentioned once". The tool descriptions themselves are more careful ("shows what he has already covered and when").

## Evidence

### 1. The two prober tools, exactly

`src/agent/tools/graph.ts:43-80` builds `list_sessions` and `list_propositions`.

- `list_sessions` (`graph.ts:46-63`): description says "every chat or imported-notes file that ever contributed a proposition, most recent first… Each line: the session's name, kind (chat/file), how many propositions were born in it, its dates, and its id". Output format at `graph.ts:57-61`:
  `${i+1}. ${s.name} (${s.kind}, ${s.propositions} proposition(s), born ${s.createdAt ?? "unknown date"}${s.updatedAt ? `, last active ${s.updatedAt}` : ""}) — id: ${s.id}`.
  Empty graph → "The knowledge graph is empty — no session has contributed propositions yet."
- `list_propositions` (`graph.ts:64-79`): description says "Names only — no statement text, no session contents (owner ruling 2026-09-23: the map's ORGANIZATION is your business, its prose is not)." Output is `- ${p.name}` per proposition (`graph.ts:76`). Unknown id → "No propositions born in session … Call list_sessions for the current ids."

The file header (`graph.ts:9-25`) still says "Names + levels + dating ONLY" — **"levels" is stale**: understanding levels were deleted on 2026-09-27 (`src/core/graph.ts:678-679`: "no understanding levels; assessment is territory and nothing writes it until that module exists"). The implementation returns no levels.

The tests pin the contract (`tests/graph-tools.test.ts:111-190`): registration only when a store is passed; "names, kinds, counts, dates, ids — in the prober's voice, no statements"; "names only — what the session covered (2026-09-27: no levels, no dating)"; honest empty and unknown-id answers. A deleted chat whose propositions survive is reported as `kind: file` named by its raw id (`src/core/graph.ts:657-667`; test at `tests/graph-tools.test.ts:135-136`).

### 2. Where the data comes from

`src/core/graph.ts:609-698` is the data seam:

- `GraphSessionEntry` (`graph.ts:617-636`): id, name, kind, createdAt, updatedAt, proposition count.
- `graphSessionIndex` (`graph.ts:638-676`): partitions the graph by **birth session** (`birthSessionPartition`), joins chat titles from `chatStore.listChats()` and imported-file paths from `graphStore.readSources()`, sorts by last activity then creation then id. A chat with no record falls into the file branch, so its "name" is its id.
- `graphSessionPropositions` (`graph.ts:688-698`): nodes whose `birthSessionOf(node)` equals the id, returning `{nodeId, name}` only, sorted by id.

Birth = the node's **first surviving provenance point** (`src/core/session-clusters.ts:47-52`). A proposition met again in a later session keeps its birth session; the later encounter only unions provenance. So the prober cannot see re-encounters, and `list_propositions` for a later session will not mention a proposition that was merely revisited.

### 3. Registration and the settings gate

- `src/core/settings-resolution.ts:284-290`: `graphToolsEnabled` = graph master switch AND `agent.graphTools.enabled` (absent = on).
- `src/server/chat-handler.ts:787`: the prober gets `graphStore` only when that gate is open; `:756` does the same for practice; the teacher branch (`:768-780`) passes no graph context at all.
- `src/agent/tools.ts:270-283` documents the prober's `graphStore` seam; `:341` registers `proberGraphTools` when present. `createTeacherTools` (`src/agent/tools.ts:435-470`) has no graph reader — only quiz/ask, read/ls/find/grep, show_image, plan tools and job tools.
- `src/agent/tools/practice.ts:192-224`: practice registers `proberGraphTools` when `ctx.graph` is present.
- `docs/architecture.md:141` (upstream's own doc): "Prober/practice graph tools require both graph and graph-tool switches; the teacher has no graph-reader registry."

### 4. What is stored, and when

`src/core/contracts/graph.ts`:

- `GraphNode` (`:113-136`): id, short `name`, precise `statement`, `aliases`, `createdAt`, `provenance` (list of `{chatId, messageId}`).
- `GraphChain` (`:32-50`): premises that jointly entail a conclusion, plus provenance.
- `ProvenancePoint` (`:68-78`), `NotesSource` (`:80-96`), `SessionCheckpoint` (`:138-146`), `CoverageEntry` (`:148-158`).
- The store-format comment (`:159-200`) states the graph is "an extraction of the reasoning chains from all teaching sessions (and imported notes) — NOTHING else: no quiz outcomes, no understanding assessments (2026-09-27 cleanup)"; "Quiz events and understanding observations are GONE — the pipeline is the only session→graph bridge".

`src/store/graph.ts:1-33`: append-only JSONL ledgers — `nodes.jsonl` (first line per id defines it, later lines union aliases/provenance), `chains.jsonl`, `sessions.jsonl`, `coverage.jsonl`, plus `sources.json` for imported notes.

When it runs (`src/server/turn-service.ts:94-140`): after a turn settles, if the turn actually dispatched, the session is not practice, and the graph master switch is on, `triggerExtraction` compares uncovered tokens against the configured budget and fires `runExtraction` without blocking the turn; missing models or keys skip honestly; failures leave coverage untouched so the next trigger retries. A manual route exists too (`app/api/graph/coverage/extract/route.ts:1-50`, "the manual extraction affordance… whatever its size"), and notes import has its own front door (`app/api/graph/import/route.ts`).

Inside the pipeline (`src/agent/subagents/extraction.ts:1097-1235`): coverage diff → batches of ≤`chunkTokens` → per-batch extractor → serialized auditor → merger → coverage checkpoint. `chunkTokens` is `deps.getChunkTokens?.() ?? FACTORY_SETTINGS.graph.extractionChunkTokens` (`:1122`), and the app's pipeline instance is created **without** `getChunkTokens` (`src/server/chat-handler.ts:135-148`), so batching always uses the factory 4096 while the trigger uses the configured value. Upstream's own docs say so (`docs/architecture.md:123`), and the manual route's comment claiming the pipeline batches under the setting (`app/api/graph/coverage/extract/route.ts:5-7`) is stale.

### 5. What the extraction view contains (and therefore what can never reach the graph)

`src/core/coverage.ts:1-50`: "THE TEACHER'S PROSE IS THE UNIT… the extractor sees ONLY the teacher agent's prose — ordinary text blocks and explicit `send_to_user` messages. No learner messages, thinking, other tool calls/results, or quiz blocks." `messageViewLines` (`:38-48`) returns nothing unless the message role is `assistant`, and emits `TEACHER [id] text` per learner-facing block. The check is role-based, not phase-based.

Consequences for the decision: the learner's answers, confidence, thinking and quiz outcomes are **not merely unread by the tutor — they are never extracted**. The graph cannot contain them even in principle at this commit.

The extractor's doctrine (`extraction.ts:403-470`) also forbids learner/teacher/session content in a proposition: "The graph holds TRUE ideas about the world, nothing else — never anything about the learner, the teacher, or this reading: not 'the learner understands X' but X. A misconception enters as its TRUE correction."

### 6. The auditor's separate, richer readers

`src/agent/tools/graph.ts:86-207`: the extraction auditor gets `find_candidates` (batched BM25-style lexical lookup, five candidates per page, cursor continuations), plus its own `list_sessions` (no timestamps) and `list_propositions` (**full statement text**). These are for identity work during extraction, not for teaching; they are not registered on any teaching agent. `CANDIDATE_PAGE_SIZE = 5` (`src/core/proposition-candidates.ts:35`, seen by search, not read in full).

### 7. The prober prompt, and how it is told to use the results

`src/agent/prompts/prober/10-probe-doctrine.md:9` (quoted in the Answer) is the only place in any prompt that mentions earlier sessions — searched `src/agent/prompts/` for "earlier", "previous session", "last session", "prior": the only other hits are unrelated (images, practice doctrine, side conversations). The teacher's prompt directory never mentions the graph or past sessions.

The practice prompt mentions the readers once (`src/agent/prompts/practice/00-base.md:33`): "The side tools. The learner's files (read, ls, find, grep — PDFs through a pdf job) and the map readers (list_sessions, list_propositions) cover the occasional need: no picked propositions — look at the map". The practice doctrine says the session's own evidence is the record (`practice/10-doctrine.md:11-14`, `:67`), so no cross-session carry there.

### 8. The other paths that carry something from earlier sessions

- **Graph picks at session creation** (`app/api/chats/route.ts:23-73`): a practice session can be created with up to 64 `{id, name, statement}` picks plus the chains among them; they become a `graph-context` marker as the session's first message (`src/core/native-messages.ts:309-352`). This is the only path where a *statement* reaches a lesson, and it is learner-driven, capped at 64, and practice-only.
- **Plugin API** (`src/core/plugins.ts:71-88`, `src/server/plugin-learning.ts:18-50`): `learning.getSession(id)` returns the complete `ChatRecord` — "Transcripts preserve learner answers/thinking not represented by the graph" — and `learning.graph()` the snapshot; plugins can contribute tools to prober/teacher/practice (`plugins.ts:127-137`, wired in `src/agent/teacher-agent.ts:228-236`).
- **File tools** (`src/agent/tools/fs-shared.ts:52-107`): the denial list is credentials and sensitive home locations; the comment at `:107` says "Only credentials are app-private denials: learning data remains readable". Explicit paths are not filtered by `EXCLUDED_DIR_NAMES` (that applies to walks only, `:41-46`). So `read` on a chat JSON under the data dir is not blocked. Nothing in the prompts points the model there.
- **The bundled skill** (`skills/learnharness/SKILL.md`): an external-agent reader over the data folder — full sessions including answers, confidence, thinking, plus graph readers. Its warnings are explicit: the graph "is an intended map of domain knowledge encountered in teaching or imported notes—not a stored mastery assessment. A proposition being present does not establish that the learner understood, accepted, or retained it. Absence does not establish ignorance: extraction can be disabled, incomplete, or not yet run." And "This is an archival view, not a replay of what the learner has seen."

### 9. Upstream GitHub check

Opened `https://github.com/amosblomqvist/learnharness` and the per-file history pages for `src/agent/tools/graph.ts`, `src/core/graph.ts`, `src/agent/prompts/prober/10-probe-doctrine.md` and `src/agent/tools.ts`. Newest commit dates on those pages: 31 Oct 2026, 8 Nov 2026, 7 Oct 2026, 2 Nov 2026 — all at or before the local clone. A fetched clone of `main` reports HEAD `cb25c8e` (2026-11-12), the same commit as the local clone. **Nothing relevant changed after the commit read.**

### 10. Claims in the local docs: what holds and what does not

**`.scratch/reports/knowledge-graph-port-plan.md`**

Holds:
- "upstream's prober prompt still calls its map 'what he already holds,' although its tools now return coverage names only. Do not copy that inference." — correct (`10-probe-doctrine.md:9` vs `graph.ts:71-78`).
- "The prober's `list_sessions` returns birth sources/names/kinds/counts/dates/IDs; `list_propositions` returns **names only**, not levels, statements, answers or past assessment. This is not a full 'read past sessions and judge understanding' API." — correct.
- "The auditor has richer, separate readers." — correct (full statements; no dates).
- "The teacher has no graph-reader registry; practice can have the prober readers." — correct.
- "Explicit graph picks at creation are another path: up to 64 supplied id/name/statement picks, plus current chains among selected graph nodes, become a saved graph-context marker before the learner's first message." — correct, including the 64 cap.
- "graph tools' header mentions levels although implementation returns none" — correct (stale comment at `graph.ts:15`).
- "Trigger and batch budget are not wired identically: the handler passes the configured value to the trigger, but its pipeline construction does not inject `getChunkTokens`." — correct; I also found the manual route's comment making the opposite claim.
- "Upstream extractor/auditor both map to the Cheap slot." — correct (`src/core/settings.ts:331-332`).
- "Extractor defaults to 4 model turns; auditor allows 16." — correct (`src/agent/subagents/submit-agent.ts:114`; `extraction.ts:610`).
- "Five ranked candidates per finding, BM25-style lexical ranking, no embeddings." — correct (`CANDIDATE_PAGE_SIZE = 5`; auditor prompt at `extraction.ts:559-580`).
- "Backfill header says wipe but the body does not; the script builds a pipeline without `engineFor`." — correct (`scripts/backfill-graph.ts:1-27`; the pipeline refuses absent stage runtimes).
- "coverage's old `batchTag` comment mentions understanding events" — correct, though the lines have moved (now `src/core/coverage.ts:180-190`: "its fresh understanding observations land as new events — the most-recent fold sees the update").
- "The cache audit… Its readers should return ordinary saved tool results, never inject a changing global graph into the leading system prompt." — the factual half holds: upstream's readers are tools, and the file header says "context injection is dead" (`graph.ts:9-13`).

Nothing in this report's scope is wrong or out of date. Its one soft spot is inherited, not its own: it repeats upstream's "levels" only to flag it as stale, which is right.

**`.scratch/specs/context-prompt-plan/F-graph.md`**

- "graph readers must be ordinary tools returning saved results, never text added to the instructions" — matches upstream's design.
- F2 "Arm `list_sessions` and `list_propositions` for a configured graph capability; stable declarations across an epoch, returning normal durable tool results" — matches.
- "One rule in the prober contract: prior coverage is context for choosing questions, not evidence of knowledge and not source support." — this is a proposed *fix* to upstream's overstated doctrine sentence; it holds as a description of the problem.
- F0.4 "Eligible text: teacher-phase assistant prose after the handoff, from completed turns only (narrower than upstream's 'any assistant text')" — the "narrower" comparison is right: upstream filters by assistant role, not by phase or stop reason (`src/core/coverage.ts:44`).
- Nothing in F-graph is factually wrong about upstream. It does not claim that upstream carries assessments across sessions.

**`docs/course-map-plan.md` §3 and §8**

§3, LearnHarness row:
- "None… Searching for curriculum, learning path, roadmap, study plan, track and next session in `src/`, the prompts and the README found nothing." — the substance holds at cb25c8e: searching `src/`, `docs/` and `README.md` for curriculum/learning path/roadmap/study plan returns only archived vision/plan docs. ("track" and "next session" were not searched.)
- "A knowledge graph of taught propositions." — holds, with the caveat that only teacher prose is extracted.
- "The prober reads it through `list_sessions` and `list_propositions`: **names, levels and dates only** (`src/agent/tools/graph.ts` 9–26)." — **wrong on "levels".** The cited lines are the stale header comment; the code returns no levels (deleted 2026-09-27). The dates are session dates only; propositions carry no dates in this view.
- ""a strand held solid needs no re-probing" (`prober/10-probe-doctrine.md` 9)" — the quote is accurate, but as a description of what upstream *delivers* it overstates: the tools cannot report which strand was held solid, only which propositions were covered.

§8, "Carry-forward to the next facet's probe":
- "Adapted from LearnHarness `prober/10-probe-doctrine.md` 9" — the *prompt sentence* is adapted from there, but the **input** it proposes (saved `probe_done` strands with assessment text and `forLearner`, last plan node, counts of teaching checks right and wrong with confidence) is **not** something LearnHarness carries. Upstream carries none of it. Presenting §8 as a reduced LearnHarness carry-forward is misleading; it is a new mechanism that uses upstream's sentence as its prompt hook.
- "Delivery: request system text, like the evidence catalog. It is not a tool and not a schema change." — this is the *opposite* of upstream's design ("context injection is dead"; on-demand tools) and of F-graph's own rule ("graph readers must be ordinary tools"). Not a factual error about upstream, but a contradiction with the port plan that the design should resolve explicitly.
- "It is limited to roughly the 5 most recent facet sessions and a fixed character budget." — a plan, not an upstream fact; upstream has no cap or pagination on its readers.

**`docs/learnharness-notes.md`** (header: checked against source at 2026-10-29)

- "The knowledge graph records what was covered, not what was understood." — holds.
- "Understanding levels and the events ledger were deleted." — holds.
- "The bundled skill (`skills/learnharness/SKILL.md`) warns that a proposition being present does not show the learner understood it." — holds (SKILL.md "Two different kinds of evidence").
- "The probe reads past sessions through `list_sessions` / `list_propositions` and **judges from the evidence there**." — **overstated / out of date.** There is no evidence there: names of propositions and session dates. The probe judges from its own questions in the current session; the tools only tell it what was covered before. This is exactly the inference the port plan warns against ("Do not copy that inference").
- The header's "2026-10-29" is older than the commit read (2026-11-12); nothing in this entry changed in between (the prober tools' last commit is 7 Oct 2026; `tools.ts` 2 Nov 2026).

## Not checked

- `src/core/proposition-candidates.ts` was not read in full; only `CANDIDATE_PAGE_SIZE = 5` and the BM25 constants were seen by search. The "five ranked candidates, BM25, no embeddings" claim rests on those hits plus the auditor prompt and the port plan.
- `src/core/graph.ts` was read only at `:560-698` (the session seams) plus targeted searches; the merge/simplification code was not re-read.
- `src/store/graph.ts` was read at `:1-120` of 318 lines; the write/merge paths were not read.
- `tests/session-clusters.test.ts`, `tests/extraction.test.ts`, `tests/coverage.test.ts` were not opened; only `tests/graph-tools.test.ts` was read in full.
- `docs/architecture.md` was read at `:130-165` plus two targeted searches, not in full.
- No app was run, no extraction was executed, no model was called, and no data folder was opened. All cost statements are from source (model slots, turn budgets, token budget), not measured.
- The GitHub check relied on the commit-history pages and a fetched clone's HEAD; I did not diff the fetched tree against the local clone file by file.
- I did not check whether any *community* plugin in the wild uses the plugin learning API to feed sessions to a tutor.
- I did not read `private study notes` (excluded by the ticket).
