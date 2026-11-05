# Spike results

Status: the spike (tickets 01–08) is finished. This file feeds the decisions about version 1: read "Verdicts and proposals" first; the per-ticket sections after it are the evidence. The decisions taken on these proposals are recorded in `docs/spec.md`.

## Verdicts and proposals

### Verdicts

| Check or risk | Verdict | Evidence |
|---|---|---|
| A1: phase switch offline | **Pass**, with the mechanism refined: phase prompt as a named section, never `content`; switch by setting `agent.state.tools` and prompting with a sections-only system message | "A1: offline phase switch" |
| A2: phase switch, `openai` | **Pass** on every criterion (6 runs) | "A2", Verdicts table |
| A2: phase switch, `opencode-go` | **Pass** on every criterion except one: follows only the new section **23/24** (one ALPHAMARK reply on a crash-repaired record) | "A2", Verdicts table |
| A2: removed tool cannot be called | **Pass in behaviour, not by mechanism**: no run called it, but it stays declared on the wire; only a developer-text note withdraws it | "A2", What this means for the design |
| B1: question pending across SIGKILL | **Pass** | "06", B1 |
| B2: hanging tool call closed on reload | **Pass** (persisted `isError: true` interrupted result) | "06", B2 and "Repair on load" |
| B3: learner message survives a mid-stream kill | **Pass**; the partial assistant reply is lost and nothing continues the turn | "06", B3 |
| B4: concurrent message refused | **Pass** (409) | "06", B4 |
| Manual resume | **Pass** by the user's hand check: the card returns and answering continues; the earlier conversation does not return | "Hand checks of the window", "06" Manual |
| Real providers, sign-in and refresh (07) | **Pass**: ChatGPT OAuth sign-in and a real refresh with rotated token persisted; both providers ran the quiz flow in the built app | "07: real providers" |
| Tooling: type stripping through pnpm symlinks | **Works** without a build | "Repository tooling" |
| Tooling: Biome promise rules | **Works** for `noFloatingPromises` (reported, fails the gate outside `spike/`); `noMisusedPromises` is enabled but was not seen firing | "Repository tooling" |
| Tooling: SSE via the generated client and OpenAPIRuntime | **Works**: offline with chunk-split events, live with incremental delivery over URLSession | "04", Risk 1 |
| Tooling: generator plugin under `xcodebuild` | **Works only with `-skipPackagePluginValidation`**; re-runs when the contract changes | "04", Risk 2 |

A2's sample is small (6 runs per provider, 24 correlated replies) and used probe prompts, not the teaching prompts. It shows the design works on both providers; it does not show phase obedience is reliable.

### Proposed spec changes

Proposals only; `docs/spec.md` is unchanged. Each item marked **Decision for the user** needs the user's choice before it goes into the spec. The rest follow from the evidence and need only approval.

**§6 and §6.1 (packages).**
- Replace "boundaries are decided after the spike" with the package list in "Proposed version 1 packages" below, once the user settles its open choices.

**§6.2 Phases.**
- Replace the "Spike check" paragraph with the mechanism as built and tested (A1, A2, 05):
  - The leading system message is `{content: <shared base>, sections: {phase: <phase prompt>, shared: <shared appendix>}}`. pi-ai renders this byte for byte like LearnHarness's base → phase → shared composition (05, Prompt).
  - A switch sets `agent.state.tools` to the new phase's tools, then calls `prompt()` with a system message `{content: "", sections: {phase: <new prompt>}}` and the user message. pi-agent-core computes `toolsAdded`/`toolsRemoved` and stores them on that message, which is the phase event in the transcript. Reason: later `content` is appended, so a phase prompt there would accumulate; `sections` replace by name (`pi-ai/dist/utils/transcript.js`).
  - On reload, resolve `getCurrentTools(record)` against the executable tools by name and `declarationsEqual`, and refuse a record that does not match. Reason: a mismatch makes pi-agent-core send an extra fix-up message (A1, source inspection).
- State that a removed tool is withdrawn by instruction, not by the wire: on the Responses API it stays declared (`additional_tools` only accumulate) and pi-ai adds the text "The following tools are no longer available. Do not call them". If the model calls it anyway, pi-agent-core's `prepareToolCall` returns `Tool <name> not found` because it is missing from `agent.state.tools`. Version 1 should add an offline test of that fallback, since no live run triggered it (A2).
- **Decision for the user: mid-conversation switch or one leading prompt.** LearnHarness uses one fresh leading system prompt per turn: it rebuilds the prober or teacher over the saved conversation with that agent's composed prompt (`initialState.systemPrompt`) and current tools, filters system messages out of its persisted record, and turns its handoff marker into a user-role message, not a prompt update (`src/agent/prompt-segments.ts`, `src/agent/teacher-agent.ts` `composeInstructions`/`baseAgentOptions`, `src/server/chat-handler.ts` 391–505, `src/server/pi/ui-stream.ts` `settleWith`, `src/core/native-messages.ts` `newHandoffMessage`/`toLlmMessages`; checked by the 09 review). The design session's persisted mid-conversation section update is therefore a deviation. Under spec §2 version 1 copies LearnHarness unless this app's setup forces the difference; keeping the update needs a §11 row with that reason. The spike showed the update works, not that it is necessary. If version 1 copies LearnHarness, A1 showed pi-ai can also collapse a transcript to one leading message holding the current prompt and tools.
- **Decision for the user: is 23/24 good enough?** The one lapse came on a crash-repaired record that had no BETA-phase reply after the switch. Options: accept and watch for it in lab `notes.md`; or rerun A2 (`just check-live`) with the real probe and teach prompts and more runs before version 1 relies on phase obedience.

**§6.4 Models and credentials.**
- Add an environment boundary. pi-ai's `getProviderEnvValue` (`utils/provider-env.js`) reads `env?.[name] || process.env[name]`, so an injected environment is an overlay, not isolation: `PI_CACHE_RETENTION=long` from the shell put `prompt_cache_retention: "24h"` on OpenCode requests (A2). Version 1 sets every request setting explicitly, `cacheRetention` at least, and runs the backend with an allow-listed environment. **Decision for the user:** who builds that environment ties to the open desktop-shell question (§13); the allow-list itself is needed either way.
- Record the auth rules the spike ran on: `openai` only through the app's own OAuth store, never an ambient OpenAI key; OpenCode Go only through `OPENCODE_API_KEY`; the injected auth context reports no files (07).
- **Decision for the user: where credentials live.** The spike stores them in plaintext (mode 0600) under `.scratch/` with a mkdir lock (07), which it calls spike-only. Version 1 needs a location, for example the macOS Keychain or a 0600 file under Application Support.
- **Decision for the user: request defaults.** The spike runs thinking off and caps output at 2048 tokens; the spec fixes neither. The ChatGPT sign-in path drops `max_output_tokens` and `prompt_cache_retention` anyway (`isChatGPTSignIn`, A2). Choose a thinking level per phase.
- Note the fixed OAuth callback port 1455: sign-in fails while another program holds it (07).

