# Course trial measurements: first five lessons

Read-only support for the owner's first-five-lesson check in Slice 3 (ticket
[16](curriculum-builder/tickets/16-how-the-build-is-split-into-slices.md),
answer 6; plan B7). It reports time and question counts from saved course
attempts. It does not decide whether a lesson was too long or whether the
evidence supports a result; the owner does, in the private worksheet.

## What the report counts

The unit is a **distinct question occurrence**. The saved question identity is
the assistant entry plus the tool-call ordinal, so opening the record again or
re-posing a missing final card does not make a second occurrence.

| Count | Meaning |
| --- | --- |
| **Graded asked** | Probe (choice) and recall (own-words) checks presented to the learner. Pending and answered both count. A refused card was never shown and is reported separately as rejected. |
| **Prediction** | A teaching prompt tagged predict. It can be answered but never contributes score. |
| **Clarification/decision** | Ask cards, including the fixed finish-choice card. Not a graded check. |
| **Graded answered** | A graded check with a saved answer, whether or not the answer is eligible. |
| **Eligible** | Answers saved **in this attempt** that the scorer can count: unaided, at the lesson's standard, nonblank, not skipped/don't-know, not a prediction, not hinted or below standard, and with a usable correctness verdict. Incorrect eligible answers count too; they lower the score. |
| **Current five-answer window** | The last five eligible answers for each outcome, the portion the score actually uses. A sealed retake may inherit answers from earlier attempts in the same chain. It is shown separately and is **not** a total eligible count. |
| **Excluded** | Answered graded checks that do not count, by the scorer's reason (hinted, below-standard, judgment-missing, unresolved, etc.). |
| **Missing answer evidence** | A graded answer with no saved course-evidence row. This is a data problem in a scored attempt, not a wrong answer. |

The phase split is **probe** before the teaching handoff and **teach** after it;
a question that cannot be placed is reported as unknown. A question count alone
does not judge difficulty.

## What the report says about time

The script never treats a saved timestamp as attention. It reports four
separate quantities and an optional owner figure.

| Quantity | Meaning |
| --- | --- |
| **Elapsed** | First saved event to the sealed finish (or the last saved event for an open/interrupted attempt). Wall-clock span, including everything below. |
| **Nearby saved-event intervals** | Sum of gaps of at most the cutoff (default 5 minutes) that are outside a saved assistant response interval. This is a record-keeping heuristic, not learner attention or study time. |
| **Saved model response** | Sum of saved assistant response durations. This is waiting time for the tutor, not study time. |
| **Unobserved gaps** | Gaps longer than the cutoff outside a saved response interval. The record does not say whether the learner paused, left, or was reading; the report calls them unobserved. |
| **Owner-stated minutes** | An optional figure the learner supplies. It is displayed beside the record-derived values and never replaces them. |

Missing timestamps or assistant durations are counted and shown. The script does
not fill them in; the duration fields can be `unknown` or marked incomplete.
An interrupted attempt is labelled `interrupted`; an attempt with no saved finish
is `open`, never `done`.

## Command

Run from the repository after `pnpm install --frozen-lockfile` (or the normal
`just` setup):

```sh
mise exec -- node scripts/course-trial-measurements.ts \
  --learning /path/to/learning \
  --attempt COURSE/LESSON/SESSION \
  --attempt COURSE/LESSON/SESSION \
  --attempt COURSE/LESSON/SESSION \
  --attempt COURSE/LESSON/SESSION \
  --attempt COURSE/LESSON/SESSION
```

- `--learning` is required and has no default. Use the folder the app wrote,
  such as the owner's `~/.learningharness` only when the owner explicitly runs
  it. The script does not search the home folder or list courses.
- `--attempt` is required and names one saved attempt exactly. Supply the
  cases you want measured; there is no automatic first-five selection. The
  course/lesson/session IDs are in the lesson detail and the saved attempt
  list. Do not guess them.
- `--owner-minutes INDEX=MINUTES` adds the learner's own timing to the attempt
  at that 1-based `--attempt` position. It is optional and is never used to
  fill a missing record value.
- `--idle-minutes MINUTES` changes the nearby-gap cutoff from 5. It changes only
  how the report groups gaps; it does not turn them into attention.
- `--json` prints the same sanitized values as JSON.

The command prints Markdown by default. It does not write a file, so redirect
the output to a private location if you want to keep it:

```sh
... > .scratch/slice-3/first-five-report.md
```

Copy [the worksheet template](course-trial-worksheet.md) to
`.scratch/slice-3/first-five-worksheet.md` before filling it. A filled
worksheet contains the owner's timing and judgments; do not commit it.

## Safety and recovery

- The script opens the store with its supported reader. The lease is a
  transient exclusive read lease; it does not write, repair, migrate or adopt a
  record. Close the app/backend first; a second process holding the folder is
  refused rather than shared.
- It reads each named lesson's saved chain before the named attempt. That
  validates ownership and refuses while a course removal/reset journal is
  pending. Direct store open does not recover such a journal; recover through
  the app's normal backend restart, then rerun. The script never uses
  `Sessions.start` and never replays a destructive transaction. This refusal
  belongs to the reset/delete lane's chain read; on a build without that lane,
  do not run while a reset/delete is pending.
- It reads only the explicit course/lesson/session triples. It does not open a
  tutor turn, call a model, grade anything, read a transcript into the report,
  or send telemetry.
- If the report has **Problems** or **Unread attempts**, stop. Do not fill in
  the owner judgment around a broken or inconsistent record; return the report
  and the exact names to the coordinator.

## Checks the script makes

- Every distinct question occurrence is counted once even if the record is
  opened again or the same attempt is supplied twice.
- Graded asked equals graded answered plus graded pending; eligible never
  exceeds answered; the this-attempt window never exceeds eligible.
- For an open attempt, each outcome's five-answer window must match the last
  five eligible saved answers. For a sealed attempt, every window row attributed
  to this attempt must match a saved eligible answer; inherited rows are left
  to the chain.
- The duration parts must add up to elapsed; missing timestamps and durations
  are reported, not hidden.
- A duplicate session supplied with a different course/lesson owner is a
  problem; a duplicate session supplied twice is read once.

## What the owner supplies and judges

The owner supplies the five course/lesson/session triples, optionally their own
minutes, and the two judgments the report cannot make:

1. **Was the lesson too long?** Use elapsed and the nearby/model/unobserved
   split together with the question counts. If yes, ticket 16's order is first
   fewer outcomes per lesson, then the copied score numbers. Do not change the
   scoring from this report.
2. **Does the shown evidence support the result?** Open the lesson evidence in
   the app; the report deliberately does not include question text, keys,
   responses or reasoning.

A report of five attempts is not a five-lesson acceptance, not a mastery claim,
and not evidence that the lesson was well calibrated.

## Limits

- The time values are record-derived. A long closed-app gap, a missing duration
  and a reading pause look different only to the extent the record saved them.
- A sealed retake's window can include earlier attempts; the report separates
  this-attempt window rows but cannot reconstruct a missing predecessor.
- The report does not compare models, versions or lesson designs. It is one
  snapshot for the owner's judgment.
- The offline tests use synthetic saved attempts, including a long gap, an
  interrupted attempt, missing timestamps and duplicate supplies. They do not
  establish live learner behaviour, tutor quality or app latency.
