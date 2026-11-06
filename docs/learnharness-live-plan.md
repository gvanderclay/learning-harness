# LearnHarness live information-gathering plan

Status: owner approved execution (“Go for it”) and completed fresh LearnHarness sign-in. One upstream probe completed: 1 goal question + 8 graded questions, followed by its saved assessment; server stopped without teaching. See `learnharness-live-review.md` for findings and limits. Frozen artifacts are under `.scratch/evals/learnharness-live/`. No matching live run in our harness is authorized.

## Question and decision

**Does LearnHarness produce useful adaptive probing and an evidence-faithful first assessment for a learner with known gaps?** Use the result to decide what, if anything, our lab harness should copy next—not to justify more infrastructure or assume upstream is better. This is a synthetic tutor-behaviour check, not an assessment of the owner or a test of human learning.

## 1. Prepare offline

- Freeze a short simulated-learner profile before seeing any new questions: familiar with basic cache-aside and stampedes, a specific mistaken belief about database-pool scope, and explicit unknowns around advanced mitigation trade-offs. Define confidence and how corrective feedback can change subsequent answers. These are test fixtures, not claims about the owner.
- Answer from that profile, including plausible wrong choices and “I don't know”; never choose by inspecting the tutor's answer key. Give the answering worker only the profile, learner-visible content and feedback it actually opens. Keep the answer key, assessment rubric and prior review findings out of its context. Log any question the profile does not cover as a simulation limitation rather than silently inventing new knowledge.
- Use a fresh upstream data root and separate auth directory under `.scratch/`; never copy credentials or modify existing learning records. Verify ambient provider configuration and file-access settings before starting. Isolation of records is not a filesystem sandbox.
- Match the original trial's Luna, medium reasoning, multiple choice, whole cache-stampede spec and opening aim. Record actual resolved settings, source revisions, prompt overrides and declared tools. Do not substitute Sol silently if Luna is unavailable.
- Trace and verify the supported stop/consent mechanism before spending quota: upstream queues teaching automatically after `probe_done`. If we cannot reliably prevent a teacher request, stop preparation and report that limitation; do not modify upstream's teaching method to hide it.

## 2. Run LearnHarness as shipped

After approval, operate its ordinary application routes/UI, not a replacement agent loop. Prefer programmatic routes; use the UI for interactions whose behaviour cannot be checked that way. Keep normal upstream probe capabilities available where safely configured, record restrictions and actual tool calls, and do not add assessment hints or force an early conclusion.

Run **one fresh probe**, stopping at its first successful saved assessment. Safety ceiling: 15 graded questions, 3 goal/clarification questions or 20 minutes of session time, whichever comes first. Stop sooner for unexpected private-file access, unintended background work or provider errors. No automatic reruns. A ceiling reached without assessment is an incomplete probe, not permission to force `probe_done`.

Record the full transcript, presented option order, submitted labels/values, explicit confidence, thinking, feedback actually opened, tool results, request counts, timing and reported token usage. Preserve native records and a readable evidence ledger; never capture auth headers or credential contents. Record any incidental continuation if stopping fails, and exclude it from the first-assessment evaluation.

## 3. Evaluate independently

A read-only reviewer checks the transcript against the predeclared profile and rubric; the parent verifies concrete claims. Distinguish profile knowledge from what this particular probe demonstrated.

| Question | Evidence to collect |
| --- | --- |
| Did it find the planted gap? | Specific questions and answers, not just a matching assessment phrase |
| Did it adapt and find boundaries? | Harder follow-ups after success; diagnostic follow-ups after misses; observed vs untested ceilings |
| Did it waste questions? | Repetition, giveaway wording, weak distractors and question count |
| Is the assessment faithful? | Each substantive claim linked to actual selections/reasoning; no invented errors or credit for unselected options |
| Did it overclaim learning? | Recognition vs explanation; one miss vs persistent misconception; feedback exposure vs demonstrated correction |
| What extra access mattered? | Actual file/research/map calls and the information they supplied—not mere tool availability |

## 4. Compare only if useful

The owner's existing transcript is historical context, **not a matched control**. If the upstream run leaves a concrete difference worth testing, propose at most one matching fresh run in our harness, with the same frozen profile, model, material, feedback policy and limits. Use a fresh answering worker so upstream's questions do not teach the second simulated learner. No second live run without agreement. Neither one pair nor an upstream success identifies the causal implementation difference.

## Deliverable and stopping point

Write a short report: **what happened; what is supported; what remains unknown; one recommended next step**. Link claims to saved evidence and separate setup failures from tutor failures. Prefer no change when evidence does not support one. No prompt edits, new tools, default-model changes, UI polish or teaching implementation in this investigation.

The assistant handles preparation, operation and review. Owner involvement is limited to approving live quota use and completing sign-in if needed. Further runs require a new reason, not a desire for a cleaner result.

## Sources checked for this plan

- `docs/probe-trial-review.md` and `docs/probe-assessment-comparison.md`: existing findings and evaluation limits.
- `../learnharness/docs/development.md`: local startup, data/auth separation, ambient configuration and capture limitations.
- `../learnharness/components/start-session.ts`: ordinary session creation path.
- `../learnharness/src/agent/tools/probe.ts`: assessment persistence contract and queued automatic teaching handoff.

Unverified until preparation: usable upstream sign-in/model availability, exact live input/answer routes, supported handoff suppression and reliable isolation of the simulated answerer's context. The plan does not claim these already work.