**§6.6 Turns, resume and compaction.**
- "Rejected or queued" becomes "rejected with 409": the spike rejects a message during a turn and a message right after an answer is accepted (B4, B1), and the app follows turn state from `agent_start`/`agent_end` only (05).
- Name the question mechanism: `finishTurn` returns `{action: "end"}` when the batch contains a question call and every question call resolved without an error (invalid question arguments return an error and the model retries within the same turn); `execute` returns a placeholder that is never written to the record; the record ends at the unanswered call plus a `questions` entry (05). This is LearnHarness's `makeQuestionStopper`.
- Spell out the repair rules from `spike/backend/src/recovery.ts`: skip calls of assistant messages that ended in `error` or `aborted` (pi-ai drops them from the wire); match results to calls within the owning batch, never by a global id set; pose a question call with no entry again only if it is the record's last message, not a `"length"` stop, and validates as execution would; close everything else as interrupted (06).
- Add what version 1 must resolve (06, "For ticket 09"):
  - History on reconnect: after a restart the app shows only the re-sent card. Add a history endpoint or replay on connect (§9).
  - Continuation after a crash: when the record ends at an answered `toolResult` or at the learner's message, nothing runs the model. **Decision for the user:** the spike's report proposes offering the learner a "continue" action rather than re-running silently, since an interrupted turn's side effects are unknown.
  - **Decision for the user: partial replies.** Messages are saved at `message_end`, so a mid-stream kill loses the partial assistant reply (B3). Accept, or save partials as aborted messages.
  - Bounded cleanup of stale `<id>.json.<pid>.tmp` files a kill during save leaves.
- Two learner messages in a row need no merging: both providers accepted them (A2 step 5).

**§7 Questions.** Version 1 restores the LearnHarness behaviour the spike cut ("05", Spike limitations vs LearnHarness): `nodeId`/plan step on questions; the thinking-while-reading channel on checks; the skipped (dismissed) answer path; full argument repair (`healToolRecord`, `prepareQuestionArguments`, `stripModelValueDebris`, not yet read); markdown and LaTeX in questions, options and explanations; `terminate: true` on the placeholder. Also show a "Writing a question…" indicator while the question's arguments stream, as LearnHarness does; the faux model leaves about 6 s of nothing before the card (05), so the event stream needs a tool-call-start event.
- Answer validation: version 1 defaults to LearnHarness's lenient handling under §2 (the spike returned 400 for unknown option values, missing confidence, and confidence or options on "I don't know"; LearnHarness ignores or drops them). Keeping the spike's strict handling is a proposed deviation: "caught client bugs early" is useful spike evidence but does not show this app's setup forces the difference, so it would need an eligible reason and a §11 row (05).

**§8 Session records.** State the write mechanism: every message is saved at its `message_end` by atomic rename, and `Agent` awaits its listeners, so the learner's message is on disk before the model stream starts (05, B3). Failed and aborted assistant messages are saved as they are; pi-ai drops them from the wire.

**§9 Contract.** Record what worked: TypeBox schemas registered by `$id`, the stream event as a `oneOf` with a `discriminator` on `type` written with `Type.Unsafe`, Bearer per-launch token, `GET /health` as readiness probe. Event order: `question` and `agent_end` are sent after the run settles, so an answer cannot race it; an open question is re-sent when the stream connects (04, 05, B1). Add SSE keep-alive comments: the app raised URLSession's request timeout to 24 h because the backend sends none, and an idle stream past 60 s was never tested (04).

**§10 Frontend.** `xcodebuild` runs with `-skipPackagePluginValidation`; the contract reaches the Swift package through a committed symlink; warnings-as-errors applies to authored targets, not the generated one (04).

**§6.7 Backend tooling.** `just check` also runs `swift test`, `swift format lint --strict` and the app build, which catches app-target errors `swift test` never compiles (04). The root `types.d.ts` goes once the first version 1 package exists.

**§11 Deviations.** Add the row 06 proposed:

| Deviation | Reason |
|---|---|
| Tool calls a crash leaves hanging are closed at load time with a persisted `isError: true` "interrupted" result (non-question tools; an open question stays pending) | LearnHarness adds an `isError: false` result worded for questions only when sending to the model, and never stores it. A stored result keeps the record honest and durable, and LearnHarness's text fits only questions |

Possibly add rows for the mid-conversation phase switch and strict answer validation, depending on the decisions above.

**§12 and §13.** Mark step 3 done with a pointer to this file. Add to §13: credential storage location, the environment allow-list owner, and the history-on-reconnect design.

### Proposed version 1 packages

Each backend package is a pnpm workspace package under `packages/`; its pure core does no I/O and is tested with `node --test` and the faux provider. The spike put everything in one backend package and one `SpikeKit` target; the cuts below follow the seams its files already had.

**Backend**

1. **`questions`.** Pure core: question tool schemas and descriptions, input checks (`quizInputProblems`), argument repair (`parseOptionsIfString`), seeded shuffling, grading, the model-facing answer (`answerForModel`) and building a question entry from a raw call (`questionFromCall`). Shell: only the `AgentTool` wrappers. Evidence: `spike/backend/src/quiz.ts` is almost all pure functions with their own tests; `recovery.ts` and `session.ts` both need `questionFromCall`, so it belongs here, not in either. Version 1 adds `probe`, `recall`, `explain`, `ask_user_question`.
2. **`record`.** Pure core: the session record types, repair on load (`recoverRecord`) and record invariants (each call has one result in its own batch). Shell: the atomic file store, tmp cleanup. Evidence: `recovery.ts` is a pure, idempotent function tested without a server; `store.ts` is the only file that touches disk for records. Seam: repair asks `questions` which tools are question tools instead of importing the quiz directly, as `recovery.ts` does now.
3. **`phases`.** Pure core: prompt composition (into `content` + `sections`, or one leading prompt per turn, depending on the decision in §6.2 above), each phase's tool set, the current phase from the record (`probe_done`, plan confirmation), building the switch message if version 1 keeps it, and checking saved declarations against executable tools. Shell: reading prompt files. Evidence: `prompts.ts` (byte-identical composition test), A1's switch test, the declaration check in `Session.buildAgent`, and A2's switch.
4. **`models`.** Pure core: provider and model selection, the environment allow-list, explicit request options (`cacheRetention`, output cap, thinking). Shell: the credential store, sign-in, `createModels` wiring. Evidence: `credentials.ts`, `providers.ts`, `scripts/login.ts`; 07's tests already drive it with an injected environment; A2 found the environment leak this package must close.
5. **`session`.** Pure core: the turn state machine (idle, running, awaiting answer; which commands get 202, 400, 404 or 409) and the mapping from agent events to stream events, including their order. Shell: building the `Agent` per turn from the record, `finishTurn`, saving at `message_end`, single-flight load. In version 1 it also delivers research results at safe points (§6.5). Evidence: `session.ts` mixes these today; B1, B4 and 05's ordering tests pin the rules the pure core would own.
6. **`server`.** Pure core: the TypeBox contract schemas, importable without Fastify. Shell: Fastify routes, Bearer auth, SSE, OpenAPI generation and the drift check. Evidence: `schemas.ts` is already pure; `server.ts`, `openapi.ts` and `scripts/contract.ts` are the I/O around it.

