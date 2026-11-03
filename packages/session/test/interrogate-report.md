# Interrogate review: 06-session

Reviewed `6683a35..47ae694`, worktree branch `interrogate/06-b`.
Production code is unchanged. Both findings below are independently reproduced
using the actual Session/Record/Phases code, faux provider and files under
`.scratch/tmp`.

## Rerun

```sh
mise exec -- pnpm install --frozen-lockfile
mise exec -- node --test packages/session/test/interrogate.repro.ts
```

Actual: **2 tests, 0 pass, 2 fail**, exit 1. These are intentionally failing
correctness assertions, not characterization tests that pass by asserting the
bug. Node's default test discovery includes this file as well; consequently
`just check` reaches the tests and fails on these findings.

Before adding repros, `mise exec -- node --test packages/session/test/*.test.ts`
passed all 64 existing session tests. The repro file passes Biome and TypeScript.

## P1: A post-conclusion assistant save recovers an unanswerable pending card

Location: `packages/session/src/index.ts:414`,
`packages/record/src/reduce.ts:299-336`,
`packages/record/src/repair.ts:65-68`,
`packages/record/src/transcript.ts:308-310`.

Repro: first test in `interrogate.repro.ts`.

1. Send a message; the real sequential run executes a valid `probe_done`.
2. The faux closing continuation authors a valid `probe`.
3. Capture the actual atomic replacement containing that assistant, before the
   separate replacement containing the `beforeToolCall` refusal.
4. Restore exactly those saved bytes into another real labs directory and open
   it with `Sessions`. This simulates loss of the process immediately after
   that durable replacement, without fabricating record fields.
5. Attempt an answer and Continue, and inspect the actual teacher handoff.

Actual diagnostic:

```json
{
  "answerOutcome": {"kind":"refused","reason":"teacher-boundary"},
  "continueOutcome": {"kind":"refused","reason":"teacher-boundary"},
  "handoffMissingResults": ["closing-question"],
  "providerResponsesUnused": 1,
  "recoveredPending": ["[\"turn:start:3\",0]"],
  "recovery": {"kind":"none"}
}
```

Failed assertion:

```text
actual:   { missingResults: ['closing-question'], pending: ['["turn:start:3",0]'] }
expected: { missingResults: [], pending: [] }
```

Impact: a durable successful conclusion yields a permanent card the Session
will never accept an answer for, while reporting teacher-ready. Its projected
teacher transcript also has an unanswered question call. Opening correctly does
not replay the provider, but cannot repair this boundary.

Root cause: the assistant `message_end` commit builds a normalized pending
question even when an earlier saved result already concluded the probe. The
phase check happens later, in `beforeToolCall`. Recovery's
`keepFinalQuestions` preserves every final normalized question without checking
whether it was authored after conclusion. It then inserts the handoff;
`decide` refuses new commands at the teacher boundary.

Minimal semantic correction to consider (not implemented): distinguish a
legitimate pre-conclusion pending question from a question call authored after a
saved conclusion. The latter must never recover as pending, and its missing
result must be durably closed before projecting teacher input. Apply that
distinction to commit/repair semantics, including reposing missing entries;
do not globally stop preserving final questions, since ordinary pre-conclusion
crash recovery depends on that behavior. No change to the accepted
same-batch validated-question gate is needed to demonstrate this defect.

## P2: Sessions.close leaves owned session feeds and waiting consumers open

Location: `packages/session/src/index.ts:622-627`;
`Session.#subscribers` and `#close` at lines 188 and 312-330.

Repro: second test in `interrogate.repro.ts`.

1. Create a real idle session and call `watch`.
2. Consume its initial snapshot and agent_end.
3. Start another iterator.next(), which is now waiting for live data.
4. Await `sessions.close()`.

Actual: after close returns, the pending reader remains unresolved for the
100 ms observation window: **'still waiting'**.
Expected: the feed is closed and the reader resolves with done:true: **'closed'**.
The test explicitly closes the feed during cleanup so the reproducer itself
does not leak it.

Root cause: manager close only invokes `session.abort()` and closes the record
store. For idle sessions abort is a no-op; for running ones it only settles the
run. Neither path closes subscribers. Session's private `#close` does release
subscribers, but is reached on failures, not ordinary manager shutdown.

Impact proved here: a consumer already waiting on this owned async feed is not
released by shutdown, despite `Sessions.close` reporting completion. No HTTP,
Swift, future caller or external integration assumptions are needed.

## Coverage / limits

Read the required spec, methodology, LearnHarness caveat notes, ticket and
architecture synthesis, and the full changed Session implementation plus its
Record/Phases/Questions dependencies relevant to these boundaries. Executed the
existing Session receipt replay, serialization, per-message durability,
production gate, request rebuilding, slow-subscriber, crash-table and
save-failure suites (64 passing tests). Neither receipt lookup ordering nor the
exported SessionNotFoundError produced a demonstrated additional defect in this
review. No real-provider, HTTP, Swift or real-teacher behavior is claimed.
