# Course-lesson attempt trial — 2026-11-17

Two lessons from a copy of the built course, one per milestone, were opened through the new HTTP endpoint with `just live-drive lesson COURSE/LESSON`. Source course and archive came from the coordinator’s scratch build; the trial used only `.scratch/live-drive/learning`, never `~/.learningharness`. Each run stopped with its first graded question pending. This is preparation, source-support and first-question plumbing evidence, not evidence of calibrated difficulty, completed learning or mastery.

## Transcription fault and repair

The first milestone’s initial turn saved three refused briefs, a premature refused question check, and an unfinished fourth brief when aborted. The model had reflowed paragraph breaks in archived PDF text. The audit `.scratch/live-drive/quote-mismatches.json` identifies whitespace at the first divergence in all four criteria (80/93/91/89 matching characters). The same turn falsely asked the learner for a folder grant; the copied packet already contained the material.

The same saved attempt was reopened, not replaced, after reusing the PDF reader’s whitespace-only normalization for lesson evidence. The resumed turn had one refused brief for an actual omission after 238 matching characters, then accepted the exact four outcomes. A short escaped divergence diagnostic let it repair in that turn. The second milestone had one refusal at an inserted PDF page marker after 188 matching characters, then repaired and accepted its five outcomes. Numbers, case, punctuation, negation and page markers still must match; typed-goal/web quote checks are unchanged. These observations do not isolate a causal savings estimate.

## c1-l1 — From a single server to separate web and data tiers

Saved record: `.scratch/live-drive/learning/courses/pass-senior-system-design-interviews-e6c41b32/lessons/learning_90138805a1212b00bf6e77df6bf0c0df.json`

Session: `learning_90138805a1212b00bf6e77df6bf0c0df`. Model: `openai/gpt-6-luna`.

Goal: Explain how a request reaches a single-server system and how splitting tiers, choosing a database type and choosing a scaling direction prepare it to grow.

### Outcomes beside accepted criteria

| # | Lesson outcome (saved packet) | Accepted criterion ability |
|---|---|---|
| 1 | Trace the request flow in a single-server setup from the DNS lookup to the HTML or JSON response returned by the web server. | Trace the request flow in a single-server setup from the DNS lookup to the HTML or JSON response returned by the web server. |
| 2 | Explain why separating the web tier from the data tier lets each be scaled independently. | Explain why separating the web tier from the data tier lets each be scaled independently. |
| 3 | Choose between a relational and a non-relational database for a given use case, using conditions such as super-low latency, unstructured data, serialization-only access and massive data volume. | Choose between a relational and a non-relational database for a given use case, using conditions such as super-low latency, unstructured data, serialization-only access and massive data volume. |
| 4 | Compare vertical and horizontal scaling, naming the hard limit and the lack of failover and redundancy that come with vertical scaling. | Compare vertical and horizontal scaling, naming the hard limit and the lack of failover and redundancy that come with vertical scaling. |

All abilities are byte-for-byte equal in the original order. Evidence is `kind: lesson` and needs no allowed folder.

### All tool calls through the first graded question

1. `probe_prepare` — refused (`turn:course-attempt-start:1`).
2. `probe_question_check` — refused (`turn:course-attempt-start:3`).
3. `probe_prepare` — refused (`turn:course-attempt-start:5`).
4. `session_state` — accepted (`turn:course-attempt-start:7`).
5. `probe_prepare` — refused (`turn:course-attempt-start:9`).
6. `probe_prepare` — unfinished/aborted (`turn:course-attempt-start:13`).
7. `probe_prepare` — refused (`turn:206f8647-89bf-4173-8bf2-9ae2b724c543:1`).
8. `probe_prepare` — accepted (`turn:206f8647-89bf-4173-8bf2-9ae2b724c543:3`).
9. `probe_question_check` — refused (`turn:206f8647-89bf-4173-8bf2-9ae2b724c543:5`).
10. `probe_question_check` — accepted (`turn:206f8647-89bf-4173-8bf2-9ae2b724c543:7`).
11. `probe` — posed/pending (`turn:206f8647-89bf-4173-8bf2-9ae2b724c543:9`).

There were no source-file, PDF-reader, search or web-fetch calls.

### Material and question support

- System Design/Resources/System Design Interview by Alex Xu.pdf — pages 5–9; 5066 characters; SHA-256 `f29a709db180d2a9fb7ed7c0bfbc495d881a8c24941a916179291208345db075`. Recomputed from saved packet text.
- System Design/Resources/Designing Data Intensive Applications by Martin Kleppmann.pdf — pages 39–45; 16972 characters; SHA-256 `45373312c30d79dd9c4d0eb68e8d0394a5f5ad745664e22ae753b8c487a1bd75`. Recomputed from saved packet text.
- System Design/Resources/Designing Data Intensive Applications by Martin Kleppmann.pdf — pages 49–61; 29048 characters; SHA-256 `b906ef137b756f7fc16d3c7b9867ba97d9dbe19a25662fc2d6b0767592f97ef0`. Recomputed from saved packet text.