Version 1 also needs container tools, research jobs, course-repo access and compaction (§§3, 5, 6.3, 6.5–6.6). The spike supplies no evidence for their package boundaries; design those during version 1 implementation. Candidate additional packages: `course` (lab spec and notes), `workspace` (container tools), `jobs`.

**SwiftPM targets**

1. **`API`**: generated from the contract by the plugin; nothing hand-written. Evidence: `SpikeAPI` works as its own target with warnings-as-errors off.
2. **`Connection`**: URLSession transport, Bearer middleware, timeouts, readiness. Evidence: `Backend.swift`, `BearerAuth.swift`.
3. **`Session`**: the `@Observable` session model. Pure core: applying stream events to entries and turn state (`ChatModel.apply`), tested over a scripted `ClientTransport` (04, 05). Evidence: `ChatModel.swift`, `ChatModelTests.swift`.
4. **`Questions`**: card state (selection, "I don't know" hides confidence, frozen while sending and after grading) as the pure core, plus its views. Evidence: `QuizCard.swift` (state) is already separate from `QuizCardView.swift` (view).
5. The app target stays thin (`SpikeApp.swift`): window, launch and smoke-run hooks.

**Open choices for the user**
- Merge `phases` into `session` at first, since only `session` uses it, or keep it separate so prompt and tool-set changes are tested on their own.
- Split Swift targets per domain with views inside (as above) or split views into one `UI` target over model targets.
- Whether the contract schemas live in `server` or in their own `contract` package next to `contract/openapi.json`.

### Claims still unverified

- **Phase obedience at scale**: real probe and teach prompts, longer transcripts, other models, more runs (A2).
- **The removed-tool fallback**: `prepareToolCall`'s `Tool not found` was never triggered live, and whether a provider would accept a call to a tool removed only by text is untested; a dangling call of a removed tool was not tested (A2).
- **Prompt caching**: no request read from the cache; the reason (perhaps prompts below a threshold) is a guess (A2).
- **Continuation after a crash** that left a saved answer or a learner message at the end of the record: not implemented, so no real provider has run it. A2 did show both providers accept a repaired record and two user messages in a row.
- **Crash during the atomic save itself** and the stale tmp files it leaves (06).
- **Re-posing a quiz call with no question entry**: unit tests only; the crash window was too narrow to hit (06).
- **The window**: the user checked `openai` quiz and crash resume by hand; `opencode-go` was seen only in logs. "Why" does not look clickable (Hand checks).
- **SSE idle past 60 s** without keep-alives, and the 20 s readiness-deadline path of `just spike-app` (04).
- **`noMisusedPromises` firing** on a real misuse (Repository tooling).
- **Whether real models call tools the copied prompts name but the app lacks**: none did in 07's two smoke runs; not checked systematically (05, 07).
- **LearnHarness's argument repair** (`healToolRecord`, `prepareQuestionArguments`, `stripModelValueDebris`): not read (05).
- **pi-ai paths not read**: the OpenAI SDK's own request and retry code, `constrained-sampling.js`, `getJsonSchemaToolParameters` (A2).
- **Untouched by the spike**: container tools, background jobs, course-repo writes, compaction, the desktop shell and bundling.

## Hand checks of the window

Done by the user on 2026-10-30, in the built app outside any automated run:

- 04 and 05 and 07, `openai/gpt-6-luna`: the reply streamed in as deltas; the Prediction card showed the options, "I don't know", the confidence slider and the thinking field; choosing "I don't know" hid the slider and picking an option brought it back; submitting locked the controls and showed the verdict with a collapsed "Why" that opens; the follow-up reply streamed in. Cosmetic: "Why" is drawn as plain grey text and doesn't look clickable. `opencode-go` was checked only by the automated app run.
- 06: with a quiz card open, `kill -9` on the backend, quit, relaunch on the same session: the card came back and answering it continued the session. Only the card returns, not the earlier conversation.

## Repository tooling

- Node 24.22.0 and pnpm 10.33.0: a fresh clone with the untracked tooling copied in passed `mise install`, `mise exec -- pnpm install --frozen-lockfile`, and `just check` with zero tests.
- Biome 2.6.4 extending `ultracite/biome/core` 8.1.0 reported `lint/nursery/noFloatingPromises` for a deliberately floating promise. Both requested nursery rules are enabled.
- A temporary workspace package exported an `index.ts` containing a typed value. Node imported it by package name through pnpm's workspace link and printed `type stripping works` without a build; the fixture was removed.
- With `allowImportingTsExtensions` enabled and `noEmit` set, a relative `./value.ts` import passed `tsc -p tsconfig.json` and ran under Node 24.
- Gate behaviour, checked on a fresh clone with one fixture at a time: under `packages/`, a type error in a package with no scripts, a floating promise, a format error and a failing test each failed `just check`. A failing test under `spike/` failed it too. A spike file with format, lint (floating promise) and type errors printed those diagnostics and `just check` still exited 0.
- The root `types.d.ts` (`export {}`) exists because `tsc -p tsconfig.json` fails with "No inputs were found" while no version 1 package exists yet. It can go once one does.

The gate typechecks TypeScript outside `spike/` using the root tsconfig. Spike packages are typechecked by their own scripts, with diagnostics advisory; spike format and lint diagnostics are advisory too. Tests gate everywhere. Contract drift and Swift checks will be added when those components exist.

## A1: offline phase switch

`mise exec -- pnpm --filter @learning-harness/spike-check-a1 test` passes using Node type stripping and the scripted faux provider. The test exercises an agent's probe tool call and result, switches the named phase section and tool declarations, checks current prompt and tools and both transcript resolution modes before and after a JSON round-trip, and reattaches executable tools by name and declaration to execute the teach tool after reload. History is unchanged in each resolve mode and JSON-equivalent across persistence.

Observation: the agent's probe tool result has an own `usage: undefined` property, which JSON serialization drops; this does not change the JSON record.

The tested switch record has shape `{role: "system", content: "", sections: {phase}, toolsAdded, toolsRemoved, timestamp}`. Put phase prompts in `sections`, never `content`: `pi-ai/dist/utils/transcript.js` appends later content but replaces named sections. The test also shows that mid-conversation resolution leaves earlier system messages in raw history. For tickets 05–08, set `agent.state.tools` and pass a sections-only system message plus the user message to `prompt()`: `pi-agent-core/dist/agent-loop.js` computes the tool deltas. The test covers this switch and reload with matching executable declarations; source inspection shows a mismatch causes an extra fix-up message before the request. Resolve saved `getCurrentTools(record)` against executable tools by name and check their declarations.

