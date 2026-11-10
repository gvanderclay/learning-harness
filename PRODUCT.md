# Product

<!-- impeccable:product-schema 1 -->

Confirmed through the product discussion and explicit approval of the experience map. This records product intent, not a claim that every capability is implemented. See [the approved map](docs/experience-map.md) for the journey and `docs/decisions.md` §3 for the accepted probe UI.

## Platform

macos

Native macOS app using SwiftUI, with embedded web rendering for lesson content. Impeccable 4.8.0's platform vocabulary omits macOS; this explicit value preserves product truth rather than selecting iOS, web or adaptive. Automatic platform routing may not recognize it.

## Users

The owner learning software concepts through hands-on labs, initially preparing for senior and staff system-design interviews. The product is not interview-specific; other learning goals can follow.

## Product Purpose

A learning companion that connects understanding, building and measurement. A new session starts from what the learner wants to learn, not a required lab choice. The tutor clarifies the goal and current understanding, proposes a learning route with a suitable lab when useful, and asks for approval before teaching. Labs serve the learning goal; they do not define the entry point. Teaching uses predictions and checks and connects understanding to work and measured results.

The first acceptance milestone is a useful real ChatGPT probe, judged through the owner's hands-on use before adding subsequent capabilities. Successful transport or a scripted demo is not proof of useful learning.

## Operating Context

- Lesson, questions, plan and discussion stay in the app. Coding and commands stay in the learner's external editor and terminal.
- Preserve an easy way to resume existing learning. Starting something new begins with “What do you want to learn?”, not a mandatory lab picker. The tutor helps propose the route and suitable lab; the learner approves it.
- The owner approved [`docs/goal-first-learning-plan.md`](docs/goal-first-learning-plan.md) and asked the assistant to continue until owner input is needed. New learning starts without a lab, continues from assessment into a proposed plan and teaching, and may explicitly attach one suitable existing lab without changing conversation or identity (`docs/decisions.md` §§11–12). Goal-first learning is the only supported flow; the selected-lab probe flow was removed on 2026-11-10 (`docs/decisions.md` §21). The plan records implementation and offline-test status; hands-on acceptance remains separate.
- Course material lives in a separate repo. Its current location and deferred migration are recorded in `docs/course-repo-plan.md`; this work does not move it.
- A session preserves the conversation across activities. The end-goal journey and screen grouping are in `docs/experience-map.md`.
- The owner approved the next [UI/stability repair and bounded reference-access slice](docs/learning-ui-repair-plan.md) after the real goal-first trial. Repair completed-answer recognition and streamed Markdown/Mermaid first; then add read-only learner-allowed local reference folders. The completed-answer/streaming pass is implemented and checked offline; the owner accepted the broader presentation, requesting a narrow option-row alignment fix. That does not establish measured live-response performance. Reference-folder access is still unimplemented. Existing sessions stay intact.

## Capabilities and Constraints

### First real-probe milestone

Historical. This section records the selected-lab tracer and its limits. It was superseded by the approved goal-first slice and removed on 2026-11-10 (`docs/decisions.md` §21); its assessment-only ending no longer applies to any supported record.

- Use the existing implementation in `app/` for the trial before deciding what to replace.
- Supply the selected lab spec automatically. The tutor's context is that spec plus the conversation; no file tools, execution or research initially. Prompts must describe these limits honestly.
- Support multiple choice with confidence and “I don't know,” free recall, and tutor-authored ungraded clarification/preferences questions. While a question is pending, the learner answers or skips before ordinary discussion; optional thinking is sent with the answer, not as an independent clarification message.
- Finish by showing and saving strengths, gaps, misconceptions and a suggested starting point. Do not edit the lab spec. The assessment is a read-only stopping point for this probe-only milestone, with earlier history still available. This temporary boundary differs from LearnHarness: when planning is added, continue automatically into planning and discussion, then require plan confirmation before teaching.
- Preserve completed messages, questions and submitted answers. Losing partial replies and unsent drafts is acceptable.
- Restore saved history after a crash; offer explicit Continue for an interrupted reply rather than silently restarting it.
- When submission acceptance is uncertain, stop further submissions while saved state is reloaded. Offer resubmission only once non-acceptance is established. This requirement does not authorize removing command IDs or reconciliation mechanisms.
- Provider failure preserves input and offers Retry reply. Add no app-level automatic retry layer; underlying library retry behavior has not been established.

### Later capabilities and open decisions

The approved goal-first slice adds planning, teaching, optional bounded lab selection and pasted measured-results discussion. Code assistance with execution/writes and research remain later capabilities; that slice adds no arbitrary file access or shell tools. The separately approved follow-up permits bounded read-only local reference folders, not unrestricted host access or web fetching; see the repair plan for its implementation/acceptance boundary. Review, practice and drills are later destinations; their detailed interactions are not commitments yet.

The probe interaction choices and Notes-grounded visual foundation are approved in `docs/experience-map.md`. The owner viewed and approved the unanswered-question, submitted-answer and completed-assessment mockups in macOS Preview. These establish layout direction, not exact native control styling. The presentation slice was built and accepted on 2026-11-05 (`docs/decisions.md` §3). Session/record simplification is deferred until after a useful real probe; existing complexity has not been proved unnecessary.

Support light and dark appearances, following the macOS system setting without an app-specific theme picker initially. Use semantic system colors and materials across native views and embedded lesson rendering. The owner accepted both appearances in the built app.

The teaching method remains governed by `docs/spec.md` §2 and `docs/teaching-methodology.md`.

## Evidence on Hand

- `app/README.md`: the current macOS tracer and its verification limits. `just app` runs a scripted faux demonstration, not a proven adaptive learning session.
- `docs/spike-results.md`: completed spike evidence, including provider/transport experiments and their limits. It does not establish superior learning or cache preservation from a phase-prompt strategy.
- `docs/spec.md`: architecture and intended teaching behavior.
- `docs/teaching-methodology.md`: the teaching theory and lab adaptations, not independent evidence of learning outcomes.
- The owner completed a real cache-stampede probe with `gpt-6-luna`. The UI was mostly functional; polish is deferred. Transcript review found an invented assessment claim and incomplete bracketing, so tutor-quality acceptance is not established (`docs/probe-trial-review.md`).
- The owner subsequently used LearnHarness from a real interview-preparation goal through probe, approved plan and teaching, without selecting a lab. Feedback on the plan/first teaching step was tentatively positive (“I think it did”). A later explicit roadmap-file request led to selective reads, a proposed revision, approval and continued teaching. This is a working flow reference, not proof of assessment accuracy or our lab handoff (`docs/learnharness-goal-walkthrough.md`).
- In the 2026-11-06 owner trial, the broader goal reached probing and plan revision. The owner reported poor answer-review recognition, streaming/Mermaid flicker and missing roadmap access, then clarified that saved answers/results/thinking are present but hard to distinguish. Their LearnHarness screenshot is the completed-answer reference. This is friction evidence, not a completed-course or learning-quality verdict; follow-up scope is in `docs/learning-ui-repair-plan.md`.

## Product Principles

1. Keep the learner's effort on understanding; make the next meaningful action clear.
2. Keep the app a learning companion, not an IDE; make transitions to external work explicit.
3. Preserve completed work and make uncertainty visible before accepting more input.
4. Earn additional capabilities through small, inspectable, hands-on trials rather than a rewrite or broad audit.
5. Distinguish confirmed product intent, implemented behavior and verified outcomes.

## Accessibility & Inclusion

Retain normal native-control behavior. A dedicated accessibility audit and full keyboard-only usability requirement are not part of the initial milestone; individually useful shortcuts can follow.
