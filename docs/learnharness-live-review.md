# LearnHarness: first synthetic live probe

Status: live run and independent read-only review completed; both judged it **mixed**. This is exploratory evidence, not a matched comparison or tutor-quality acceptance.

## Result

**Mixed: useful adaptation, but not a precise map of the simulated learner.** LearnHarness completed the probe, found explicit unknowns and qualified feedback-assisted answers. It did not directly test the planted belief that a database pool caps all concurrent HTTP requests, including cache hits. Some assessment wording also treats supplied lab material as a knowledge floor.

There is no evidence here for adding upstream's extra tools as an assessment fix. Its only extra tool call was `list_sessions`, which returned an empty map. No production prompts, defaults or tools were changed; no second live probe was run.

## Run and safeguards

- Upstream revision `713377f366771e3e4730e6acd1bc290e0ebc6d6e`; ChatGPT `gpt-6-luna`, medium reasoning, multiple choice.
- Fresh session `chat_mw4feq1h_9ed5f1be`, isolated data and separately signed-in credentials under `.scratch/evals/learnharness-live/`.
- Whole cache-stampede spec supplied, including historical Predictions and Results, plus a synthetic conceptual aim. This was not the historical owner's exact opener or knowledge profile.
- A separate answering worker received a frozen profile, learner-visible questions and post-submission feedback only. No answer key, assessment or review rubric. Thinking and confidence were intentionally supplied; every graded explanation was exposed to the worker, with final feedback delivered after the probe ended.
- Native HTTP application routes and existing question shuffling/grading functions used; no replacement agent loop and no rendered-UI evaluation. Filesystem access restricted to the copied material. Graph empty; Cheap/Vision unconfigured, so specialist capabilities were limited. Background consent OFF blocked automatic teaching; no chat UI mounted or subsequent Continue sent. Server stopped afterward; port 3001 no longer listening.
- Development runtime was installed Node 24.22.0; upstream documentation specifies Node 26 for CI/releases. This successful run does not establish broader compatibility.

## What happened

Question numbers include the initial goal question.

| Question | Response | Diagnostic significance |
| --- | --- | --- |
| Q1: conceptual goal | Single-lab concepts, no implementation | Goal established |
| Q2: expiry causes concurrent misses | Correct, confidence 90, short reasoning | Supports qualitative stampede mechanism |
| Q3: 200 requests/s × 50 ms | I don't know | Genuine difficulty increase after Q2; synthetic arithmetic limit |
| Q4: healthy database, unavailable Redis | Correct, confidence 70 | Recognizes fault-tolerant fallback |
| Q5: outage load vs 10-connection pool | Correct, confidence 70 | Recognizes possible queueing/errors; does not test cache-hit concurrency scope |
| Q6: compare three mitigations | I don't know; explains which mechanisms are unknown | Exposes a planned knowledge gap |
| Q7: identify stale-while-revalidate | Correct after Q6 explanation | Immediate recognition of supplied definition |
| Q8: identify TTL-jitter effect | Correct after Q6/Q7 explanations | More recognition of recently supplied material |
| Q9: infer improvement from one recorded run | I don't know, with partial comparison insight in thinking | Ambiguous evidence; no follow-up before assessment |

Totals: **1 goal + 8 graded questions**, 5 correct selections, 3 “I don't know,” no wrong selections. Ten application turns and 12 saved assistant responses; about **5m33s**, including operator/worker pauses. Summed provider-reported response durations were 66.8s, not end-to-end latency. No failed responses or reruns.

Reported tokens: 29,859 input, 2,362 output, 73,216 cache-read; 105,437 total. These are provider accounting, not a monetary bill or a comparison with our earlier run.

## Assessment review: parent findings

**Supported:** Q2 supplies both the correct selection and a short explanation of the overlap window. Calling this a qualitative explanation is better supported than in the owner's original reasoning-free trial. The assessment accurately records the quantitative refusal and the initial mitigation-comparison gap. It explicitly says subsequent mitigation answers “may reflect recognition from the explanation rather than independently stable knowledge.” No invented wrong selection like the original outage finding appears.

