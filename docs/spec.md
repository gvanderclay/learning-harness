# learning-harness: spec

Status: written 2026-10-30 from a design session. The version 1 backend (`packages/`) and the probe presentation in `app/` are built and run against the faux provider; the next milestone is the real ChatGPT probe in `PRODUCT.md`. Settled decisions this spec does not state are in `decisions.md`.

## 1. Purpose

A macOS learning companion with an agent tutor and hands-on labs. New learning starts from the learner's goal; the tutor helps establish current understanding and proposes a route, including a suitable lab when useful. The learner does not have to choose a lab to begin. The first use is preparing for senior and staff system-design interviews; the course can move to other goals later, so nothing in the app is interview-specific.

The app holds the machinery: agent loop, tools, phases, prompts, UI. The course (specs, notes, the learner's lab code, session records) lives in a separate course repo that the app reads and writes (§5).

## 2. Where the method comes from

The teaching method is copied from LearnHarness (https://github.com/amosblomqvist/learnharness, AGPL-3.0; copying is fine, this is personal use). Read these before changing any prompt or phase:

- `docs/teaching-methodology.md`: the theory (knowledge states, one reasoning step at a time, foundations, checks).
- `src/agent/prompts/`: the phase prompts (`prober/`, `teacher/`, `practice/`, `shared/`) and `system-prompt.md`.
- `docs/probe-teach-split.md`: one transcript, a separate agent per phase.
- `docs/architecture.md` §5 (the turn), §5.1 (background jobs and result delivery).

**The copy rule.** Copy LearnHarness as closely as possible. Deviate only where this app's setup forces it, and record each deviation and its reason in §11. Any other change waits for evidence from a lab's `notes.md`.

This repo will hold its own `teaching-methodology.md`, started from theirs, with lab sections added (building, measured runs, who writes what) and each adaptation marked.

## 3. Scope

**Version 1 lab tracer:** one lab session, end to end, on an existing lab spec: goal check → probe → plan → teach (with predict/check and confidence) → build steps → measured runs and their checks. This selected-lab slice does not define the permanent new-session entry; goal-first product direction is recorded in §4. Plus one background job type: research. It is built in milestones, each judged in hands-on use before the next is added. The first is the real probe (`PRODUCT.md`): the selected lab spec is supplied, the tutor probes, and the session ends at a saved, read-only starting-point assessment.

**Later, in rough order:** debrief; live practice (below); drill (spaced, blind-graded review); spec writing for new labs; course catalog and re-check across labs; Claude subscription through the Claude Code CLI; knowledge graph; dictation; interactive demos.

**Current bounded milestone (owner, 2026-11-08):** build-help doctrine and one measured run on the existing cache-stampede single-flight code, in the ongoing new-learning teacher. `build-measured-runs-plan.md` and `decisions.md` §17 define the approved slice: learner-written predictions/observations and external commands, tutor explanation/interpretation, no code changes or tutor file edits. Agent-written scaffolding, write/shell tools and Podman integration remain later work; this does not complete all build steps or lab checkpoints.

**Live practice** follows LearnHarness's `src/agent/prompts/practice/`: a separate session at the end of each lab, covering that lab with problems from earlier labs mixed in, so the target idea isn't fresh when a problem arrives. Problems are recall, discrimination (pick the right tool between near-twin situations) or composition; hints go one rung at a time; the agent judges answers live and retests every miss before the session ends. Before a problem is posed, a separate agent that sees only what the learner would know, without the model solution, tries to solve it (§11).

## 4. The learning journey and lab session

**Product direction (owner confirmed 2026-11-05; `decisions.md` §10):** start new learning from the learner's goal, clarify and probe current understanding, then propose a route with a suitable lab when useful. The learner approves the plan before teaching. Goal, probe and lab fit can inform one another; no mandatory lab selection at entry.

**Implementation boundary:** the approved goal-first slice (`goal-first-learning-plan.md`, `decisions.md` §§11–12) starts version-2 learning sessions without lab material, alongside version-1 selected-lab probes. New learning continues from assessment into a teacher-authored plan and predict/teach/check cycles; an explicit optional lab choice keeps the same conversation and stored material snapshot. Legacy v1 records retain their assessment-only ending. The lab-scoped APIs, loader and prompts below remain the legacy tracer's contract, not a requirement to choose a lab at entry. No historical-record migration or cross-lab scheduler is introduced. Implementation and offline verification status are recorded in the plan; owner-run acceptance is separate.

Within an agreed lab, phases run in this order; each has its own system prompt and tool set (§6.2).

### 4.1 Goal check

Before the probe, the agent checks the lab is still the best use of the learner's time for the current goal (technical interviews first). It reads the lab's spec, the course's study plan and catalog when present, and the evidence from earlier labs. It can propose:

- trimming or refocusing this lab,
- doing a different lab from the catalog first,
- a lab not in the catalog, found by background research (§6.5), pitched in a few lines with sources.

The learner decides. Course-level changes (catalog, study plan) are proposed, approved, then made by the agent.

For the first probe-only milestone, the tutor uses the learner's opening words and the selected lab spec to find the current aim and assess lab fit before graded probing. It asks only for clarification that would change scope; a concrete aim needs no repeated question. It may propose trimming or refocusing this lab; the learner decides. This is measurement, not teaching or orientation. Other-lab suggestions, research, study-plan/catalog access and course edits are deferred.

Source: LearnHarness's probe step 2 ("make the goal concrete"), extended to the course.

### 4.2 Probe

Follow `src/agent/prompts/prober/10-probe-doctrine.md`:

- Work out the strands (topics the lab depends on) from the spec's Goal and Crux.
- In the first milestone, use the whole selected spec and this conversation only; other labs' starting points and session records are not supplied. Later, read earlier evidence and skip strands already shown solid.
- Bracket each strand one question at a time: find a floor (reliably right) and a ceiling (wrong or unknown). Enter near the top; jump up on confident right answers; narrow down on misses; dig into misconceptions.
- Questions are graded: multiple choice with a confidence slider, or free recall (§7).
- Conclude with `probe_done`: per strand, floor, ceiling, misconceptions, where to start.

The assessment is saved in the session record (§8) and shown read-only; the probe does not edit the lab spec. Later sessions and labs read earlier assessments from the session records.

### 4.3 Plan

Follow `teacher/10-planning.md`. After the probe, the agent presents a short plan for this lab: which steps, what the probe let it skip or add, and why. The learner confirms before teaching starts. The plan is redrawn mid-lab when answers show it was wrong.

### 4.4 Teach

Follow `teacher/05-method.md`, `20-teaching.md`, `28-predictions.md`, `30-question-principles.md`: one reasoning step at a time, each as predict → teach (resolving the prediction) → check. A missed check is repaired before anything builds on it. This applies to every concept the agent teaches mid-lab, not only the Crux.

### 4.5 Build steps

The spec marks each piece of work "you write" or "agent writes" (§5.2). The rule behind the marks: the learner writes a piece when writing it teaches something (for cache-stampede: the queries, the cache read path, the stampede fix); the agent writes a piece when the learner's writing it teaches nothing (for cache-stampede: the Fastify server boilerplate, Compose services, seed SQL). Marks are revised at debriefs and evolve.

On "you write" pieces, the agent helps by phase: on the lab's Crux, hints → a question that surfaces the wrong belief → the answer in one sentence only when asked; direct answers for tooling (`teaching-methodology.md` §12).

For the current one-run experiment (`decisions.md` §17), the existing code suffices: the learner writes predictions/observations and runs externally; the tutor explains and interprets, writes no code and edits no files. If Who writes is missing, agree the split before work; the owner adds cache-stampede's section by hand. The full code-ownership split above remains future scope.

### 4.6 Measured runs

The learner runs lab commands in their own terminal. Explain what the experiment can establish before asking for documentation; each external step says what to run, why, where and what to bring back. In the current slice, evidence is pasted summary/logs or the teacher's existing `read` of a learner-named run file inside an already-allowed folder. Ask which run and time window the evidence covers; a filename cannot establish freshness. Historical spec Results are not a fresh run. No auto-grant, watcher or JSON importer; a denied read falls back to paste or Settings (`decisions.md` §17).

Before each run, collect a number or yes/no outcome, a typed confidence %, and a "because" conversationally with the existing ungraded `ask_user_question`; ask for any missing part before the run, and have the learner write the complete prediction in the spec's `## Predictions`. The agent keeps its own expected numbers private until the prediction is written; this is doctrine, not a durable or auditable commitment. No new prediction tool or hard validation is introduced.

After each run, the learner records observations in `## Results`. Request missing evidence before interpretation and bound claims to supplied evidence: a latency summary alone cannot establish fetch coalescing. Ask the learner to explain the gap between prediction and result and wait for the reply; if there is no gap, ask why it matched. Resolve confusion before one `quiz`/`explain` transfer check, tagged with `nodeId` and `type: "check"`, applying the idea to a new case. Repair a miss before continuing. Repairs happen in chat; nothing extra is written to the spec.

### 4.7 Notes on the format

When something about the lab format works, causes friction, is missing or is too much, the agent proposes a one-line note tagged `works`, `friction`, `missing` or `too much` for the lab's `notes.md`, and writes it after the learner approves. These notes are the evidence the copy rule (§2) requires before changing the method.

## 5. The course repo

### 5.1 Location and layout

The course repo's path is configurable. Today it is `~/workspace/legacy-labs`, with one folder per lab at the root (`<lab-id>/spec.md`, `<lab-id>/notes.md`, plus the lab's code). A later restructure moves it to a `software-learning` repo with `labs/<id>/`, `course/` (study plan, catalog, topics) and `research/`. The app finds labs through one setting, the labs directory, so the move needs no code change.

### 5.2 What the app reads and writes

| File | Read | Written by |
|---|---|---|
| `<lab>/spec.md` Goal, Scope, Crux, Checks, Path | yes | course author |
| `<lab>/spec.md` `## Who writes` | yes | course author; agent proposes changes at debrief |
| `<lab>/spec.md` `## Predictions`, `## Results`, `## Decisions` | yes | learner |
| `<lab>/notes.md` | yes | agent, after learner approval (§4.7) |
| `<lab>/sessions/<session-id>.json` | yes | app (§8) |
| the lab's code | yes | learner or agent, per `## Who writes` |

`## Who writes` is new. Until spec writing is an app feature, add it to a spec by hand.

## 6. Backend

Version 1 is split into domain packages, each with its own pure core (logic that does no I/O, so it is tested without a server). Each is a pnpm workspace package under `packages/`, tested with `node --test` and the faux provider. The boundaries follow the seams the spike's code already had; the evidence for each is in `docs/spike-results.md`, "Proposed version 1 packages".

- **`contract`**: the TypeBox wire schemas, including the stream events. A pure leaf that imports nothing; `session` and `server` both depend on it. Reason: `session` emits the wire event types, and `server` depends on `session`, so schemas inside `server` would make a cycle.
- **`questions`**: question tool schemas and descriptions, input checks, argument repair, shuffling, grading, the model-facing answer, and building a question entry from a raw call. The shell is only the `AgentTool` wrappers.
- **`record`**: the session record types, repair on load and record invariants. The shell is the atomic file store. Repair asks `questions` which tools are question tools.
- **`phases`**: prompt composition, each phase's tool set, and the current phase from the record's handoff events. The shell reads the prompt files. Its own package so prompt copies from LearnHarness are tested apart from turn logic.
- **`models`**: provider and model selection, the environment allow-list, explicit request options. The shell is the credential store, sign-in and model wiring.
- **`session`**: the turn state machine (which commands get 202, 400, 404 or 409) and the mapping from agent events to stream events. The shell builds the `Agent` each turn from the record, saves at `message_end`, and delivers job results at safe points (§6.5).
- **`server`**: Fastify routes, Bearer auth, SSE, OpenAPI generation and the drift check.

Container tools, research jobs, course-repo access and compaction get their boundaries when the first feature that needs each is built (§13). The frontend's SwiftPM targets (§10) also split by domain.

### 6.1 Packages

Node, TypeScript. Pi packages at one pinned version (currently 1.4.0):

- `@earendil-works/pi-ai`: providers, model catalog, OAuth sign-in and refresh, a pluggable `CredentialStore`, retries (`retryAssistantCall`), overflow detection, the faux provider for tests.
- `@earendil-works/pi-agent-core`: the agent loop (`Agent`: `prompt`, `steer`, `followUp`, `abort`, events), `prepareRequest` (load the saved record before each request), `beforeToolCall`/`afterToolCall`, `finishTurn`.
- From `@earendil-works/pi-coding-agent`, individual pieces only: `createBashToolDefinition` and the other tool factories with their `Operations` interfaces, `withFileMutationQueue`, truncation helpers, compaction helpers (`findCutPoint`, `shouldCompact`, `estimateTokens`). Not its `AgentSession`, session storage or resource loader.

Possible later: `pi-codemode` (sandboxed tool scripts), `pi-mcp` (MCP client). Not used: `pi-tui`.

### 6.2 Phases

One transcript per session. Each turn, the backend builds the agent for the current phase from the saved record: that phase's system prompt and tool set, over the whole transcript. A successful saved `probe_done` result ends probing. In new learning, the fresh teacher runs only after the prober settles, over the same saved transcript and handoff marker. The teacher presents the plan and asks for confirmation conversationally; there is no `plan_confirm` transaction or third agent. The first node-tagged `quiz`/`explain` call is the displayed planning-to-teaching seam, not the confirmation message or map creation. This follows current LearnHarness phase code; its archived `docs/archive/probe-teach-split.md` is historical, not the authority for phase folding.

As in LearnHarness, every request starts with one leading system prompt, composed for the current phase, and only that phase's tools. System messages are not saved in the record, and a handoff marker is sent to the model as a user-role message. The marker stores its text when it is saved, so editing the handoff prompt never rewrites an old session's history (LearnHarness: `src/agent/prompt-segments.ts`, `src/agent/teacher-agent.ts`, `src/core/native-messages.ts`). The spike also tested a persisted mid-conversation prompt update instead (`docs/spike-results.md`, A1 and A2); it works, but nothing forces it, so version 1 copies LearnHarness. A phase switch changes the leading prompt and may reduce prompt-cache reuse; the spike did not establish the effect, since no spike request read from the cache at all. Version 1 measures it (§12).

Prompts are composed like LearnHarness's `src/agent/prompts/`: a shared base, numbered files per phase joined in order, and a shared appendix for tool mechanics. Tool descriptions say what a tool does; how to use it well lives in the prompts.

### 6.3 Tools and the container

The first probe milestone arms only the selected grading tool, `ask_user_question` and `probe_done`. It has no filesystem, search, execution, PDF, research or persistent-map tools. When relevant material is missing, the tutor asks the learner to paste the necessary excerpt. The whole selected spec (including Expert model, Predictions and Results) is supplied, without other labs' material.

The approved goal-first slice adds only teacher `lab_list` (IDs/title/Goal) and `lab_read` (a contained spec by lab ID), plus the learner's native Use this lab command. A spec read is saved as read-only material, not learner evidence or association. Explicit choice saves the association and exact snapshot atomically without moving the neutral record. The prober has no course-read tools, but can use a spec supplied by a native choice. These bounded operations do not expose arbitrary host paths or execution.

**Approved follow-up:** `decisions.md` §13 and `learning-ui-repair-plan.md` authorize recognizable completed-answer review and stable streaming, followed by read-only learner-allowed local reference folders. This narrowly extends the lab-only reading boundary for new learning; it does not add web fetching, unrestricted host access, automatic ingestion, writes or execution. Local reference reading is separate from the future Podman build/command tools below. Legacy probes retain their original contract. Exact copied tool semantics/capability adaptations must be checked and recorded in §11 during implementation; this authorization is not a claim of current tool availability. The completed-answer/streaming renderer pass and the reference-folder tools (new-learning prober and teacher; §11) are implemented. Verification and native acceptance limits are tracked in the repair plan.

For the later phases that need them, the agent's command and file tools run inside a Podman container with the course repo mounted read-write and network on. Nothing else from the host is mounted. There are no per-file permission rules; add them only when a real problem shows up.

Tool sets per phase follow LearnHarness, plus the file and command tools in phases that build. The learner's lab commands run on the host, in the learner's terminal, not through the agent.

### 6.4 Models and credentials

- Providers for version 1: OpenAI with Sign in with ChatGPT (`openai` provider, OAuth), or OpenCode Go (`opencode-go` provider, `OPENCODE_API_KEY`). Version 1 uses one provider for every role.
- No Anthropic in version 1. Later: a Claude Code CLI provider, as in LearnHarness's `src/agent/claude-code/` (a `pi-ai` provider that drives the official `claude` CLI and exposes app tools over a local MCP bridge). Request reshaping that imitates Claude Code (as `@gotgenes/pi-anthropic-auth` does) is out.
- The app has its own credential store and its own sign-in. It does not read or refresh Pi's `~/.pi/agent/auth.json`, because rotating refresh tokens shared between two programs can invalidate each other.
- Credentials live in a mode-0600 file under `~/Library/Application Support/<app>/`, written with a lock and an atomic rename, as in the spike (07). The backend refreshes the ChatGPT token itself and writes the rotated refresh token back. Reason: it is tested, and Pi stores its credentials the same way; Keychain access would need either a new app–backend channel for rotated tokens or a CLI that puts the secret in process arguments.
- `openai` is used only through the app's own OAuth store, never an ambient OpenAI key; OpenCode Go only through `OPENCODE_API_KEY`. Sign-in uses OAuth callback port 1455 and fails while another program holds it.
- Environment boundary: pi-ai falls back to `process.env` for any setting the injected environment lacks (`utils/provider-env.js`), so a shell's `PI_CACHE_RETENTION` changed spike requests (A2). Version 1 sets every request option explicitly, `cacheRetention` at least, and the app starts the backend with an allow-listed environment (§10).
- Request defaults: the same thinking level in every phase, the first the model supports in LearnHarness's order medium, low, high, minimal, xhigh, max (`src/core/settings.ts` `DEFAULT_THINKING_ORDER`; a non-reasoning model gets off), and no output cap beyond the model's maximum. Whether LearnHarness sets an output cap on any provider path is unchecked. The ChatGPT sign-in path drops `max_output_tokens` and `prompt_cache_retention` anyway.

### 6.5 Background jobs

Version 1 has one job type: research. The agent dispatches a question, keeps teaching, and the brief (with sources) arrives later as a message in the session. Follow `teacher/40-jobs.md` for how the agent uses it and `docs/architecture.md` §5.1 for delivery: a finished job's result is saved as pending, then delivered into the session at the next safe point (no turn running, no question open), exactly once.

Later job types reuse this: the blind practice-problem checker (§11), the drill grader.

### 6.6 Turns, resume and compaction

- One turn at a time per session; a message sent while a turn runs is rejected with 409. The app follows turn state from `agent_start` and `agent_end` only.
- Each command (message, answer, continue) carries an id chosen by the app. A retried command with the same id returns its saved receipt instead of acting twice; the same id with a different payload is rejected with 409.
- Question tools have no server-side execution, as in LearnHarness (`makeQuestionStopper`): `finishTurn` ends the turn when the batch holds a question call and none of its question results is an error (invalid arguments return an error result and the model retries within the turn; LearnHarness `src/agent/teacher-agent.ts` `makeQuestionStopper`). A question tool runs only when the record saved a question entry for that call in its own assistant message; a call without one gets the record's input error, and the model retries within the turn (§11). `execute` returns a placeholder that is never saved; the record ends at the unanswered call plus its question entry. The frontend shows the question, and the answer arrives as the next request. A question pending when the app restarts is still pending after restart.
- Repair on load (spike `recovery.ts`): skip calls in assistant messages that ended in `error` or `aborted`; match results to calls within the owning batch, never by a global id set; pose a question call with no entry again only if it is the record's last message, not a `"length"` stop, validates as execution would, and is legal for that record's agent boundary and historical map; close every other hanging call with a persisted `isError: true` "interrupted" result (§11). A prober question after conclusion never gets an entry. Legacy records remain terminal; new learning permits teacher questions only after the durable handoff. Repair applies the same boundary and preserves legal teacher questions after restart. Clean up stale `<id>.json.<pid>.tmp` files a kill during save leaves.
- The record keeps a ticket for the running turn, so a load can tell an interrupted turn from a finished one. After a crash mid-turn, when the record ends at an answered question or at the learner's message, the app shows a "Continue" action that reruns the turn when the learner clicks it. Reason: an interrupted turn's tool side effects are unknown. A partly streamed reply is lost, since messages are saved at `message_end`.
- On reconnect the app receives a full-history snapshot, then lifecycle state, then live events (`decisions.md` §4).
- Two learner messages in a row need no merging; both providers accept them.
- Compaction: Pi's cut-point logic from `pi-coding-agent`, with a teaching-oriented summary prompt, as LearnHarness does (`docs/compaction-accounting.md`).

### 6.7 Backend tooling

Set up once at the repo root and kept for version 1. The spike's code is throwaway (`decisions.md` §5); its tooling is not.

- **Node 24 LTS**, pinned in `mise.toml` and `engines`. The backend ships inside the app, so it runs on an LTS release.
- **pnpm workspace.** Spike and version 1 packages (§6) share one workspace, so domain packages can be added without changing the repo's tooling.
- **TypeScript run by Node's type stripping** (`erasableSyntaxOnly`), with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax` and `allowImportingTsExtensions`. Reason: no build step in development (a single esbuild bundle comes later, for shipping); `verbatimModuleSyntax` requires type-only imports to use the `type` keyword, so Node can strip them, and `allowImportingTsExtensions` lets relative imports name the `.ts` file Node loads.
- **Fastify** with `@fastify/type-provider-typebox` and `@fastify/swagger`. Reason: §9 needs TypeBox schemas turned into OpenAPI, and this combination does that.
- **`typebox`** for schemas, the same package `pi-ai` uses. Reason: one schema library, not two.
- **`node --test`**. Reason: built into Node; the faux provider covers offline tests.
- **Biome alone**, extending Ultracite's Biome preset (installed as a package; no `ultracite init`), with the nursery rules `noFloatingPromises` and `noMisusedPromises` on. Reason: one tool, with a maintained rule set instead of our own; extending the preset directly avoids the extra setup and the agent and editor files `init` writes. A promise nobody awaits is how §8's "write before the model stream starts" fails without anyone noticing.
- **The root `types.d.ts` placeholder is removed** once the first version 1 package exists.
- **`just check` is the only gate**: format check, lint, typecheck, tests, the contract drift check, and the Swift checks (§10): `swift test`, `swiftformat --lint` and the app build, which catches app-target errors `swift test` never compiles. Lint and typecheck run on spike code, but their diagnostics do not fail the gate. A lefthook pre-commit hook runs Biome and SwiftFormat lint on staged files as an early guardrail; it does not replace the gate.
- **A committed OpenAPI contract** (`contract/openapi.json`), generated from the backend's TypeBox schemas, with a drift check in `just check` that fails when the committed file differs from a fresh generation. Reason: the Swift types are generated from this file (§9, §10), so a stale file would go unnoticed.

## 7. Questions and the learner's answers

| Tool | Phase | Answer |
|---|---|---|
| `probe` / `quiz` | probe / teach | multiple choice, an automatic "I don't know", a confidence slider 0–100 (not on "I don't know"), an optional thinking field |
| `recall` / `explain` | probe / teach | free text; the agent commits its full answer before the learner sees the question and grades against it |
| `ask_user_question` | any | ungraded choice or free text, for decisions and preferences |
| `probe_done` | probe | the strand assessment (§4.2) |
| `plan_init` | teacher (plan and teach) | author or replace the dependency map; no mastery/progress mutation (§4.3) |
| `lab_list` / `lab_read` | new-learning teacher | bounded lab IDs/title/Goal or a full spec by validated lab ID; no selection or arbitrary paths |
| `research` | any | dispatches a background job (§6.5) |

Answer validation is lenient, as in LearnHarness's `buildAnswer` (`src/core/question-core.ts`): unknown option values are ignored, a missing confidence is accepted, and confidence sent with "I don't know" is dropped. Recognized options sent with "I don't know" are kept, and the answer is graded wrong. Version 1 restores what the spike cut: the plan step on questions, the thinking-while-reading channel on checks, the skip path, full argument repair (`healToolRecord`, `prepareQuestionArguments`, `stripModelValueDebris`), markdown and LaTeX in questions, options and explanations, and `terminate: true` on the placeholder. The app shows "Writing a question…" while a question's arguments stream (whether LearnHarness's current UI shows this is unchecked).

Teach-phase questions carry `type` (`predict` or `check`) and the plan step they belong to. Predictions arrive open, before the teaching; checks arrive collapsed behind a "Check your understanding" control, after it. Reading confidence follows `shared/25-confidence.md` (a wrong answer at high confidence is the strongest signal of a misconception).

## 8. Session records

Each session is one JSON file in the course repo. Existing selected-lab v1 records stay at `<lab>/sessions/<session-id>.json`. New goal-first v2 learning records live at `<labs-directory>/.learning-harness/sessions/<learning-id>.json` under the same store lease, with no lab/material initially. Their tagged IDs depend on immutable creation identity rather than later lab choice. Creation/listing/opening do not infer; the learner's explicit Send persists the exact goal through the existing durable Start/command path. Legacy v1 prompts, create identities and probe-only continuation gates remain unchanged. See `goal-first-learning-plan.md` increment 1 and `decisions.md` §11. The format is designed for this app, not for compatibility with Pi's session files. It holds the transcript (pi-ai messages, including tool calls and results), phase events, the probe assessment, every question with the learner's answer, confidence and thinking, and pending job deliveries. Every message is saved at its `message_end` by atomic rename, and `Agent` awaits its listeners, so the learner's message is on disk before the model stream starts and a crash loses no learner input. Failed and aborted assistant messages are saved as they are; pi-ai drops them from the wire.

## 9. Frontend–backend contract

- HTTP for commands: create or open a session, send a message, answer a question, abort, sign in.
- One event stream per session (Server-Sent Events) carrying agent events, question calls, job status and delivered results.
- The protocol is defined once in OpenAPI / JSON Schema. The backend's TypeBox schemas produce JSON Schema; Swift types are generated from the contract (e.g. `swift-openapi-generator`).
- The backend listens on `127.0.0.1` only and requires a per-launch Bearer token. `GET /health` is the readiness probe.
- Schemas are registered by `$id`; the stream event is a `oneOf` with a `discriminator` on `type`, written with `Type.Unsafe`.
- `question` and `agent_end` are sent after the run settles, so an answer cannot race the turn. An open question is re-sent when the stream connects. The stream also carries a tool-call-start event (for "Writing a question…") and SSE keep-alive comments, so an idle stream does not hit URLSession's timeout.

## 10. Frontend

SwiftUI, macOS only. Native: session list, quiz cards (options, "I don't know", confidence slider, thinking field), plan panel, job activity, sign-in. Lesson content (markdown, LaTeX, mermaid, later interactive demos) renders in an embedded `WKWebView`: one web view for the whole conversation, with the open question's native controls below it (owner decision 2026-11-05; `decisions.md` §1). The app launches the bundled Node backend as a child process, passes it a per-launch token and an allow-listed environment, and stops it on quit. Reason: the app then owns exactly what the backend sees. For the probe trial, `just app-live` owns a separate backend child with `allowedEnvironment`, sends explicit configuration over IPC, opens the existing app, and stops both processes on exit or cancellation. The app itself does not launch the backend yet; that bundled launch path remains untested. The faux launcher still hosts its backend in-process and is not an environment-isolation path. How the backend is bundled is not decided (§13).

Tooling, kept for version 1 like §6.7:

- **XcodeGen project built with `xcodebuild`; no Xcode GUI.** A committed `project.yml` is easy to review and edit, and the generated `.xcodeproj` stays out of git.
- **A thin app target over a local Swift package** that holds the code. Reason: `swift build` and `swift test` work on the package alone, and the build enforces the boundaries between targets. The targets split by domain, each holding its state (the pure core) and its views: `API` (generated from the contract), `Connection` (transport, Bearer middleware, readiness), `Session` (the session model, applying stream events), `Questions` (card state and views), and the thin app target (window, launch). Dependencies: `Session` uses `Questions` and `Connection`; `Questions` uses only `API`.
- **`swift-openapi-generator` as a build plugin** over the committed contract (§6.7), with the URLSession transport; OpenAPIRuntime decodes SSE into the generated payload types. Generated code is not committed. Reason: the types cannot drift from the contract.
- **`xcodebuild` runs with `-skipPackagePluginValidation`**, which the generator plugin needs (spike 04). The contract reaches the Swift package through a committed symlink. Warnings-as-errors applies to authored targets, not the generated one.
- **macOS 27 deployment target**, the current release.
- **Swift 6 language mode, complete strict concurrency, warnings as errors.**
- **SwiftFormat** (mise-pinned) with a committed config, for formatting and format checking. Reason: `just fmt`, `just check` and the pre-commit hook all use it; an explicit layout-only rule set limits semantic rewrites.
- **Swift Testing** for tests.
- **`@Observable`** for state, with no architecture framework.

## 11. Deviations from LearnHarness

| Deviation | Reason |
|---|---|
| The saved probe handoff adds one clause asking for a short high-level course overview (a few sentences or a short list, not an essay), without restating the map | Owner, 2026-11-08 ("A: change the reminder"): the first run and three live replays (`/tmp/lh-reports/task_7d4ee85a7d55.md`, Verdict and Analysis) exceeded the copied "few freeform sentences" instruction; broad plans were 2,482–3,249 characters with headings, and one listed the map's roots again. LearnHarness `src/core/contracts/chat.ts` at `dc4c398` (187–192, read in full; unchanged at `713377f`) supplies all other handoff bytes. The reminder is the last user-role message before planning; prompt files stay unchanged. Only newly saved markers use it (§6.2); legacy v1 markers share the text but probes still end at assessment |
| Debug capture observes every prober/teacher request via `onPayload`, with explicit launcher IPC configuration, external owner-only storage and a read-only merged timeline | Owner-approved diagnostic addition (2026-11-08, `decisions.md` §15): unexplained paused replies and near-zero reasoning in a live Sol run need the actual instructions, tools and reasoning/include settings alongside raw events. LearnHarness `src/agent/provider-events.ts` 1–119 supplies the raw observer, markers, 20 MB cap and no-throw serialization/I/O behavior; `src/agent/background-capture.ts` 1–177 supplies nested credential/header redaction but captures only background workers and retains only their last request. Here every foreground request is retained as JSONL; explicit IPC replaces its environment toggles to preserve §6.4 / decision §8, and Application Support replaces repo-local debug data so private course content stays outside the course repo. The cap includes the truncation marker and survives recorder restart; both files are capped independently. The timeline reads exact Responses developer text and additional-tool declarations, compacts response/input excerpts and flags short text-only replies with reasoning totals; these are local diagnostic presentation additions, with no upstream equivalent. Session-directory symlinks are refused and existing modes repaired to keep captures private. No prompts, teaching rules or provider settings change |
| Lab phases: build steps, measured runs, "who writes" marks | LearnHarness teaches concepts in conversation; labs build and measure things |
| Goal check covers the whole course and can propose other labs | Learner's choice: the course should evolve, nothing set in stone |
| Goal-first new-session entry; suitable lab proposal/association follows in later increments | Owner confirmation, `decisions.md` §10. Follows LearnHarness's learner-authored goal entry; recommending a hands-on lab is our course adaptation. The selected cache-stampede tracer must not become a permanent entry requirement |
| The first milestone ends the probe at a saved, read-only assessment, with no planning or teacher turn | `PRODUCT.md`: judge a useful real probe before adding capabilities. LearnHarness continues into planning automatically; this returns when planning is added |
| Run predictions collect number/yes-no outcome, typed confidence % and because with existing ungraded conversation; complete missing parts before the learner records Predictions and runs; tutor numbers stay private by doctrine, without durable storage | `teaching-methodology.md` §13 (120–132), owner defaults 2–3 (`decisions.md` §17). LearnHarness `713377f` `src/agent/prompts/teacher/28-predictions.md` (3–11, read in full) predicts the next untaught idea and reveals its committed answer on submission; a measured outcome has no known verdict yet, so graded predictions would disclose the tutor's expectation too early. No new tool or hard validation is needed for this pilot |
| Learner runs lab commands in their own terminal | Learner's choice: keep the learner's and the agent's contexts separate |
| Agent tools run in a Podman container | Learner's choice, instead of per-command permission prompts |
| SwiftUI frontend with a web view for content | Learner's choice; LearnHarness is Next.js + Electron |
| Lesson prose and question stems are set in New York (`ui-serif`); options (including repeated correct-answer labels in Why), their descriptions, "I don't know", Other and controls stay system sans | Owner's choices (`decisions.md` §14 font B, §16). LearnHarness `713377f` sets prose, stems, options and descriptions in Source Sans 3 (`lh-prose`: `components/ai-elements/message.tsx` 379, `app/globals.css` 122, 188–195; `components/question-dock.tsx` 580–632) and "I don't know" in JetBrains Mono (621–622 comment). §16 moves options back to a sans, closer to upstream; the serif reading face is the remaining deviation. Presentation only: no question, grading or phase change |
| Lesson code is coloured with highlight.js 11.12.0 (common set), by the fence's explicit language only, in GitHub light/dark colours on the existing code surface; no line numbers or copy button | Owner's call (`decisions.md` §14, "Code colouring"): code style need not match upstream. LearnHarness `713377f` uses Shiki 3.23.0 through Streamdown's `@streamdown/code` (`components/ai-elements/message.tsx` 349–356; line numbers and copy in `components/md-blocks.tsx` 249–267, both from the research report, not reread here). Per `docs/design/code-colouring-research-2026-11-08.md`, highlight.js is about 169 KB against about 709 KB for trimmed Shiki, about 19 ms against about 250 ms for a 1,000-line block, and covers 36 languages against trimmed Shiki's 8 |
| The collapsed check places Open beside its title, with a native borderless button, 14 pt label typography and semantic hover fill that extends into the gutter | Owner polish pass (`decisions.md` §14): keep the next action close to its label across the 980 pt reading column and align the disc with the revealed question's leading edge. LearnHarness `components/question-dock.tsx` 217–227 supplies the play-icon disc, ordinary-ink Open, teaser and hover fill, but its `flex-1` text column pushes Open to the trailing edge. Its `primary` is the foreground grey (`app/globals.css` 36–41, 74–79), copied with native `.primary` and a 15% ink disc. Native labels use DESIGN.md's 14 pt rung instead of upstream's 12.5/11 pt (`app/globals.css` 138–141). The reveal action and reading-field grouping are unchanged |
| Practice problems checked by a separate agent that sees only what the learner would know, not the model solution (later) | Learner's choice: a blind check of whether the problem is fair and requires the target idea; LearnHarness's practice agent checks its own problems |
| Drill: spaced, blind-graded review kept beside live practice (later) | Existing course tool; LearnHarness has no spaced review |
| No Anthropic in version 1 | Subscription access without imitating Claude Code needs the CLI bridge, which comes later |
| Tool calls a crash leaves hanging are closed at load time with a persisted `isError: true` "interrupted" result (non-question tools, and questions asked after a saved conclusion; a question asked before it stays pending) | LearnHarness adds an `isError: false` result worded for questions only when sending to the model, and never stores it. A stored result keeps the record honest and durable, and LearnHarness's text fits only questions |
| Answers are graded on the backend, from the learner's raw choices | LearnHarness builds the graded answer in the client and the server stores it. A Swift client would need a second copy of the grading rules, and the answer key would reach the app before the learner answers |
| New probe sessions receive only the whole selected lab spec as one user-role message, plus their conversation; other labs' Starting point sections are no longer collected | The real-probe milestone (`probe-plan.md` step 4) limits context to the selected lab. Keep every selected-spec section, including Expert model, Predictions and Results. Previously saved material and history stay unchanged |
| Active probe doctrine and learner-material instructions describe supplied context instead of local-file/PDF/research/persistent-map access, and ask for a necessary excerpt when missing | Those tools are not armed in this milestone; a path is not access to contents. The untouched upstream composed prompt remains in `packages/phases/test/fixtures/learnharness-prober.txt` as provenance |
| The concrete-goal step checks the current aim against the selected lab before graded probing, proposing trimming/refocusing only when useful and leaving the choice to the learner | Implements the milestone's bounded goal check (§4.1), without repeated clarification of an already concrete aim, teaching/orientation, other-lab suggestions, research or course edits |
| Active `probe_done` description/result and probe closing instructions end at the saved read-only assessment | Planning and teacher phases follow in later milestones; ordinary within-probe corrective feedback remains unchanged. Bracketing, one question at a time, confidence/misconception guidance, evidence-based assessment, schemas and the conclusion gate are unchanged. The stored future handoff marker and its projection remain, but the session stops before a teacher request; historic text is not rewritten |
| A successful `probe_done` result carries an explicit `probe-concluded` event and its canonical assessment | The record's saved-event contract (§6.2, §8) makes phase selection independent of arbitrary success-looking results. LearnHarness infers the seam from the call and its matching result |
| `probe_done` executes sequentially against saved facts, including valid pending questions in its current batch | Per-message saving exposes the whole batch before execution. Reading the gate after each saved result prevents two conclusions in one batch without a second mutable phase flag |
| Key-idea callouts (`> [!IMPORTANT]` and the other GitHub alert markers) are set in type: a static "Key idea" label with a short rule, then the idea at 18 px medium weight, with no box | Owner's choice (2026-11-06) after comparing rendered variants: LearnHarness's white outline (`components/md-blocks.tsx` `MarkdownBlockquote`) read as too easy to skip, and emphasis by size and weight follows `DESIGN.md`. The marker rule (all five kinds, marker never shown) is copied |
| The tracer stops at teacher-ready rather than queueing a teacher wake | The tracer's next phase has no plan tools yet. Q12 uses a stand-in teacher prompt and no tools to prove request shape, not real teacher parity. Storing marker content is copied from LearnHarness's `newHandoffMessage` and `toLlmMessages` in `src/core/native-messages.ts`, not a deviation |
| The current probe gate counts validated pending question entries rather than dangling question calls | The record exposes validated entries. In the ticket 04 test integration, `[probe_done, invalid probe question]` can conclude, then return a question input error and continue the prober. LearnHarness's `danglingQuestionOf` in `src/core/native-messages.ts` scans calls without argument validation, so its `src/agent/tools/probe.ts` refuses conclusion in that case. This is a known boundary, not full gate parity. The session refuses every question call after a saved conclusion with an error result, so no card opens past the handoff, and a batch of only refused questions ends the run; LearnHarness poses such a question (`src/agent/tools.ts` has no concluded-probe guard, and `danglingQuestionOf` in `src/core/native-messages.ts` keeps it open). The record builds no question entry for an assistant message saved after a conclusion, so a crash before the refusal is saved reopens teacher-ready with the call closed as interrupted, not with an unanswerable card. Changing the accepted gate requires a design decision |
| A question is posed only when the record saved its normalized entry for that call; a call the record rejects gets the record's input error even when Pi's own argument preparation accepts it, for example an optional field sent as `null` | The saved entry is the card the learner answers and the answer key graded against. LearnHarness stores no separate entry: the card is built from the call's arguments, so Pi's prepared-and-validated arguments and the shown card cannot disagree (`src/agent/tools.ts`, `src/server/turn-service.ts`, `src/core/tool-parts.ts`). Making the record accept what Pi accepts would need one shared normalization, which is not designed |
| Neutral learning composes a separate goal-derived probe/material variant, receives no selected spec, and temporarily stops at assessment until the teacher increment; legacy probe instructions remain intact | Goal-first entry cannot honestly use selected-lab-only instructions. The goal reasoning/bracketing is copied from LearnHarness `713377f`; only the temporary stopping boundary and unavailable-material/tool access are adapted. Seven existing unchanged fragments stay shared/verbatim; no grading, confidence, assessment-grounding or teaching-method patch is introduced |
| New learning restores the teacher after durable prober settlement; legacy probes keep the temporary assessment-only boundary | The owner approved the goal-first continuation. Earlier probe-only deviations above remain the legacy contract, not a prohibition on the new learning flow. Stored historical prompts/material/markers are not rewritten |
| Teacher `10-planning` omits unavailable research dispatch; capability fragments `40-jobs`, `50-demos`, `55-images` and graph workers are not armed | This slice has no research/PDF/demo/visual/image workers; learner-file access is limited to the read-only tools in the allowed-folders row below. Core method, teaching, predictions and question-principles fragments are copied at `713377f`; seven existing shared fragments stay unchanged |
| `plan_init` description follows coarse landmarks without the upstream tool description’s “5–15 nodes / one reasoning step per node” wording | That stale wording conflicts with upstream `teacher/10-planning.md` and teaching-methodology §7b; the copied parser enforces neither bound. This is a documented description correction, not a new map-size limit |
| Teacher tags validate against the map saved before their assistant message; same-batch map creation and a question about its new node must be retried after the map saves | The explicit question-entry record commits the card before executing its batch. Upstream validates tags during tool execution against its mutable live tree. Historical entries retain their map-at-save validity through rewrites |
| Validated map render source uses safe positional Mermaid IDs while semantic node slugs/tags stay unchanged | The copied parser accepts slugs such as `end` that are Mermaid keywords. Aliases preserve upstream authoring acceptance and render the saved map without narrowing its schema; titles are escaped and no model-authored directives are introduced |
| Native map stays in the existing reading column, with current position derived from tagged calls and no mastery verdict | The native app reuses its bundled Mermaid surface rather than upstream’s floating graph UI. Older map presentations remain in history; a question tag locates the conversation only |
| Map and lesson Mermaid focus uses a native document sheet with native zoom-out/fit/zoom-in/close controls, Escape, wheel-to-cursor zoom and pinch, reusing the clicked inert SVG; the inline view gains only a labelled expand button | Copies LearnHarness `713377f` `components/plan-block.tsx` (read in full, popup 734–994), `components/pan-zoom.ts` (1–55, read in full) and `components/md-blocks.tsx` (read in full, Mermaid expand 158–227), plus `components/session-overlay.tsx` (1–337, read in full during review correction; labels 231/308, transition 267–270): centered fit floor, 16 px fit pad, 1.5× fit cap, 4× zoom ceiling, 1.25× button steps and drag lock at fit. The persistent conversation web view is document-height-sized and sends vertical gestures to its native ancestor (`decisions.md` §1), so a temporary sheet web view gives the focus a real viewport and ordinary WebKit wheel delivery while preserving the reader. Native Close/Escape replaces backdrop dismissal; native buttons replace web controls. The corner affordance stays visible for discovery and agent AX pressing instead of upstream hover-only reveal; both map and lesson use it. Earlier maps expand the clicked snapshot rather than upstream’s latest live plan because this reader preserves each map version in history; no new status derivation or plan mutation is introduced. Review correction: the sheet uses the parent content layout area minus a 16 pt margin per edge without a fixed cap; expand stays outside the SVG’s horizontal scroller; labels copy Mermaid’s “Fit diagram to view” / “Close”; zoom uses upstream’s 180 ms ease-out except while dragging, before first fit or under Reduce Motion. Known limit: focus keeps the clicked SVG’s colors when system appearance changes; close/reopen refreshes them. Re-rendering would need source transfer and asynchronous render/zoom coordination beyond snapshot reuse |
| Bounded lab reads and explicit single-lab association stay beside the learner-file tools | `lab_list` exposes IDs/title/Goal and `lab_read` supplies a contained spec snapshot, not arbitrary paths or other sessions’ assessments. Only native Use this lab saves association and material atomically under an idempotent command; learning remains usable without a lab |
| Lab work uses external commands and learner-written Predictions/Results; evidence is pasted summary/logs or existing `read` of learner-named run files inside already-allowed folders, with no automatic spec edits | Owner defaults 1, 4–5 (`decisions.md` §17) bound this to one existing-code experiment: tutor explains/interprets, writes no code and edits no files; scaffold writes, shell tools and Podman wait. LearnHarness `713377f` `src/agent/prompts/shared/30-learner-files.md` (1–3, read in full) already directs read-only file inspection; the existing allowed-folder boundary (the learner-file row below) now also supplies run evidence. Request run identity/time window and missing evidence, never infer freshness from filenames or historical Results, and do not infer fetch coalescing from latency alone. No auto-grant/watch/JSON importer; denied reads fall back to paste/Settings, so this corrects the stale no-result-file-reads restriction without expanding access |
| Lab help distinguishes Crux hints → wrong-belief question → one-sentence answer only when asked from direct tooling answers; after measurement wait for the learner's gap explanation (or why it matched), resolve confusion, then one tagged applied transfer check and repair misses before continuing | Restores the existing lab adaptations in `teaching-methodology.md` §12 (109–118) and §13 (120–132), under owner default 1 (`decisions.md` §17). The learner's explanation exposes the belief behind the forecast; a tutor-only comparison cannot do that. The transfer/repair rules copy LearnHarness `713377f` `src/agent/prompts/teacher/20-teaching.md` (5–12) and `30-question-principles.md` (5–10), both read in full. Only the lab-capability fragment changes; copied core teaching and legacy prompts remain unchanged. Instruction/runtime tests do not verify model compliance or learning quality |
| The teacher's learner-file tools are upstream's `read`/`ls`/`find`/`grep` restricted to an app-wide allowed-folder list that starts empty; there is no home-folder default, `read` returns text only, and course session records are refused too | Owner's choice (2026-11-07, `decisions.md` §13). LearnHarness `713377f` defaults to reading the whole home folder and offers restriction as an option (`src/core/file-access.ts`, `src/agent/tools/file-access.ts`); here an empty list means no access. Schemas, output formats, limits, walk exclusions, symlink containment and the sensitive-location denials are copied from `src/agent/tools/{fs-shared,read,ls,find,grep}.ts`; this app's credential and settings directories are protected roots, and `.learning-harness/` and `<lab>/sessions/` are refused because they hold pending answer keys. Images and PDFs are refused rather than attached: this slice has no image or PDF pipeline. The list is a backend-owned file in Application Support behind `/v1/settings/allowed-folders`, edited in a native ⌘, Settings window with the system folder picker instead of upstream's typed-path settings pane. The new-learning prober gets the same four tools (owner, 2026-11-07), as upstream arms them for its prober (`src/agent/tools.ts` createProberTools), without its `pdf`/`research`; its grounding line keeps upstream's `read` sentence and drops the `pdf`/`research` clauses, and `learning-shared/30-learner-files.md` carries the same restricted learner-files paragraph. Legacy selected-lab probes keep no file tools. The teacher fragment `teacher-shared/30-learner-files.md` adapts upstream's `shared/30-learner-files.md` to the restriction |
| Learner-file reads in the conversation: adjacent reads in one tutor reply form one line and one disclosure with a label per step; each step's output is plain text capped at upstream's height (16 rem) with a fade and its own Show all / Show less instead of an inner scroll box | Owner's choice (2026-11-07). LearnHarness `713377f` renders one collapsed card per call whose output scrolls inside a `max-h-64 overflow-auto` box (`components/artifacts/tool-call-card.tsx`). Here the reader is a web view whose vertical wheel and trackpad gestures all go to the native scroll view (`ScrollForwardingWebView`), so an inner scroll box could never be scrolled; the cap, wrapping and verbatim text are copied. Show less asks native to hold the pressed control in place (`ConversationLayout.keep`), since collapsing the block at the viewport top would otherwise leave the reader thousands of points past the step |
| Open-question thinking field, typed answer and Other row: "Your thinking" (and "Your answer" on recall and text-only ask) is a sentence-case quiet 14 pt label above a rounded-border field, not upstream's 11 px uppercase label inside a composer-like box; it grows to three lines for predictions and checks and starts at one line otherwise. Other's inline field is a rounded-border field beside the native radio or checkbox | Native adaptation of LearnHarness `713377f` `components/question-dock.tsx` (44–55, 669–735, 849–851, 905–911), following `DESIGN.md` (field labels, rounded-border inputs, native radio and checkbox controls). Upstream sizes the field by session phase; the native card knows only the question's role, so a teach-phase `ask_user_question` keeps the one-line start. Wording, placeholders, "never called optional", typing-selects-Other and Return-submits in Other are copied; the "Your answer" label and "Type your answer…" placeholder are copied from upstream's text mode (849–851, 876), added in the polish pass (`decisions.md` §14) because the placeholder alone vanished once the learner typed. The 14 pt size is DESIGN.md's label rung, shared with "Thinking while reading" and the check invitation |
| Saved learner thinking stays visible at full ink, with italics and a 3 pt left rail / 14 pt inset; learner path chips use system surfaces and the reader’s decorative SVG vocabulary | Owner-approved legibility and visibility (`decisions.md` §13, `DESIGN.md`), retained during polish (§14). LearnHarness `713377f` `components/thinking-block.tsx` (15–20, 74, 113, 131; read in full) uses 50% ink and defaults answer thinking to collapsed, while reading thinking is explicitly open (`components/answered-card.tsx` 55–56, 184–194; read in full). Copy italic thinking, the rail and `PathText`, but keep both channels legible and visible. Chips copy the inert span, basename/full-path label, truncation and extension categories from `components/file-path-chip.tsx` (15–24, 35–63; read in full), using existing neutral tokens and authored 16-unit SVGs instead of importing React/Lucide into the bundled reader. The review follow-up aligns chip labels to the text baseline with compact line height, instead of upstream’s `align-middle`, so chips do not enlarge the 24 px learner-text line; thinking uses only the copied left rail, without the previous top rule. Path detection and basename/directory rules are copied unchanged from `src/core/file-paths.ts` (8–14, 35–87, 97–103; read in full): only complete equal-width backtick-wrapped rooted paths; all other learner text stays literal. Uses checked in `components/answered-card.tsx` (157, 163), `components/thinking-block.tsx` (131) and `components/chat.tsx` (1521; read in full) |
| Probe startup requires every copied prompt fragment and has no prompt overrides | The slice's fixed prompt contract must fail startup rather than silently change the teaching method. LearnHarness's loader tolerates absent directories and composes optional user overrides |

## 12. Build order

Done: this spec, `teaching-methodology.md` (§2), the spike (results and the evidence for §6–§11 in `spike-results.md`), the version 1 backend packages, and the probe presentation in `app/` (`decisions.md` §3).

Current: the approved build-help and one-measured-run slice (`build-measured-runs-plan.md`, `decisions.md` §17), continuing the goal-first teacher and optional lab. Offline readiness requires the scripted app/client loop, durable resume and full checks; owner-run acceptance separately judges one useful measurement cycle. This does not complete all of §4.5 or all cache-stampede checkpoints. Research, practice/drill, debrief/notes editing, course migration/catalog changes, multi-lab scheduling, compaction and provider/renderer redesign stay deferred.

Cache-read token measurement remains pending: collect saved per-turn usage in an owner-authorized real teacher run when available; if phase switches prove costly, revisit §6.2 with those numbers. Offline checks establish neither cache economics nor teaching quality.

## 13. Open questions

- Desktop shell: how the Node backend is bundled with the SwiftUI app (it is launched as a child process, §10).
- Package boundaries for container tools, research jobs, course-repo access and compaction. Candidates: `workspace`, `jobs`, `course`.
- When to add a second provider per role (e.g. the practice checker on a different model).