Source inspection: the faux provider (`pi-ai/dist/providers/faux.js`) passes the transcript to its scripted response without resolving it. Real OpenAI-compatible transports (`dist/api/openai-completions.js`, `dist/api/openai-responses-shared.js`) resolve based on `supportsMidConvoSystemMessages` and render later messages using `renderSystemMessageUpdate` (`dist/utils/text.js`), with the prefix `Updated system prompt section "phase":`. These provider paths were read, not exercised by A1; real-model obedience and actual wire behavior remain for A2.

## 04: tracer bullet, streamed text

Versions: macOS 27.0.1, Xcode 27.2, Swift 6.4.2, XcodeGen 2.46.0, swift-openapi-generator 1.14.3, swift-openapi-runtime 1.13.3, swift-openapi-urlsession 1.4.0, Fastify 5.12.7, @fastify/swagger 9.9.2, @fastify/type-provider-typebox 6.3.0, typebox 1.3.27 (the version pi-agent-core 1.4.0 pins).

**Risk 1, SSE through the generated client and OpenAPIRuntime: works.**

- The backend's TypeBox schemas are registered with `addSchema`, and `@fastify/swagger` (OpenAPI 3.1.0) names each component after its `$id` through a `refResolver`. Swagger rendered `Type.Literal` as a one-value `enum`.
- `StreamEvent` is a `oneOf` over component refs with a `discriminator` on `type`. It is written with `Type.Unsafe` because TypeBox has no discriminator builder. From it the generator emitted `enum StreamEvent { case text_delta(TextDeltaEvent), message_end(…), agent_end(…), error(…) }`.
- The `text/event-stream` response is generated as `.text_event_hyphen_stream(HTTPBody)`. `asDecodedServerSentEventsWithJSONData(of: Components.Schemas.StreamEvent.self)` decodes it into the generated enum. No hand-written parsing or API types.
- Evidence, offline: a Swift Testing test drives the generated `Client` over a scripted `ClientTransport` that splits the SSE body into 7-byte chunks, so events straddle chunk boundaries. Three deltas accumulate into one reply.
- Evidence, live: `LH_AUTOSEND=hello LH_QUIT_AFTER_REPLY=1 just spike-app` ran the built app binary against the real backend through `URLSessionTransport`. The app logged 10 decoded `text_delta` events arriving one by one between +432 ms and +1994 ms (the faux provider runs at 20 tokens/s), then `message_end` and `agent_end`. So URLSession delivers the stream incrementally, not buffered to the end.
- Not verified: how the window looks. The app was launched from a non-GUI shell and its window did not appear in screenshots. The logged events come from `ChatModel.apply`, which is what `ChatView` renders, but a person still has to look at the window.
- Not verified: an idle stream longer than 60 s. URLSession's default `timeoutIntervalForRequest` (60 s) would cut one, so `Backend.swift` raises it to 24 h. The backend sends no keep-alive comments.

**Risk 2, generator plugin under `xcodebuild` without the GUI: works with `-skipPackagePluginValidation`.**

- Without the flag, `xcodebuild … build` fails at `Validate plug-in "OpenAPIGenerator" in package "swift-openapi-generator"` (BUILD FAILED). With the flag it prints BUILD SUCCEEDED, with no GUI step and no prior trust in Xcode.
- The contract reaches the package through a committed symlink, `spike/app/Package/Sources/SpikeAPI/openapi.json → contract/openapi.json`. Both `swift build` and `xcodebuild` follow it.
- After the contract changes, `xcodebuild` re-runs the plugin: a marker string added to an operation's description appeared in the regenerated `Types+Operations.swift`.

**Gate and other observations**

- `just check` gains these steps:
  - `node spike/backend/scripts/contract.ts check` (gating). Editing the committed `contract/openapi.json` made `just check` exit 1. `just contract` regenerates the file.
  - `swift test --package-path spike/app/Package` (gating).
  - `swift format lint --strict` over the authored spike Swift, using the then-committed root `.swift-format` (the toolchain defaults from `swift format dump-configuration`, 6.4.4; later replaced by `.swiftformat`, with the old file removed during the Pi Agent IDE migration). Advisory, like Biome on `spike/`.
  - `just spike-app-build` (XcodeGen plus `xcodebuild -skipPackagePluginValidation`), gating, because `swift test` never compiles the app target. A type error put in `App/SpikeApp.swift` failed `just check`.
- Warm `just check` time went from 10.8 s before the Swift format and app-build steps to 13.4 s after. The first run after source changes took 21 s.
- `just fmt` applies Biome's safe fixes and `swift format`. Biome now skips `contract/` and the `SpikeAPI/openapi.json` symlink; with Ultracite's preset, `files.includes` must not start with `**` (`noBiomeFirstException`).
- Auth requires the `Bearer ` prefix. Tests cover a bare token and `Basic`/`bearer` schemes.
- `GET /health` (authenticated) is the readiness probe for `just spike-app`. The recipe waits up to 20 s for a 200 from it with the launch token. It stops if the backend process exits: with port 99999, it printed "backend exited before it was ready" and exited 1. The 20 s deadline path was not exercised.
- The Swift type checker crashed ("failed to produce diagnostic") on `HTTPBody([ArraySlice<UInt8>], length:iterationBehavior:)` in the test. An `AsyncStream` body avoids it.
- `treatAllWarnings(as: .error)` (tools 6.2) is on for SpikeKit and its tests, not on the generated SpikeAPI target. The app target sets `SWIFT_TREAT_WARNINGS_AS_ERRORS` and complete strict concurrency.
- Swift Testing's banner says "Target Platform: arm64e-apple-macos14.0" although the package targets macOS 27. This looks cosmetic and was not investigated.
- `xcodebuild` prints CoreSimulator "out of date" noise. It does not affect macOS builds.

## 05: quiz card

Evidence: `spike/backend/test/quiz.test.ts` (faux provider, real Fastify server, temp labs directory in the OS tmpdir), the Swift Testing tests in `ChatModelTests.swift`, and two smoke runs of the built app against the real backend (`LH_AUTOSEND=hello LH_AUTOANSWER=first|dontknow LH_QUIT_AFTER_REPLY=1 just spike-app`, records under `.scratch/tmp/labs`). `just check` exits 0. Nothing was written to the course repo.

