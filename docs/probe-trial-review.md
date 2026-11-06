# First real probe: transcript review

Status: operational trial completed; tutor-quality acceptance **not established**. Reviewed by the main agent and an independent read-only Sol worker. No saved session was changed.

## Evidence

- Local session: `~/workspace/legacy-labs/cache-stampede/sessions/54493bf181611e752fce4ea0c8ced914.json`.
- Persisted provider/model: `openai / gpt-6-luna`; persisted thinking level: `medium`.
- 10 questions: 1 ungraded goal question, 9 graded multiple-choice questions.
- 8 graded answers correct, 1 incorrect; none skipped or answered “I don't know.”
- All confidence values are 50, the UI default; no learner reasoning was submitted. The record cannot distinguish leaving the default untouched from choosing 50 deliberately.
- 11 application turns, 12 assistant responses including assessment and closing; about 5m46s from opening message to completion.
- Owner: the app is mostly functional; a future UI polish pass is wanted. The owner did not yet judge the tutor's usefulness.

Question numbers below include the initial goal question.

## Conclusion

The app completed a real probe and saved its assessment. The question count met the “about 15 or fewer” criterion. The transcript does **not** demonstrate precise knowledge boundaries, and one assessment finding directly contradicts the learner's answer. Do not use this assessment uncritically as the basis for teaching.

## Findings

### 1. Invented outage misconception

Q5 asks whether a 50 ms fallback database read increases latency relative to a cache hit. The saved answer selects “Latency is generally higher…” (value `a`), with `correct: true`. The stored model-facing tool-result text contains the same correct label and grade.

Yet the model's `probe_done` arguments say the learner “incorrectly selected that a 50 ms database wait makes latency lower and that catching errors removes waiting.” Those are both unselected distractors from a single-select question. The summary repeats this as an outage-latency misconception.

This is present in the assistant's assessment arguments, not introduced solely by rendering. The assessment's outage claim is unsupported by this probe. Request-path investigation is separate; the persisted record is not a capture of the actual provider request.

### 2. Most ceilings were never tested

The tutor did not ask harder questions until a miss or unknown on cache-aside, stampede, defense choices or outage behavior. The assessment acknowledges “has not been probed” and “no evidence yet,” which is preferable to inventing certainty, but untested topics are not demonstrated ceilings.

The active doctrine asks for floors and ceilings per strand. This run is closer to a short recognition quiz than that calibrated map.

### 3. Some useful adaptation, some low-value repetition

- Q1 establishes that the learner wants to check the concepts from this lab. Continuing without another clarification is reasonable; lab fit is plausible but not explicitly concluded.
- Q2–Q3 test the stampede and single-flight mechanisms. Relevant, but several distractors are weak.
- Q4–Q5 both ask about outage/fallback latency. Q5 largely repeats Q4 and its explanation, with an implausible distractor claiming a database wait makes requests finish sooner.
- Q6 identifies the one actual wrong selection: treating ten database connections as a cap on all concurrent application requests, including cache hits.
- Q7 narrows that issue, but “returns without querying Postgres” nearly supplies its answer.
- Q8 applies the saturation question to the actual recorded baseline metrics; useful, but follows corrective feedback on the same distinction.
- Q9 checks the hit-rate definition instead of increasing difficulty.
- Q10 names three defenses, but knowing the already-tested single-flight definition can eliminate both wrong options without independently knowing the other defenses.

No clearly incorrect answer key was found under the stated assumptions.

### 4. Recognition is not explanation or stable mastery

“Correctly explains” in the stampede assessment overstates a multiple-choice selection with no written reasoning. “Selected the correct mechanism” is what the record demonstrates.

Q6's miss is a useful reason to investigate pool scope, not proof of a durable misconception. Q7/Q8 were correct after corrective feedback became available. Whether the learner opened that feedback is not recorded; those answers cannot establish prior mastery.

## What worked

- Questions stayed relevant to the lab and used the learner's recorded measurements.
- Q6 → Q7 → Q8 responded to the actual miss.
- The assessment acknowledged some untested areas.
- One successful `probe_done` was followed by a closing sentence and no teacher request. The future-handoff marker saved in the record is not an executed teaching turn.
- The stored grade for the outage question is correct despite the assessment's false narrative.

## Deferred UI feedback

1. Show correct/incorrect without expanding **Why**; the explanation can remain expandable.
2. A later overall polish pass; no specific visual redesign has been chosen.

## Answer-path investigation

A separate read-only Sol investigation found no demonstrated answer-mapping or serialization bug causing the false outage finding. The main agent then executed an offline reconstruction using the current production `agentMessages()` and installed Pi `convertResponsesMessages()`, with the saved history prefix immediately before assessment generation.

**Passed:** the provider input retains the selected “Latency is generally higher…” label and `correct: true`, paired to the correct call. Original tool-call options remain ordered `a,b,c`; the displayed options were `b,c,a`. The result's `index: 3` denotes the displayed option, not the original argument position. The original session bytes were checked unchanged.

Source paths: `packages/questions/src/index.ts` (`answer`, `compactForModel`), `packages/record/src/reduce.ts` (`planAnswer`), `packages/phases/src/index.ts` (`projectHistory`), `packages/session/src/request.ts` (`agentMessages`), and installed Pi `dist/api/openai-responses-shared.js`. Reproduction script (local, untracked): `.scratch/review/check-probe-projection.mjs`.

**Remaining ambiguity:** the compact result includes a display index and label but not the stable option value. No explicit display-index explanation was found by the independent reviewer in the active instructions. This might confuse a model, but the label and grade are correct, and misreading index 3 alone does not explain inventing selections of both wrong options. The reviewer also found this index-plus-label format in the local LearnHarness source; it is not evidence of a new mapping regression.

This verifies the current pure conversion path, not a captured historical HTTP request. No credentials, authentication calls, streaming or network requests were used. The false claim first appears in model-authored assessment arguments; its exact cause remains unproved. No mapping or prompt patch was made.

## Next work and limits

The already-approved entry/resume and recovery steps are now merged and offline-tested; this does not imply the tutor-quality milestone has passed. Their native visual behavior and real-provider recovery remain unverified. The original trial session remains unchanged as evidence.

The bounded answer-path investigation above found no demonstrated serialization fault. Do not patch one transcript with a hard-coded rule or infer that a stronger model automatically fixes it. Any later model comparison or revised tutor behavior needs a bounded evaluation, not another full probe imposed on the owner.

A transcript review cannot establish what the owner actually knows or whether the experience felt useful.

The owner subsequently authorized a four-request Luna/Sol assessment-only comparison. None repeated the invented outage finding; Sol's two outputs were more careful, but all four retained evidence overclaims. See `probe-assessment-comparison.md` for the protocol, blind findings and limits. No production prompt, default model or original session was changed.

A later authorized live LearnHarness trial used a frozen synthetic learner, not the owner: 1 goal question and 8 graded questions with Luna/medium. Parent and independent review judged it mixed: useful escalation and explicit feedback-recognition caveats, but the planted pool-scope belief was not elicited and some knowledge floors exceeded the evidence. See `learnharness-live-review.md`. This was not a matched comparison with our app, did not establish upstream superiority, and supports no automatic tool/prompt change or additional live run.
