# Spike results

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
  - `swift format lint --strict` over the authored spike Swift, using the committed root `.swift-format` (the toolchain defaults from `swift format dump-configuration`, 6.4.4). Advisory, like Biome on `spike/`.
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
