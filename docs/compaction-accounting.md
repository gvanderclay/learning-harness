# Teaching-aware compaction

Compaction changes future model context, not the learner’s conversation.
Original entries, cards, answers, private keys, assessments and maps stay saved.
No UI, public contract or migration is introduced.

## Trigger and projection

Before each foreground request, `Session` checks the record under the existing
run’s busy/abort/shutdown ownership. The threshold is the smaller of 150,000
tokens and the model’s context window minus 16,384. Valid foreground assistant
usage supplies the anchor: native total tokens, or input + output + cache read
+ cache write. Only later entries use the content heuristic. Errors, aborts and
zero usage cannot anchor. Summary usage never anchors foreground context.

A successful checkpoint invalidates all usage through its `afterEntryId`.
Until a later foreground response supplies usage, sizing uses the actual
leading system prompt/tools, summary/state and retained transcript.
Text/thinking/tool names/arguments use chars/4; an image costs a fixed 1,200
tokens. Record scaffolding and encrypted thinking signatures are not measured.

The copied backward cut walk keeps approximately 20,000 recent tokens. It
chooses user/assistant boundaries, never tool results; oversized trailing
results retain their assistant call. Whole messages may overshoot. A
non-advancing cut does not summarize. The phase system prompt/tools are never
cut. Later checkpoints summarize the prior summary once plus newly dropped
history, never the original discarded prefix again.

Compacted requests add exact saved state beside the summary: target/goal,
assessment, map/Mermaid/derived position, accepted preparation, latest gap,
exact consent scopes, unused active checker receipts and original candidate
arguments, pending questions, lab ID and handoff. Answered diagnostics on the
current target and brief also retain an index of checked source references absent
from that brief: handle, kind, canonical path/URL, file lines and saved offsets,
web headings/view or PDF page/selection hash, and snapshot identity. It contains
no passage text or quote-bearing PDF evidence IDs. Server-issued receipt manifests
and saved successful source deliveries supply it, never authored check arguments.
The most recently answered references come first, deduplicated; at most 24 and
8,192 UTF-8 JSON bytes are kept, with an omitted count rather than partial identity
truncation. Historical receipts without a manifest report an unavailable-check
count and are not backfilled. Replaced briefs, reopened targets, pending/skipped
questions and checks without an answered diagnostic contribute no references.
This state and evidence catalogs rebuild from full entries. Summary wording cannot change admission,
node IDs, folder grants or phase. Public history still projects all entries.

For event-anchored sessions, successful checkpoints also save optional
`state: {asOfEntryId, text}` within the existing v2 complete result. The boundary
is the entry immediately before the retained tail, not the later observation
boundary. Its text freezes the prefix's operational JSON plus APP STATE lines;
retained annotations still use the full record and apply in order after it.
Plans, conclusions and question status are reprojected from that prefix, including
questions answered only in the tail. Lab identity is absent before its material
entry; handoff is absent before its conclusion and conservatively pending
(automatic false) until the consuming turn appears in the prefix. The leading
summary/state message then replays byte-for-byte, including on reopen and until
a newer checkpoint replaces it. Unstamped sessions and old checkpoints without
state retain the live-state head; the summarizer and `session_state` always read
live state. No migration or public projection changes.

## Summary, accounting and restart

The session’s own `ModelRuntime` and thinking level make one no-tools request.
The copied prompt requires the learner’s understanding and its evolution,
teaching arc, verbatim current plan tree and current moment. Input is labelled
learner/tutor/tool/system-note text; thinking is omitted and tool-result text
is capped at 2,000 characters as upstream does. Exact current state is appended
for continuity. App-authored notes are never labelled learner evidence.

