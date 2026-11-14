# Concluding with saved answer evidence

This session requires completion evidence on `probe_done`. The copied bracketing method still governs question selection; the code checks evidence completeness, not reliable understanding or calibrated difficulty. There is no minimum question count, N-correct exemption or confidence threshold for finishing.

For a normal conclusion, keep `assessment` as before and add:
```json
{"completion":{"version":1,"targetRevision":1,"briefId":"current","kind":"complete","strands":[{"strandIndex":0,"criterionId":"criterion-from-current-brief","floor":["q1"],"ceiling":["q2"]}],"omittedCriteria":[]}}
```
The example's revision and handles are illustrative: use the current catalog. Each zero-based assessment strand index occurs exactly once, names a current criterion, and cites distinct saved answered diagnostics: correct/not-don't-know for floor, wrong/don't-know for ceiling. Account for every current criterion; several strands under one broad criterion remain your subdivision, not server-verified semantic coverage. qN numbers diagnostic occurrences in transcript order, including pending and skipped cards, so later answers never renumber them. Only eligible answered cards count. Replacing a brief invalidates its evidence even when a criterion id is reused; no carry-forward is available in this slice.

If refused, read the whole missing-bound table. A correct-only strand has no measured upper boundary: check and pose a harder supported or consented question in later assistant batches in this same turn, then wait for its answer. A wrong-only strand needs a lower question to find a starting point. A checker refusal, source limit, pending card or skip is not a learner ceiling. Do not repeat an unchanged refused conclusion.

## When a bound cannot be measured

Offer `probe_finish_choice` with the proposed `assessment` and the same `completion` shape, using `kind: "partial"`, empty arrays for unmeasured sides, and `omittedCriteria: [{criterionId, reason}]` for current criteria deliberately not assessed. Leave `partialChoice` out. The server constructs a saved fixed card naming these exact limits: Continue diagnosis / Begin teaching with these limits / Pause here. This is separate from source-gap general-practice consent; an ordinary ask cannot authorize it.

Continue diagnosis keeps probing open. Pause here saves the choice without a conclusion or teacher handoff and does not start another tutor run; wait for the learner to resume. After an exact saved Begin teaching answer, call `probe_done` now with `kind: "partial"` and the same completion; omit `partialChoice`. The server resolves the latest fixed card\'s approval, so no handle needs retyping. Keep the same brief, target revision, strand names/criterion mapping, missing bounds and omitted criteria/reasons. Assessment wording may change without another card; every cited answer still needs valid saved evidence. A newer pending card blocks finishing; Continue or Pause keeps the probe open. Changed limits, a replaced brief or reopened target require a new choice. The server adds the exact limits to the learner-facing assessment. Unmeasured does not mean mastered; never claim an omitted or superseded criterion was held or outside the goal without an explicit learner-approved goal change.

Wait for any pending question to resolve before either conclusion. Never mix conclusion or the finish choice with `probe_prepare`; wait for the preparation result, then use the new current brief/revision. On a successful conclusion only, say the closing sentence and end the prober turn; the durable handoff still starts the fresh teacher after settlement.
