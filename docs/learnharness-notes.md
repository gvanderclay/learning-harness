# LearnHarness: facts that are easy to get wrong

Checked against the source at commit date 2026-10-29 (https://github.com/amosblomqvist/learnharness). Each of these was first assumed wrongly during the design session, from a skim. Re-check against the source before relying on one; the project changes almost daily.

- **No spaced repetition.** Spacing over failure rates is explicitly parked (`docs/architecture.md` §7, `docs/vision.md` roadmap). Practice keeps a topic from being fresh by interleaving topics within one session, not by scheduling reviews.
- **Practice is live sessions, not problem sets.** `docs/architecture.md` §7 still describes a problem-set pipeline (partitioner, generator, grader); that code is gone. Practice is now a separate session kind (`ChatKind = "practice"`, `src/core/contracts/chat.ts`) with two tools, `problem` and `conclude` (`src/agent/tools/practice.ts`), run by `src/agent/prompts/practice/`. The same agent poses problems, gives hints (rungs R0–R5) and gives the verdict; it commits the model solution before posing.
- **The knowledge graph records what was covered, not what was understood.** Understanding levels and the events ledger were deleted. The bundled skill (`skills/learnharness/SKILL.md`) warns that a proposition being present does not show the learner understood it. The probe reads past sessions through `list_sessions` / `list_propositions` and judges from the evidence there.
- **Predictions are questions about the next idea**, posed before teaching it (`src/agent/prompts/teacher/28-predictions.md`), not predictions of measured outcomes.
- **Confidence is a 0–100 slider on multiple-choice answers only**, not on free-recall answers and not on "I don't know" (`src/core/question-core.ts`).
- **Phases are separate agents over one transcript.** Each turn rebuilds the agent from the saved record: the prober until a concluded `probe_done` exists, the teacher after it (`docs/probe-teach-split.md`). Practice is not a phase; it is its own session.
- **Question tools have no server-side execution.** The call ends the turn and the answer arrives as the next request, which is what lets a session resume mid-question (`docs/architecture.md` §5).
- **Claude subscription support runs the official Claude Code CLI** as a `pi-ai` provider, with app tools exposed over a local MCP bridge (`src/agent/claude-code/`). It does not reshape API requests.
- **It is built on `pi-ai` and `pi-agent-core`**, not the `pi-coding-agent` SDK, and owns its own record (`docs/pi-engine-swap.md`).