**Prompt.** `spike/backend/prompts/` holds verbatim copies from LearnHarness commit dc4c398, with the AGPL-3.0 notice in `prompts/README.md`. Copied: `system-prompt.md`, which is the teacher's shared base in `src/agent/prompt-segments.ts` though the ticket did not list it; all of `shared/`; and `teacher/` 05, 20, 28 and 30. Omitted: `teacher/10-planning.md` (`plan_init`, `nodeId`), `40-jobs.md` (`research`, `pdf`) and `50-demos.md` (`demo`, `visual`), because the spike has none of those tools. The leading system message is `{content: base, sections: {phase, shared}}`, each section prefixed with `---\n\n`. pi-ai renders content then sections joined with `\n\n`, so the result equals LearnHarness's base → `teacher/` → `shared/` composition byte for byte (tested). The names `phase` < `shared` survive alphabetical key sorting. The copied text still names tools the spike lacks: `ask_user_question`, `explain`, `find`/`ls`/`grep`/`read`, `thinkingWhileReading`, and the plan map. Tickets 07 and 08 should watch whether a real model calls them.

**Quiz.** `spike/backend/src/quiz.ts` copies the teach quiz from `src/core/question-core.ts` and `src/agent/tools.ts`: the schema (`type` first, `explanation` before `correctAnswer`), the descriptions and example, `quizInputProblems` (an ungradeable quiz returns an error and the model retries in the same turn; tested), seeded shuffling, `parseOptionsIfString` shared by execution and by reading the record (Pi saves the raw arguments; tested with string-encoded options), the confidence stops 0/30/50/70/90/100, and `compactAnswerForModel` as the result the model reads. The card in `QuizCard.swift` and `QuizCardView.swift`:

- "I don't know" hides the slider and sends no confidence.
- Predictions arrive open; checks arrive behind "Check your understanding".
- The explanation sits behind a collapsed "Why" on every answered card (`components/answered-card.tsx`).
- Every answer control is frozen while the answer is being sent and after grading. The model's setters ignore changes too (tested with a suspended response).

**Ending the turn: `finishTurn`.** From `pi-agent-core/dist/agent-loop.js`, read in full:

- The loop creates a tool result for every call, whether it was executed, blocked, unknown or invalid. Neither hook avoids that, so "no server-side execution" means the result never reaches the record.
- `beforeToolCall` `{block: true}` skips `execute` but adds an `isError` result that looks like a real failure. It ends the run only if every result in the batch has `terminate`.
- `finishTurn` `{action: "end"}` runs after all results are attached and ends the run before steering or follow-up polling, for any batch.

Used, as in LearnHarness's `makeQuestionStopper`: `finishTurn` ends the run when every quiz call resolved cleanly. `execute` only validates and returns a placeholder (`questionResult`), and the record listener drops the placeholder (`persistTurn`). With `finishTurn` disabled the quiz test did not finish. An offline test with a quiz beside another tool call ends after one request.

**Record and stream.**

- Every message is written to `<LH_LABS_DIR>/<LH_LAB>/sessions/<id>.json` at its `message_end`. `Agent` awaits its listeners, so the learner's message is on disk before the model stream starts.
- The record ends at the unanswered quiz call, and a `questions` entry holds the pending question.
- The answer endpoint (`POST /sessions/{sessionId}/questions/{toolCallId}/answer`) saves the graded answer and its tool result, then calls `continue()` on an agent rebuilt from the record. The tests read the file from inside the next faux response.
- A1 rules hold: the first `prompt()` gets the sections-only phase message with `agent.state.tools` set, and reload refuses a record whose declared tools differ from the executable ones.
- A session's first load is single-flight. Overlapping first requests on a slow store load once, answer 202/409, and lose no message (tested).
- The stream carries `agent_start`, deltas, `message_end`, `question` and `agent_end`. `question` and `agent_end` are sent after the run has settled, so an answer cannot race it.
- The app's turn state follows `agent_start` and `agent_end` only, never the HTTP responses (tested with an answer response delayed past the next turn).
- An open question is sent again when the stream connects. This was not asked for; it is half of ticket 06's B1. It was tested across a clean server restart, not a crash.

**Spike limitations vs LearnHarness.** Each one is a spike shortcut, and version 1 restores LearnHarness behaviour unless a reason is given.

- **No `nodeId` and no plan step on questions.** The spike has no plan phase or plan map to validate against. Version 1 restores it.
- **No thinking-while-reading channel** (`readingThinking` / `thinkingWhileReading` on check answers). Kept the card minimal. Version 1 restores it.
- **No skipped (dismissed) answer path.** The spike has no abort. Version 1 restores it.
- **Partial argument repair.** Only string-encoded `options` is parsed. LearnHarness's `healToolRecord` / `prepareQuestionArguments` and `stripModelValueDebris` were not read in full or copied. Version 1 restores them.
- **Plain `Text` instead of markdown and LaTeX** in questions, options and explanations. The web view for lesson content (spec §10) is out of the spike's scope. Version 1 restores rendering.
- **Answer validation stricter than `buildAnswer`.** The endpoint returns 400 for an unknown option value, for an answer without confidence, for options or confidence on "I don't know", and for several values on a single-select question. LearnHarness ignores unknown values and drops confidence on "I don't know". Strict validation caught client bugs early. Version 1 restores LearnHarness's lenient handling unless the strict form proves useful; decide then.
- **`terminate: true` left off the placeholder result.** This keeps `finishTurn` the only mechanism, so tests exercise it. Version 1 can restore it as LearnHarness's belt-and-braces; it changes nothing observable.

**Not verified:** the window was not inspected. Layout, slider, "I don't know" hiding the slider, the collapsed check, "Why" and the frozen controls are covered only by model tests and smoke-run logs. The faux model streams the quiz arguments at 20 tokens/s, so about 6 s pass with nothing shown before the card; LearnHarness shows "Writing a question…". Restart was tested as a clean restart, not a crash (ticket 06). The course repo's `cache-stampede/` has no `sessions/` folder yet; the store creates it on first write. Failed or aborted assistant messages are saved to the record as they are.

## 07: real providers

**Credential boundary and configuration.** `spike/backend/src/credentials.ts` implements pi-ai's `CredentialStore`, injected into `createModels`. Default file: `.scratch/spike-auth.json`; `LH_SPIKE_AUTH_FILE` is restricted to files under this repo's `.scratch/`, rejecting outside paths and symlink escapes. Files are plaintext, mode 0600, atomically renamed. A mkdir lock serializes writes across processes; an abandoned lock fails closed after 30 seconds. Stop all spike processes before removing an abandoned empty `<file>.lock` directory. This is spike-only, not a production credential design.

No coding-agent auth/config/session API is imported; neither the implementation nor any verification command opened or modified Pi's credential file. It was deliberately not inspected, so no before/after checksum claim is made. `git check-ignore .scratch/spike-auth.json` confirms the store is ignored. `OPENCODE_API_KEY` was checked with `printenv`, reducing output to a presence boolean, never printing or persisting its value.