An optional private append-only `compactions` array records each attempt.
One atomic rename saves a successful summary, first kept entry ID, observed
boundary, model/provider/API/thinking, timestamp, pre-cut estimate and completed
response usage. Failed/empty/length/tool-calling summaries cannot replace a
checkpoint. Their completed done-response usage is saved; errors/aborts without
a completed reply have no invented counters. Optional provider counters stay
absent when absent. Failure pauses through the existing failure/Continue path;
Abort stays an ordinary aborted run. The debug timeline labels compaction
attempts/usage separately from foreground, even without capture files.

The reducer requires the exact revision and active turn. Invariants reject
duplicate IDs, unresolved/backward/non-advancing boundaries, tool-result cuts
and cuts that discard a pending observed question. Separate checkpoints cannot
interrupt transcript tool batches. Repair preserves checkpoints and full state.
Before publication a crash retains the old projection; after publication
reopen uses the checkpoint with ordinary question/Continue recovery. Merely
opening a session never starts a request.

## Evidence and limits

LearnHarness `a636647` (both compaction files read in full):

- `src/core/compaction.ts` 50–62: budgets; 66–205: usage anchoring/estimates;
  209–260: local Pi cut walk; 328–365: serialization; 368–429: plan and prompt.
- `src/server/compaction.ts` 55–99: session-model summarizer/length refusal;
  144–180: gate/accounting; 186–287: chaining/checkpoint/usage/failure;
  297–350: synchronous gate and background settle kick.
- `src/server/chat-handler.ts` 320–430: turn-start gate; 647–676: fresh phase
  construction; 916–954: settle kick.
- `src/core/native-messages.ts` 620–690: model-only cut and leading system
  preservation; `src/core/contracts/chat.ts` 266–274: copied header.
- `src/core/contracts/plan.ts` 1–155: call-derived position, not mastery;
  `tests/compaction-native-parity.test.ts` 1–55: copied golden cut/token cases,
  adapted to this record’s entries.

Spec §11 and decisions §32 record architecture differences: no background
settle kick, transcript marker or separate money log. The app does not install
coding-agent. The harness’s installed `@earendil-works/pi-coding-agent` 1.5.2
`dist/index.d.ts` and `dist/core/compaction/compaction.d.ts` export the named
helpers; this feature follows LearnHarness’s 1.4.0 port, not that newer package.

The app’s Pi runtime was upgraded to 1.5.2 on 2026-11-15 (decision §47).
Rechecked 1.5.2 `dist/core/compaction/compaction.js:65–67,173–254,334–386`:
usage totals, the reserve threshold, chars/4 and 1,200-token image estimate,
and backward cut selection with the trailing-tool-result fallback still match
this local port’s relevant mechanics. Upstream also handles coding-agent-only
entry types/metadata, split-turn summaries and file-operation bookkeeping;
those do not map to this record format. Keep the existing teaching-aware port,
20k tail and app threshold rather than adding a coding-agent dependency.
`Usage.cost.totalFromProvider` is optional accounting metadata, not a token
counter: existing open record schemas preserve it without changing sizing.

Record and faux tests exercise mechanics, not summary truth, model compliance,
learning outcomes, cache reuse or acceptable cost/latency. Estimates are not
hard context guarantees: opaque reasoning may be undercounted; a lone oversized
message, uncompactable tail/state or summary input already beyond the window
may still fail. Learner input, keys, maps and accepted evidence are not silently
truncated to conceal that limit. No meter, threshold UI or optional
reasoning-sizing extension is added. A crash after a billed call but before
its accounting save may lose that usage; billing is not exactly once.

## Upstream attribution

The teaching prompt and mechanics are copied/adapted from LearnHarness
(`a636647`, AGPL-3.0). Its cutoff/estimator port adapts MIT-licensed
`@earendil-works/pi-coding-agent` 1.4.0 by Mario Zechner.
LearnHarness records the inspected package compaction.js SHA-256 as
`f51e78ef1da66b5803fc91e185f07b968f8f989ab9326b7744958416aad3f6f6`;
that 1.4.0 binary was not separately installed or executed in this task.

MIT License

Copyright (c) Mario Zechner

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
