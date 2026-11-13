# Local session transport

The package exports `serve`, `openAPI`, and `assertContractUnchanged`. Its Fastify factory stays package-private.

`serve` accepts an already-started `Sessions` manager and a per-launch bearer token. It listens on `127.0.0.1`, with an ephemeral port by default. Closing the server closes active streams, aborts active turns, waits for session shutdown, and releases the store lease.

## Readiness and authentication

`GET /health` needs no token and returns `{ready:true}` once the server serves its started manager. The internal unconfigured instance returns 503 with `{ready:false}`. It exists for contract generation and readiness tests. The public `serve` API does not expose a listener while `Sessions.start` loads prompts and acquires the store.

All `/v1` routes require the exact `Authorization: Bearer <launch-token>` header. Startup failure rejects before listening. Shutdown refuses new work and closes the listener.

## Lab discovery

`GET /v1/labs` is authenticated like every other `/v1` route. It returns
`{config: {mechanics, storeId}, labs, learningSessions, unavailableLearningSessions}`.
Each lab has only its directory ID, the first H1 name (falling back to the ID),
and the first paragraph of `## Goal` (empty when absent). Labs sort by ID.
Learning-session resume summaries include real IDs, goal-derived titles, mechanics,
phase, revision, waiting state when present, and creation/last-saved times (Unix
milliseconds). They sort newest saved first, then newest created, then ID. This is
a resume suggestion order, not a last-opened preference. Explicit mechanics on
session creation remain required and take precedence over launcher defaults.

The server delegates to session/record. Discovery reuses the leased store's
lab/path checks and record decoder. It never opens/repairs a session, creates
a sessions directory, cleans temporary files or starts a model. No transcript,
spec body, answers, assessment text or internal paths are returned. Malformed,
future-version, misplaced or escaping learning records are omitted and counted in
`unavailableLearningSessions`. Labs without a contained spec and symlinked lab
entries are omitted. Lab-local session directories are not read. Other I/O faults
fail safely with 503 rather than pretending the catalog is empty.

## Commands and failures

The generated [contract](../../contract/openapi.json) defines catalog, learning creation, open, command, abort, and event routes. New sessions use `POST /v1/learning-sessions` with `createId` and `mechanics`; the retired lab-first `POST /v1/sessions` route does not exist. Shared open, command, abort and event routes remain under `/v1/sessions/:id`. Fastify validates structural inputs without coercion or field removal. The adapter validates branded identifiers before forwarding commands to `Session.submit`.

A 202 command response is the saved receipt, not proof of model completion. Exact retries return the same receipt. Reused identifiers with changed payloads return 409. Opening a session and reconnecting never start a model. Interrupted accepted input needs an explicit Continue command.

`SessionAccessError` translates typed record access failures at the session boundary. Missing labs or specs return 404. Unsafe paths return 400. Corrupt or unsupported records return 422. Known storage failures return 503. Unexpected failures return 500. HTTP and stream errors omit internal paths and error details.

## Event streams

Each event stream consumes `Session.watch` directly. The first event is the replacement snapshot, followed by lifecycle initialization and live events from the same subscription. The server adds no second snapshot or live subscription.

Every live `tool_call_start` occurrence receives one `tool_call_end` after its
result commits (or its committed pending question returns the unsaved runtime
placeholder). Settlement supplies completions for interrupted, unexecuted calls.
Calls that streamed a start but whose assistant payload ended aborted/in error
never get a tool result; after settlement they complete with `failed: true` and
the saved assistant's `messageId` instead. This runtime cleanup changes no
saved transcript or replay rules.
The completion carries only `turnId`, `occurrence`, `messageId` and `failed`,
never output, arguments or error text. It precedes any visible result delivery;
`messageId` lets the client avoid counting that delivery twice. Reconnect sends
the snapshot/lifecycle first, then only still-outstanding starts and subsequent
live completions. Completed calls are not replayed as live activity, and saved
records require no migration.

Frames contain an `event` line, one JSON `data` line, and a blank line. Idle streams receive a `: keep-alive` comment every 15 seconds. Disconnect closes the feed and clears its timer. A blocked socket gets five seconds to drain before disconnection. Session subscriber queues are bounded independently, so transport backpressure never delays a record save.

## Contract generation

`just contract` regenerates the v1 document. `just check` checks it for byte-for-byte drift.

Tests use real session managers and Pi 1.4.0's faux provider. The faux API used by the fixtures is defined in `@earendil-works/pi-ai/dist/providers/faux.d.ts` and `faux.js`, both read in full during implementation. No live provider requests are part of these tests.

## Source-grounded journeys

`POST /v1/learning-sessions` now creates stamped new-policy learning. Server
integration tests therefore exercise the real gate: a synthetic reference
folder is explicitly granted, the scripted model performs `ls`/`read`,
`probe_prepare`, `probe_question_check` (with a separate no-tools checker
request), then a receipt-bearing diagnostic, an adaptive second diagnostic and
`probe_done`. The auxiliary checker runs through the session runtime and is
captured under `probe-checker`, separate from foreground and PDF-reader
contexts. Historical pending-card and lab-association route tests use explicit
pre-feature fixtures for baseline mechanics; the full loopback journey and SSE
question streaming are stamped. Faux/offline evidence certifies transport,
storage, admission and privacy mechanics, not live provider behavior or semantic
question quality.