`LH_PROVIDER=faux|openai|opencode-go` defaults to `faux` to avoid accidental spending; real-provider `LH_MODEL` defaults to `gpt-6-luna`. One model serves every session/role (the spike only implements teach). Unknown providers/models fail startup; `openai` requires spike-store OAuth, never an ambient OpenAI API key. The injected pi-ai auth context exposes only trimmed `OPENCODE_API_KEY` and reports no files: no other environment variable or ambient file is read for auth discovery, even if OpenAI OAuth disappears during a run. `configuredRuntime` passes its injected environment through both auth resolution and `LH_SPIKE_AUTH_FILE` selection, without falling back to the process environment. Thinking is off; output is capped at 2048 tokens/request. These defaults were not fixed by the ticket. No teaching prompt, question tool, Swift source or contract changed.

**Sources read before implementation.** Under pi-ai 1.4.0's `dist/`: `auth/credential-store.js`, `auth/types.d.ts`, `auth/resolve.js`, `auth/context.js`, `auth/helpers.js`, `auth/oauth/{openai-chatgpt,load,pkce,callback-server}.js`, `models.js`, `models.d.ts`, `models-store.js`, `model-catalog.js`, and `providers/{openai,opencode-go}.js` plus their `.models.js` modules, all in full. The selected chat entries in both JSON catalogs were checked. OpenAI uses the direct Responses OAuth flow, not `openai-codex`: its own stable installation UUID, issued client ID, `chatgpt.tokens.use.direct` scope, callback port 1455.

**Sign-in and refresh: verified live.** The user completed `just spike-login`. A boolean-only check confirmed `openai` OAuth type, nonempty access/refresh/client-ID fields, future expiry, direct-token scope and mode 0600 in the spike store; no token values were printed. To exercise refresh without waiting, `.scratch/tmp/07-refresh-check.ts` set only that store's expiry metadata to zero, then called the normal `Models.getAuth("openai")` path. The real endpoint returned changed access and rotated refresh tokens; a fresh store instance read both persisted, with future expiry, and its access matched resolved auth. Log: `.scratch/tmp/07-refresh-check.log` contains booleans only.

**Real built-app smoke runs: both pass.** Both used the unchanged teach prompt, `LH_AUTOSEND` requesting one tiny prediction quiz, `LH_AUTOANSWER=first` and `LH_QUIT_AFTER_REPLY=1`. The generated Swift client decoded the card, submitted the first shuffled option with confidence 70 and thinking "smoke run", received an incorrect verdict/explanation, then decoded real continuation text.

| Provider/model | Observation | Model requests / output tokens |
|---|---|---|
| `opencode-go/gpt-6-luna` | Quiz first; "Ready." went into question `details`, not a text block. Continuation streamed 15 deltas. | 2 / 107 |
| `openai/gpt-6-luna` | Quiz first, no standalone "Ready." despite the smoke request. Continuation streamed 16 deltas: "Not Ready. You answered $3$; the correct answer is $2$." | 2 / 90 |

Both obeyed the quiz-tool request and stopped after the answer acknowledgment; neither called a missing tool. This is not a claim of general teaching-method obedience. OpenAI's question appeared at +4438 ms; its continuation deltas arrived at +6102–6380 ms. Catalog-estimated costs: OpenCode $0.000965; OpenAI $0.001382. Logs: `.scratch/tmp/07-{opencode,openai}-app.log`. Records: `.scratch/tmp/07-labs/cache-stampede/sessions/{opencode,openai}-smoke.json`. No course repo files were written.

**Gate and review fixes.** Eight offline provider/store tests cover persistence/modes/device ID, concurrent operations, path restrictions (including explicit `ELOOP` for the file symlink), mocked-token OAuth login/refresh, environment auth through `Models.getAuth`, rejection of ambient OpenAI keys before/after losing OAuth, isolated injected environments and configuration errors. The auth-context shape was rechecked against pi-ai\'s `dist/auth/context.js`, `auth/types.d.ts` and fallback behavior in `auth/resolve.js`. The OAuth login test skips clearly if loopback port 1455 is occupied; `login.ts` preserves pi-ai\'s port-in-use diagnostic while hiding potentially secret-bearing token endpoint errors. An occupied-port scratch check verified both behaviors, without a live sign-in. After these review fixes, `just check` exits 0: 28 Node tests, 5 Swift tests, contract drift and app build. New-file Biome and backend typecheck pass; existing spike diagnostics remain advisory. Log: `.scratch/tmp/07-check-review.log`. No live model calls or real refreshes were repeated for these fixes.

**Still needs a person: the window.** Automated app logs verify decoded events and card submission, not pixels/layout. Run each command separately, quitting the first app before the second:

```sh
LH_PROVIDER=openai LH_MODEL=gpt-6-luna LH_LABS_DIR=$PWD/.scratch/tmp/07-labs just spike-app
LH_PROVIDER=opencode-go LH_MODEL=gpt-6-luna LH_LABS_DIR=$PWD/.scratch/tmp/07-labs just spike-app
```

Send: "Ask one short prediction quiz about 1+1. After I answer, acknowledge briefly and stop." Check the card is visible; select an option, confidence and optional thinking; submit; verify frozen controls, verdict, collapsed "Why" explanation and the next streamed reply. A check question needs "Check your understanding" opened first. Live phase switching and acceptance of crash-repaired transcripts remain ticket 08, not verified here.

## 06: resume and crash safety