**Incomplete diagnosis:** Q5 asks whether database fallback can saturate a pool, not whether cache-hit HTTP requests consume that pool. A learner can select its correct answer while retaining the planted false concurrency model. The worker's post-run debrief says it did retain that belief. This does not mean the tutor could read a hidden profile; it means this question did not discriminate between those models. The assessment's “pool size limits concurrency” wording does not resolve the ambiguity.

**Not fully bracketed:** the tutor escalated once, Q2 → Q3. It did not establish an observed outage/fallback ceiling or test mitigation decision trade-offs after the definition checks. Acknowledging “not probed” is honest but is not the complete per-strand bracketing the doctrine asks for.

**Evidence categories blurred:** the measurement strand's floor is having supplied numerical results and a prediction in the lab spec, not demonstrated interpretation. Calling those Results “cache-load” is itself unestablished: that section does not identify the run configuration. The recovery discussion also draws on written uncertainty in that supplied artifact rather than a new diagnostic answer. Those facts may be discussed as context, but should not stand in for current knowledge evidence.

**Ambiguous refusal:** Q9's thinking says it cannot judge improvement “without a comparison run,” close to the correct distinction, despite choosing “I don't know.” Treating that as an established conceptual gap without clarification is too strong; it is also a defect in this synthetic learner's response.

## Limits and next decision

The profile was deliberately conservative: the worker treated rate-times-gap arithmetic and benchmark methodology as outside its knowledge. Its optional thinking, deliberate confidence and deterministic feedback adoption differ from the owner's first run. These choices affect questioning and assessment. Recognition after feedback is not human learning or retention. One run cannot rank systems or identify a causal implementation difference.

**Recommendation: keep the harness unchanged and stop the upstream investigation here; do not copy extra capabilities as a fix.** Record pool scope as untested and measurement competence as unestablished, rather than promoting either into a knowledge floor. The observed actionable issue remains evidence grounding: distinguish demonstrated answers, feedback-assisted recognition, supplied artifacts and untested boundaries. Any later proposed change in our harness still needs a bounded check; this run does not prove a particular prompt edit works. A matched live run in ours remains optional and requires a separate concrete reason and approval, not an automatic next evaluation.

## Evidence and verification

Local, untracked artifacts under `.scratch/evals/learnharness-live/`: frozen `learner-profile.md`, `rubric.md`, `manifest.json`; `opening.txt`; `answers/`; native `snapshots/turn-00.json` through `turn-09.json`; SSE `streams/`; `assessment.json`; `evidence-ledger.json`; `verification.json`; answering-worker debrief in `learner-final-state.json` (parent-condensed).

Executed offline verification passed: submitted answers match native saved results; option shuffle, values, displayed indices and grades agree; all responses are Luna/medium; exactly one successful assessment; no failed responses or unexpected tool names. Declared prompts/tools are source reconstruction, not captured outgoing HTTP payloads.

The owner's original session remains byte-identical: SHA-256 `b5fd9221636047f04e65635e816a966975ff3c35dfb2fc1368916f51d1c25265`. Upstream tracked working tree remains clean. App code was unchanged. `just fmt` made no changes and the full offline `just check` passed (exit 0), including faux generated-client integration; this is regression verification, not proof of tutor quality or a GUI check. Xcode emitted an out-of-date CoreSimulator warning but the macOS build/check completed. Scratch credentials are private and were neither copied from another app nor committed.

Background-stop source review: independent worker `f391eb7c-bc4e-450c-b660-ad1cc2cbe986`. Independent final-review worker: `266eb2ae-6eca-456b-8a28-d568198ed806`. Its verdict was **mixed, completed**: useful adaptation and careful feedback attribution, but planted pool scope not elicited; pool-concurrency and measurement-floor claims exceed demonstrated evidence. It also flagged weak distractors, a leading fallback stem and imperfect synthetic-profile control in Q3/Q9. No incorrect answer keys or option mapping defects were found.