Question: A client requests `api.example.com/users/12`. Which sequence describes the request flow in a single-server setup?

Its accepted check (`probe-receipt:turn:206f8647-89bf-4173-8bf2-9ae2b724c543:7:0`) cites criterion `request-flow` and copied lesson hash `f29a709db180d2a9fb7ed7c0bfbc495d881a8c24941a916179291208345db075`, with no canonical path.

Before that accepted check, one checker verdict rejected a DNS-only quote as insufficient for the full request flow. The next check used a longer supporting passage from the same immutable packet and passed. No question was shown on the refused check.

### Recorded usage

12 saved foreground messages: $0.01193570; 2 completed checker requests: $0.00025780; total $0.01219350. Prices are the saved provider-table estimates (`totalFromProvider: false`), not a billing statement. The first lesson includes its aborted initial turn and resumed turn.

## c1-l12 — Interview steps 3 and 4: deep dive, wrap-up and time management

Saved record: `.scratch/live-drive/learning/courses/pass-senior-system-design-interviews-e6c41b32/lessons/learning_c0013111d86b816f71258cea8a881991.json`

Session: `learning_c0013111d86b816f71258cea8a881991`. Model: `openai/gpt-6-luna`.

Goal: Lead a deep dive and wrap-up that follow the interviewer's focus within a 45-minute interview.

### Outcomes beside accepted criteria

| # | Lesson outcome (saved packet) | Accepted criterion ability |
|---|---|---|
| 1 | Prioritize which components to dive into together with the interviewer. | Prioritize which components to dive into together with the interviewer. |
| 2 | Recognise from the interviewer's hints whether the deep dive should stay on high-level design, turn to performance characteristics, bottlenecks and resource estimates as in a senior-candidate interview, or dig into component details. | Recognise from the interviewer's hints whether the deep dive should stay on high-level design, turn to performance characteristics, bottlenecks and resource estimates as in a senior-candidate interview, or dig into component details. |
| 3 | Avoid spending time on details that do not show the ability to design a scalable system. | Avoid spending time on details that do not show the ability to design a scalable system. |
| 4 | Close an interview by identifying bottlenecks and improvements, recapping the design, and covering error cases, operations and the next scale curve. | Close an interview by identifying bottlenecks and improvements, recapping the design, and covering error cases, operations and the next scale curve. |
| 5 | Allocate time across the four steps of a 45-minute interview. | Allocate time across the four steps of a 45-minute interview. |

All abilities are byte-for-byte equal in the original order. Evidence is `kind: lesson` and needs no allowed folder.

### All tool calls through the first graded question

1. `probe_prepare` — refused (`turn:course-attempt-start:1`).
2. `probe_prepare` — accepted (`turn:course-attempt-start:3`).
3. `probe_question_check` — accepted (`turn:course-attempt-start:5`).
4. `probe` — posed/pending (`turn:course-attempt-start:7`).

There were no source-file, PDF-reader, search or web-fetch calls.

### Material and question support

- System Design/Resources/System Design Interview by Alex Xu.pdf — pages 46–50; 5197 characters; SHA-256 `3418fc03f11525d0c9acd92a0db9ab69be2513f78295cbc1e77d916b5cd5fd2d`. Recomputed from saved packet text.

Question: You have agreed on the product scope and sketched a high-level design. The interviewer says, “The overall direction looks good; let’s focus on how it behaves under peak load.” Which next move best prioritizes the deep dive?

Its accepted check (`probe-receipt:turn:course-attempt-start:5:0`) cites criterion `prioritize` and copied lesson hash `3418fc03f11525d0c9acd92a0db9ab69be2513f78295cbc1e77d916b5cd5fd2d`, with no canonical path.

### Recorded usage

4 saved foreground messages: $0.00349462; 1 completed checker requests: $0.00010610; total $0.00360072. Prices are the saved provider-table estimates (`totalFromProvider: false`), not a billing statement.

## Scope of verification

Both first-question receipts have only copied lesson material in their evidence manifests, and every saved material hash recomputed correctly. All accepted outcomes match the immutable packets. The records and private captures remain under `.scratch/live-drive`; the machine-readable audit is `.scratch/live-drive/attempt-audit.json`. No answers were submitted in this trial, and later teaching, full-bracket probing, practice and Review were not live-driven. Those remain covered only by applicable offline sibling tests, not this trial.

## First-five measurements

The read-only runbook for the owner's later first-five time and question check
is [Course trial measurements](course-trial-measurements.md), with a private
[worksheet](course-trial-worksheet.md). That report is not part of this trial
and no five-lesson result is claimed here.
