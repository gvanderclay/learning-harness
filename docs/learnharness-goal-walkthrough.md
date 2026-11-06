# LearnHarness: owner-driven goal-first walkthrough

Status: walkthrough complete; server stopped. This is an observed reference flow with owner feedback, not a matched benchmark, full assessment audit or acceptance of all tutor behaviour.

## What we needed to learn

How LearnHarness goes from the learner's own goal into planning and teaching, then uses supplied reference material without replacing that goal with a fixed syllabus. The earlier synthetic trial only tested probing. No lab/spec was injected into this walkthrough and no simulated learner answered on the owner's behalf.

## Observed flow

Original session: `chat_mw4gcdtb_639b8a90`. Opening: “I want to do well at system design interviews as a senior software developer”. ChatGPT `gpt-6.1-sol`, medium; Luna configured for helpers. Fresh learning-data root, reusing only the separately signed-in scratch connection; normal automatic planning/background use enabled.

1. Asked what kind of interview preparation was needed; owner selected orientation first.
2. Asked about experience; owner described frontend experience with backend knowledge, more working within systems than building them.
3. Asked ten graded probe questions around one notification-system example and related capacity, overload, indexing and replica-consistency cases.
4. Saved a three-strand assessment. Its claims have not been independently audited here; do not treat them as established owner knowledge merely because the flow worked.
5. Proposed a 15-node dependency map and asked whether the approach fit. Owner selected **Accept the plan**.
6. Ran a complete prediction → teaching → check cycle about observable requirements, then continued into workload estimation.

Asked whether the proposed plan and first teaching step felt useful rather than generic/too basic, the owner answered: **“I think it did.”** This is tentative positive feedback on that part of the experience, not acceptance of the entire course, assessment accuracy, retention or reliability. There is no need to complete all 15 nodes to use this as a reference.

## Reference-material interaction

The owner cloned `../SDE-Interview-and-Prep-Roadmap/` and changed the native allowed-folder setting to its absolute path. At the first inspection, the setting was present but no source-file tools had been called. Permission alone had not loaded its contents into the lesson.

After the explicit request to read and compare:

- Original session made four successful `ls` and four successful `read` calls.
- Read all 1,900 README lines across two calls, all returned RESTfulArchitecture content, and lines 1–595 of the 627-line Microservices file. It did **not** continue that last file's truncation. Do not describe this as reading the whole repo or all of Microservices.md.
- Listed `System Design/Resources`, discovering two PDFs, but did not read them. `System Architecture` contained a placeholder rather than separate explanatory files.
- Proposed keeping the conceptual spine while introducing a simple end-to-end design earlier, practising interview communication throughout, and making APIs, transaction boundaries, caching, security and operational validation more explicit.
- Said to use the roadmap as a reference inventory rather than the learning sequence. These are the tutor's proposals; this review does not independently endorse every technical criticism of the source material.
- Asked **“Should I apply these changes to the teaching plan?”** Owner selected **Apply the proposed changes**. A second successful `plan_init` updated the map, then teaching returned to the workload concept without another probe.

This gives a concrete example of goal + observed understanding + selectively read material → proposed revision → approval → continued teaching. Direct file retrieval worked in this interaction; it is not evidence that every material source works or that RAG is either required or unnecessary in general.

## Two continuity/interaction details

**Request entered as answer thinking.** In the original session, the roadmap request was submitted in the thinking field of a workload check, with “I don't know.” The native result consequently carries `dontKnow:true, correct:false`. The teacher explicitly treated the prose as a plan-review request, not evidence that the owner could not do the calculation. Preserve that distinction in any later review. This is useful design evidence about changing direction while a question is open, not approval for a new interruption control or silently changing our existing pending-question rules.

**A separate chat also received the request.** Session `chat_mw4hymga_d759685d` contains the standalone roadmap request without the original goal/plan. It made three `ls` and five `read` calls, including continuation of the Microservices truncation. It correctly stated that it lacked the prior context and could only offer a conditional comparison. It had no assessment or plan map. The conclusion about an approved plan revision above comes from the original session, not this separate chat.

## What to carry forward

- Goal-first entry is a working reference, not just a proposed diagram: the owner reached useful-seeming teaching without choosing a lab first.
- Copy the goal clarification → probe → proposed plan → confirmation → predict/teach/check flow as closely as our setup permits, subject to the project's copy rule.
- Treat learner files as reference material retrieved when relevant, not an automatically ingested syllabus or evidence of learner mastery.
- Preserve continuity and distinguish course-direction requests from graded performance.
- Our lab adaptation is still untested: how an existing lab is proposed and connected to this route. LearnHarness did not perform or validate that handoff.

**Next work:** a short implementation plan for one goal-first learning path in our app, identifying reusable parts, the selected-lab session boundary that must change, and a minimal lab handoff. No more upstream comparisons are required just to begin that plan. No prompt patch, new RAG/indexing system, file-tool security policy or storage migration was authorized by this walkthrough.

## Evidence and closure

Local private artifacts under `.scratch/evals/learnharness-goal-walkthrough/`: setup `manifest.json`; dated native `snapshot-*.json`; per-session `summary-*.json`; `file-access-inspection.json`; `final-audit.json`; checkpoint `observations-so-far.md`. The direct-read audit checked saved call arguments, successful tool results, truncation notices and both successful map versions; it did not rely only on the tutor's claims about what it read.

Both sessions were idle when captured at completion. The owner said “done I think”; the parent then stopped the server and verified port 3001 was no longer listening. Native session files and sign-in remain on disk for later resume. No commands or extra lesson requests were sent during inspection; no app code changed.