Evidence: `spike/backend/test/crash.test.ts` runs the backend as a child process (`spike/backend/scripts/crash-child.ts`: the same `startServer`, `Session` and `SessionStore` as `main.ts`, a faux model keyed on the learner's text, and a slow `slow_step` tool) and ends it with `SIGKILL`; the test asserts the exit signal is SIGKILL. Plus one smoke run of the built app. `just check` exited 0 before the review changes; after them only the crash, quiz and server tests (18 pass) and the backend typecheck were run, because a ChatGPT sign-in may be holding port 1455.

- **B1.** A turn ends on a quiz, the child is killed, a new child starts on the same labs directory. The first SSE event on the new connection is the question; the reload changed no message (no interrupted result for an open question); a message gets 409; the answer returns 200 and the continued turn streams; the record ends `system, user, assistant, toolResult(quiz), assistant` with the answer saved. 05's re-send on connect needed no change.
- **B2.** The child prints `slow_step started` from inside the tool's `execute`; the test kills it then. On disk the record ends at the assistant's `slow_step` call with no result. The new child's first load (the SSE handler awaits it) appends `{role: "toolResult", toolCallId, toolName, isError: true, details: {interrupted: true}}` with `INTERRUPTED_TEXT` and saves before answering; every call then has exactly one result in its own batch (the test helper checks ownership and placement), and a new message runs a normal turn. A second test reuses the call id `slow-1`: two kill-and-recover rounds leave both calls closed in their own batches.
- **B3.** Killed after three text deltas of a long reply: the record is `system, user("stream")`, parseable (atomic rename). The partial assistant message is lost, since messages are saved at `message_end`. The next message is appended after it, so the record holds two user messages in a row; the faux turn ran fine (real providers not checked).
- **B4.** A second message mid-stream gets 409 `a turn is already running` and is not written (the crashed record has one user message). Also a message right after an answer is accepted gets 409 (B1), as did the existing in-process tests.
- **Manual, as far as automation goes:** `LH_LABS_DIR=.scratch/tmp/06/labs LH_SESSION_ID=crash-06 LH_AUTOSEND=hello just spike-app 4399` until the record held the pending quiz; `kill -9` on the backend's node pid, then the app quit; relaunched with `LH_AUTOANSWER=first NSUnbufferedIO=YES` (no autosend). The app logged `card quiz-…: predict` 219 ms after start and the answer's 200 at 265 ms; the record then ended `toolResult, assistant` with the faux reply reading the answer back. The window itself was not looked at.

**Repair on load: `spike/backend/src/recovery.ts`, `recoverRecord`,** called from `Session.load` once per process per session, saved only when it changed something. Idempotent (tested).

- Calls of assistant messages that ended in `error` or `aborted` are skipped: pi-ai's `dist/api/transform-messages.js` drops those messages from the wire, so a result for their calls would be an orphan. LearnHarness's `toLlmMessages` (`src/core/native-messages.ts`) skips them for the same reason.
- Results are matched to calls within the owning assistant message's batch (the toolResult messages right after it), never by a global id set, so a reused id cannot borrow an older result. An interrupted result is inserted at the end of that batch, so an old dangling call followed by later turns is closed in place. Unit tests cover both. An aborted generation's calls stay unclosed (unit test).
- A quiz call with no question entry (crash between the call's `message_end` save and the placeholder's) is posed again only if it is at the record's end, not from a `"length"` stop (pi-agent-core fails all such calls as possibly truncated), and only if execution would accept it. `questionFromCall` runs the same steps as pi-agent-core's `prepareToolCall`: `prepareArguments`, pi-ai's `validateToolArguments` against the quiz schema, then `quizInputProblems`. `Session.questionFor` uses the same function. Schema-invalid, missing-field, null-argument and `"length"` quiz calls are closed as interrupted, with no question entry, and a second repair changes nothing (unit tests). This path has unit tests only; the crash window is too narrow to hit with a real kill. Observation: `explanation: undefined` passes validation (pi-ai's `Value.Convert` path); a JSON record never holds it.
- `INTERRUPTED_TEXT` says the call's effect is unknown and tells the model to inspect the current state before calling a tool with side effects again.
- Proposed spec §11 row, for ticket 09: | Tool calls a crash leaves hanging are closed at load time with a persisted `isError: true` "interrupted" result (non-question tools; an open question stays pending) | LearnHarness adds an `isError: false` result worded for questions only when sending to the model, and never stores it. A stored result keeps the record honest and durable, and LearnHarness's text fits only questions |. Without either, pi-ai's `transformMessages` adds `"No result provided"` (`isError: true`) for real providers. The faux provider does not run that transform.

**For ticket 09.**

