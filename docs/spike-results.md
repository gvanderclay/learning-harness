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
