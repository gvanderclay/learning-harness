# Phases

The public API composes the prober and teacher prompts, constructs their tool
registries, folds saved `probe-concluded` events, and projects a settled record
for the teacher. The session runs the turns and the handoff.

## LearnHarness sources

This package adapts code and copies prompts from LearnHarness
(https://github.com/amosblomqvist/learnharness), commit
dc4c398d5167865b84b0ccb3ec809eb88bf8f65f, under the GNU Affero General
Public License v3.0. See the repository's `LICENSE`.

The copied prompt paths are listed in [prompts/README.md](prompts/README.md).
The code in `src/index.ts` follows these LearnHarness files:

- `src/agent/prompt-segments.ts` supplies fragment discovery and ordering.
- `src/core/prompt-segments.ts` supplies the numbered-fragment grammar.
- `src/agent/teacher-agent.ts` supplies `composeInstructions` trimming,
  empty-fragment filtering, and separators.
- `src/core/contracts/probe.ts` supplies the assessment schema (plus the
  learner-facing `forLearner` field) and the acknowledgment, whose display
  wording is adapted (`docs/spec.md` §11).
- `src/agent/tools/probe.ts` supplies the tool description verbatim and the
  unchanged refusal text.
- `src/agent/tool-execute.ts` supplies the JSON refusal and text acknowledgment
  result convention.
- `src/core/phases.ts` supplies the probe-to-plan transition. LearnHarness
  scans calls and matching successful results in the native transcript;
  this package folds explicit saved `probe-concluded` events instead.
- `src/core/native-messages.ts` supplies native-message projection and the
  user-role handoff marker.

The record package already owns marker creation and the copied
`HANDOFF_TEXT` from `src/core/contracts/chat.ts` (plus the spec §11 clause).
Phases reads that marker's stored text, not a current constant. Session
settlement saves the marker after the closing continuation; the session then
starts a fresh teacher turn in the same live run, or offers Continue when the
run did not complete. Opening a concluded session never requests a turn.
Historic markers, results and lab material are not rewritten.

## Source-grounded policy

`loadSourceGroundedProbePrompt` composes the copied baseline prober fragments
plus the new-policy `20-source-grounding.md` and `25-question-check.md`
fragments. Historical sessions keep `loadLearningProbePrompt` unchanged.
`sourceGroundedProbeTurn` exposes only clarification, preparation/source tools
and `probe_source_gap` before an accepted brief; after acceptance it adds the
receipt-bearing graded tool and `probe_done`. `conclude` refuses a new-policy
`probe_done` without accepted preparation. `projectHistory(view)` returns the
normal private transcript, including the prober's accepted `probe_prepare` and
`probe_question_check` calls and results, so the teacher plans from the same
canonical goal, scope, coverage and evidence. Public history/stream/snapshot
projection is a separate privacy boundary and does not expose draft keys.
The session, not this package, appends the bounded saved-evidence catalog to a
new-policy probe request; catalog text is escaped request data, not a tool-schema
change. Historical prompt and tool bytes are unchanged.

## Slice adaptations

`probe_done` reads saved gate facts at sequential execution time. The caller
must save the assistant message before execution and await each result's
save before the next call executes. The session's gate reader finds the call in the
executing batch only, catches valid pending question entries anywhere in
that batch, and prevents two successful conclusions in one batch.

The current gate counts validated pending question entries, not dangling
question calls. A batch containing `probe_done` before an invalid probe
question can therefore conclude, then return a question input error and
continue the prober. LearnHarness's `danglingQuestionOf` scans question
calls without validating arguments and refuses conclusion in that case.
This boundary is recorded in `docs/spec.md` §11. The session refuses
question execution after conclusion.

Successful details contain an explicit event with the canonical assessment
and call occurrence. Phase selection folds only those saved events.
The event id is deterministic from the assistant id and tool-call ordinal.

Prompt startup requires the base, the agent's phase fragments, every copied
shared fragment and the agent's learner-files variant (`learning-shared/` or
`teacher-shared/`), composed under the shared fragment's name so it keeps
its place. It never falls back to a smaller prompt. Prompt overrides are
outside this slice.

A faux-provider test sends the handoff through an Agent with a stand-in
teacher prompt and no tools, proving the request shape: the leading prompt,
full history and stored user-role marker. The session tests cover the real
teacher turn. These adaptations and their reasons are recorded in
`docs/spec.md` §11.

## Goal-first learning (increments 2–3)

Learning records continue past the probe:

- `phase` folds the record's `learningPhase` (LearnHarness `phaseAt3Lh`,
  713377f): probe, then plan after the saved conclusion, then teach at the
  first nodeId-tagged quiz/explain call of any outcome.
- `loadTeacherPrompt` and `teacherTurn` copy `createTeacherTools`: the
  mechanic's `quiz`/`explain` with required `type` and `nodeId`,
  `ask_user_question` and `plan_init`. The session appends the bounded
  `lab_list`/`lab_read` course tools. Upstream's filesystem, image and job
  tools are omitted.
- `plan_init` (`src/plan.ts`) uses the record's copied parser
  (`planFromMermaid`) and upstream's result convention: success details carry
  the tree, content the node ids and reminder; a refusal is a JSON
  `{ok:false,error}` result the model retries on. Its description drops
  upstream's "5–15 nodes … one reasoning step per node, compress": the copied
  `10-planning.md` says there is no size ceiling and a node may take several
  steps (teaching-methodology §7b), and upstream's parser enforces neither.
- A question's `nodeId` is validated against the map saved before its own
  assistant message (`planBefore`), so a later rewrite never invalidates
  history. Upstream validates at execution against the live tree, so a
  `[plan_init, quiz]` batch whose quiz needs the new map is accepted there and
  gets a correctable error here.
- `canonicalMermaid` renders the validated tree with positional aliases
  (`n0`, `n1`, …), because valid slugs such as `end` are Mermaid keywords.

## Tests

Run `mise exec -- node --test "packages/phases/test/*.test.ts"`.

The prompt tests pin the untouched upstream fixture's hash and compare the
base and the six copied shared fragments (including confidence guidance)
byte for byte, in the files and in the composed goal prober, while
explicitly checking the documented adaptations and the unchanged
goal/strand reasoning. The fixture
was generated by LearnHarness's own `composeInstructions("prober")`.
[The fixture provenance](test/fixtures/README.md) records the command.

`@learning-harness/models` is imported only by tests for its faux runtime.
The workspace import gate requires test imports in `dependencies`, so the
manifest includes it there. Production phase code imports only questions
and record.