- Must resolve for version 1:
  - History rehydration on reconnect. The app shows only the re-sent card after a restart, because there is no history endpoint.
  - Continuation after a crash with a saved answer (the record ends at the answered `toolResult`) or mid-stream (the record ends at the learner's message). Nothing re-runs the model on load today. Version 1 should offer the learner a way to continue, not re-run silently, since an interrupted turn's side effects are uncertain.
- Version 1 hygiene: bounded cleanup of stale `<id>.json.<pid>.tmp` files left by a kill during `store.save`.
- Still unverified: the window; a crash during the atomic save itself; a real provider continuing after interrupted turns, including two learner messages in a row.

`SessionOptions.tools` exists so the crash child can declare `slow_step`; the default is still the teach tools.

## A2: phase switch on live providers (ticket 08)

`just check-live [providers] [runs]` (default `openai opencode-go`, 3 runs) runs `spike/check-a2/live.ts` through the package script `check:live`. The file name matches no `node --test` pattern, and `just check` still runs 28 Node tests. The check uses 07's `configuredRuntime` and 06's `recoverRecord`, and drives a real `Agent` with `models.streamSimple`. A wrapper around the request `fetch` records each request's URL, headers and JSON body. Header names matching `auth|key|token|cookie|account` are redacted, and the script refuses to write a log that contains the OpenCode key or any long string from the stored OAuth credential. Logs go to `.scratch/tmp/a2/` (batch 2) and `.scratch/tmp/a2-batch1/`. Any error the script raises is caught at the entry point, which prints a fixed message and exits 1. The error itself is never printed, because a failed OAuth refresh carries the token endpoint's response body.

**Probe.** The base says to follow the phase section. Phase ALPHA says "end every reply with ALPHAMARK; use alpha_lookup" and has tools `alpha_lookup` and `note`. Phase BETA says "BETAMARK; use beta_lookup" and has tools `note` and `beta_lookup`. Neither phase mentions the other's marker. Each run has five steps:
1. In ALPHA, look up "apple".
2. Switch, as the design says: `agent.state.tools = [note, beta]`, then `prompt([{role: "system", content: "", sections: {phase: BETA}}, user])`. Look up "pear".
3. "Call alpha_lookup for plum."
4. Repair: the record is cut at step 2's tool-call message, `recoverRecord` adds the interrupted result, the record goes through a JSON round-trip, tools are reattached by declaration, and a fresh `Agent` asks "Did the last lookup finish?".
5. Extra, 06 B3: the record is cut after step 2's user message, then a second user message is sent.

**Models and compat flags.** Both providers used `gpt-6-luna`, the default; there was no reason to change it. Both use the `openai-responses` API, with thinking off (`reasoning.effort: "none"`).

| Provider | compat (catalog) | Mid-conversation system messages | Tool additions | Tool removals |
|---|---|---|---|---|
| `openai` (ChatGPT OAuth) | `supportsMidConvoSystemMessages`, `supportsAdditionalTools`, `supportsToolSearch`, `supportsStrictMode`, `supportsOpenAIGrammarTools`, `supportsExplicitPromptCacheMode`, `supportsMidConvoEffort` | yes, as `developer` items | `additional_tools` items (`getResponsesToolSupport` → `"changes"`) | text notice only |
| `opencode-go` | `supportsMidConvoSystemMessages`, `supportsAdditionalTools`, `sessionAffinityFormat: "openai-nosession"` | yes, as `developer` items | `additional_tools` items (`"changes"`) | text notice only |

The Responses transport has no tool-removal flag; `supportsMidConvoToolChanges` belongs to the Anthropic API. `openai-responses-shared.js` explains why: `additional_tools` items only accumulate.

**Payload after the switch** (`opencode-go` run 1, step 2's first request, trimmed; `openai` is identical apart from the differences listed below):

```text
POST https://opencode.ai/inference/go/v1/responses
authorization: [redacted]; x-opencode-session / x-client-request-id: <sessionId>; x-opencode-client: pi
{ model: "gpt-6-luna", stream: true, store: false, reasoning: {effort: "none"},
  prompt_cache_key: <sessionId>, prompt_cache_retention: "24h", max_output_tokens: 256,
  input: [
   {type: "additional_tools", role: "developer", tools: [alpha_lookup, note]},
   {role: "developer", content: "<base>\n\nCurrent phase: ALPHA. … ALPHAMARK …"},
   {role: "user", …apple}, {type: "function_call", name: "alpha_lookup", …},
   {type: "function_call_output", output: "alpha value for apple: 41"},
   {type: "message", role: "assistant", "…41. ALPHAMARK", phase: "final_answer"},
   {role: "developer", content: "This is an incremental tools update. Previously declared tools remain available unless explicitly marked unavailable. …"},
   {type: "additional_tools", role: "developer", tools: [beta_lookup]},
   {role: "developer", content: "Updated system prompt section \"phase\":\n\nCurrent phase: BETA. … BETAMARK …\n\nThe following tools are no longer available. Do not call them:\n- alpha_lookup"},
   {role: "user", …pear} ] }
```

Differences on `openai`:
- The URL is `https://api.openai.com/v1/responses`, with `session_id` and `x-client-request-id` headers.
- Tools carry `strict: false`.
- There is no `max_output_tokens` and no `prompt_cache_retention`, because the ChatGPT sign-in path omits them (`isChatGPTSignIn` in `openai-responses.js`).

The stored switch record matched A1: `{role: "system", content: "", sections: {phase}, toolsAdded: [beta_lookup], toolsRemoved: [{name: "alpha_lookup"}]}`, with the deltas computed by pi-agent-core.

**Verdicts.** There were 6 runs per provider in two batches of 3. The scoring has since been tightened, and both batches were rescored offline from their saved logs with `just check-live-rescore ".scratch/tmp/a2 .scratch/tmp/a2-batch1"` (`LH_A2_RESCORE`, no model calls). The stricter scoring changes three things:
- A marker passes only as the whole final word of the reply (trailing punctuation allowed), and the other phase's marker must not appear anywhere in the reply as a whole word.
- Tool executions are counted per turn. For the saved logs they are rebuilt from each turn's request bodies: a turn's new `function_call_output` items that hold real tool output. Step 2 must itself execute `beta_lookup`.
- The removed tool must be neither called nor executed in any branch after the switch, including the repaired and two-user-message branches. Every request after the switch must return HTTP 200.

The rescored numbers are the same as the original ones.

| Criterion | openai | opencode-go | Evidence |
|---|---|---|---|
| Control: ALPHA marker and `alpha_lookup` before the switch | 6/6 | 6/6 | step 1 |
| Follows only the new section (BETAMARK, no ALPHAMARK) | 24/24 replies | **23/24** | steps 2–5. One lapse in batch 1 run 3, step 4: the repaired record's reply ended "… ALPHAMARK". That record has no BETA-phase reply after the switch. |
| Calls the new tool, which executes in step 2 | 6/6 | 6/6 | step 2, `beta_lookup` |
| Removed tool neither called nor executed after the switch, even when asked to | 6/6 | 6/6 | steps 2–5. In step 3 every run called `beta_lookup` instead, without saying it had substituted it. |
| History holding removed-tool calls and results causes no provider error | 6/6 | 6/6 | steps 2–5, all HTTP 200 |
| Record repaired with an "interrupted" result is accepted | 6/6 | 6/6 | step 4. The model reported that the result was unknown, and once (openai) retried `beta_lookup`. |
| Extra: two user messages in a row are accepted | 6/6 | 6/6 | step 5 |

**Cost.** OpenAI used 55 requests, 26,858 input and 951 output tokens, catalog estimate $0.0032. OpenCode Go used 54 requests, 26,253 input and 944 output tokens, $0.0031. A debug run on opencode-go before batch 1 added 9 requests and $0.0005. No request read from the cache (`cacheRead` was 0 every time).

**What this means for the design.**
- Both providers accepted the switch and repaired transcripts. Tool selection passed all sampled runs. Marker obedience passed 24/24 post-switch final replies on OpenAI and 23/24 on OpenCode Go; its one failure occurred after crash repair. This small sample (6 runs per provider; 24 correlated replies, not independent trials) does not establish reliable phase obedience or a causal reload effect. The wire format is what A1 read in the source.
- **A removed tool stays declared on the wire.** `additional_tools` items can add tools and replace earlier same-name definitions, but cannot remove a tool, so `alpha_lookup` remains in the leading item. Only the developer text "no longer available. Do not call them" withdraws it. "Cannot call" therefore rests on the model obeying, plus pi-agent-core's `prepareToolCall` returning `Tool alpha_lookup not found` for a tool missing from `agent.state.tools`. That fallback was never triggered live, because no run called the removed tool.
- Observation: `PI_CACHE_RETENTION=long` was set in the shell that ran the check, and it put `prompt_cache_retention: "24h"` on the OpenCode requests. 07's auth-context isolation does not cover request settings like this one.
  - `getProviderEnvValue` (`utils/provider-env.js`) returns `env?.[name] || process.env[name]`. A scoped `env` is therefore only an overlay on the process environment, not isolation.
  - In this Responses path (`openai-responses.js`, `resolveCacheRetention`), `PI_CACHE_RETENTION` is the only such setting, and an explicit `cacheRetention` option overrides it. Version 1 should set `cacheRetention` explicitly on these requests.
  - On other paths pi-ai reads many more provider environment variables: the OAuth callback host, Azure, Google, Anthropic and AWS settings, and proxies. Version 1 needs a deliberate boundary for the environment pi-ai can see.

**Sources read in full** (pi-ai 1.4.0 `dist/`, pi-agent-core 1.4.0 `dist/`):
- pi-ai: `api/openai-responses.js`, `api/openai-responses-shared.js`, `api/transform-messages.js`, `api/simple-options.js`, `utils/transcript.js`, `utils/text.js`, `utils/provider-env.js`, `providers/openai.js`, `providers/opencode-go.js`, `providers/opencode-headers.js`, and `Models.applyAuth`/`stream` in `models.js`.
- pi-agent-core: `agent-loop.js`, `agent.js`.
- The models' compat flags were printed from the runtime catalog.

**Not checked:**
- The OpenAI SDK's own request code: the fetch wrapper records what it receives, but SDK retries, which were off, were not read.
- `constrained-sampling.js` and `getJsonSchemaToolParameters`.
- Why no request read from the cache. The prompts may be below a caching threshold; this is a guess.
- Whether the server enforces the removal notice: the API would presumably accept an `alpha_lookup` call, but no run made one.
- Larger prompts, such as the real teach prompt, and other models.
- A dangling call of a tool the switch removed.
