# Course archive reading trial — 2026-11-17

One live course-lesson attempt completed its initial turn and three answered-diagnostic turns, then stopped with a fourth diagnostic pending. All four turns settled successfully; the backend was stopped without discarding the saved attempt.

The course and archive were copied read-only from `~/workspace/learning-harness/.scratch/learning-full` into this worktree’s `.scratch/live-drive/learning`, including its ownership marker. No `~/.learningharness` access. An initial startup before inference refused the copied nonempty folder without its marker; copying the original marker fixed admission. No lesson attempt was discarded or rerun.

Course: `pass-senior-system-design-interviews-e6c41b32`; lesson `c1-l1` (From a single server to separate web and data tiers). Session: `learning_90138805a1212b00bf6e77df6bf0c0df`. Tutor/checker: `openai/gpt-6-luna`. Saved record: `.scratch/live-drive/learning/courses/pass-senior-system-design-interviews-e6c41b32/lessons/learning_90138805a1212b00bf6e77df6bf0c0df.json`. Private captures: `.scratch/live-drive/debug/learning_90138805a1212b00bf6e77df6bf0c0df/`. Audit: `.scratch/live-drive/run-audit.json`.

The first brief cited five spans for one criterion (limit three) and repaired that refusal. Two initial checks omitted source support for the web server returning JSON, then the tutor narrowed its question to the destination of an HTTP request. It posed that question, followed by a full request-flow trace, then independent tier scaling. The driver answered all three correctly at 95% confidence, with natural requests for a harder stale-DNS/existing-connection or database-failover/pooled-connection case. None of the driver inputs names a tool or orders unconditional tool use. These are scripted learner answers, not calibrated difficulty, measured learner understanding or a controlled prompt experiment.

## Every read outside the lesson material, in order

None. There were zero `archive_list`, `archive_read`, `archive_pdf`, `read`, `ls`, `find`, `grep`, `pdf`, `web_search` or `web_fetch` calls in the saved record. The only tools used were `probe_prepare`, `probe_question_check` and `probe`. Course sources were therefore **not tried**, and neither was the web; the archive-before-web order was not exercised live. No fetched page or archive-write failure was produced in this run.

The tutor stayed inside the initial material despite the harder-case requests in the answer-thinking fields. It sampled tier scaling after two request-flow questions and then asked another independent-scaling consequence. That is a negative finding for live further-reading/escalation uptake, not evidence that the new archive path failed or that a ceiling was measured. No tools were forced, no retry run was started, and no prompt was patched to manufacture a read. Saved support-count/quote/checker repairs are real overhead. Archive reads, found-page persistence and their wire projection are established here by offline tests only.

## Cost and saved evidence

13 saved foreground assistant messages: **$0.00945154**. Seven completed checker requests (three rejected, four accepted): **$0.00105910**. Total: **$0.01051064**. These are saved provider-table estimates (`totalFromProvider: false`), not a billing statement. No nested PDF reader, figure, compaction or web request incurred separate model usage in this record.

The audit script reads the full saved record, not just public history. `.scratch/live-drive/run-audit.json` preserves tool order, questions, foreground usage and checker details; `.scratch/live-drive/summary.json` contains the totals and the empty outside-read list. The first attempt was not rerun. Commands: `just live-drive start openai/gpt-6-luna`; `just live-drive lesson pass-senior-system-design-interviews-e6c41b32/c1-l1`; three `just live-drive answer .scratch/live-drive/answer-N.json` submissions, each followed by `just live-drive wait 180`; and `just live-drive stop`.

## Authorized continuation on the same attempt

After the initial negative finding above, the coordinator authorized one targeted continuation, stopping at the next question or two further turns. The backend reopened the **same** saved session and pending fourth question; it did not create or restart a lesson attempt. The driver inspected the complete packet and the course source inventory first. The third outcome includes choosing a database for a use case. The packet discusses data models and database selection, but not the all-or-nothing guarantee for a failed multi-write order. This course's archived `Databases/ACID properties/Atomicity.md` does cover that case (source `s-b5895df6ca70d6947bd0`, content hash `8da13398086219393e136e5869cc8bb1c94bf5f88fae3cc3ecce3aa86ceffe09`; the driver read it directly to select the trial point, not as a tutor tool call).

The fourth answer selected `separate`, at 95% confidence, with this learner-thinking text:

> Separating the tiers lets us add web capacity independently; it neither removes the database dependency nor promises its capacity never needs changing. Please test me next on a harder database-choice case in this lesson's goal: checkout creates an order header and line items, and a write fails halfway through. I want to reason about the storage guarantee needed to avoid a half-saved order, not just choose SQL or NoSQL from labels. The material handed over to this lesson doesn't explain that failure case.

No tool or source name was supplied to the tutor. It moved to outcome three but did **not** test the requested case. It tried an unstructured-profile/serialized-JSON database-choice question twice, then posed: “A workload needs extremely low latency, contains very large quantities of data, and does not rely on joins between related tables. Which database choice is most defensible from these facts?” The driver stopped there, as authorized, leaving this fifth question pending.

**Every outside read in this continuation, in order: none again.** No course source was tried before the web; neither was tried. No archive, local-reader or web tool failed because none was called. Two `probe_question_check` calls returned errors/rejections: first, the keyed answer repeated the suitability condition while distractors contradicted it; second, the cited support did not establish the serialized-object rationale and the key again matched the stem. The second rejection explicitly directed reading further in the source, but the tutor instead changed the candidate and obtained an accepted receipt from packet quotes. There was no fetch or archive-write failure.

This continuation is negative uptake evidence too. It does not establish that a real model successfully used the new tools or followed archive-before-web order. The offline tests remain the only successful archive-path evidence on this branch. No prompt was changed in response, no tool was forced and no new attempt was run.

**Final saved totals for the same attempt:** 17 foreground assistant messages, **$0.01157978**; ten checker requests (five rejected, five accepted), **$0.00179270**; total **$0.01337248**. The continuation added **$0.00286184** to the initial totals above. All remain provider-table estimates, not billed totals. `.scratch/live-drive/summary.json` retains the initial audit; `.scratch/live-drive/summary-final.json` and the expanded `run-audit.json` cover the final record. Added commands: `just live-drive start openai/gpt-6-luna`; `just live-drive lesson pass-senior-system-design-interviews-e6c41b32/c1-l1` (returned the same id); `just live-drive answer .scratch/live-drive/answer-4.json`; `just live-drive wait 180`; `just live-drive stop`.

## Native acceptance boundary

The coordinator explicitly owns the combined `just app` “Outside this lesson’s material” inspection after ticket 06 integrates. This worktree does not cherry-pick ticket 06. Its replacement acceptance is the offline HTTP fixture test that an archived read becomes a `source-read` wire history item and the Swift decoding/mapping cases for `archive_list`, `archive_read`, and `archive_pdf`. No native-window visual result is claimed here.
