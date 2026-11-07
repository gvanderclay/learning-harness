# Handoff: teaching → reading thoughts → check

Resume in `~/workspace/learning-harness`.
Prepared 2026-11-06. This is a continuation checkpoint, not approval of a new flow.

**Update (2026-11-06, Hermes session):** the owner settled the flow change:
hide the message field while a question is pending, add the upstream teaser to
the collapsed check, and let Return in the reading field open it. Exact scope,
non-adopted ideas and the Pi→Hermes tooling change are in `decisions.md` §13
("Teaching-to-check flow", "Agent tooling"). The sections below are the
investigation that led there.

## Next session (as of 2026-11-06 evening)

Done and committed: the flow change, the Shift-Return newline fix in both input
fields and the Debug-only accessibility scroll buttons (`4304474`); the key-idea
callouts, a typographic "Key idea" that deviates from upstream by the owner's
choice (spec §11), landed in `6f37052`; the owner's Caps Lock and carriage-return
Shift-Return follow-up is `08e9447`. `just check` passed.

Open, in the owner's priority order:

1. **Why the tutor announced a check and then posted none** (the original "Ok"
   pause). The UI no longer hides it; the cause is not established. Read the saved
   session in the course repo and compare our teacher prompt and turn-ending code
   with upstream `713377f` before proposing anything. Prompt changes follow the
   spec §2 copy rule and need owner approval.
2. **Pass 2: read-only learner-allowed reference folders**, approved and unbuilt
   (`docs/learning-ui-repair-plan.md`).

Small items: Shift-Return in the start screen's goal field probably has the same
old bug (fix it with `LineBreak` like the other two fields); optional grouping of
the reading field and check, or focusing the reading field when a check arrives
(own deviation, needs owner choice); a dark-mode and narrow-window look at the
check area in the running app; a Key idea sample in the faux "Renderer checks"
preview.

Tooling learned this session:
- Drive the faux app with cua-driver accessibility calls, not coordinates. Notes are
  in `.pi/skills/agent-desktop/app-notes.md`.
- Synthetic Shift-Return is unreliable through cua-driver and in offscreen windows.
  Confirm newline behaviour with an owner keypress.
- Offscreen WKWebView snapshots from a temporary test give real light/dark renderer
  captures. Delete the test afterwards.

Commit only your own files. If the owner has changes staged, commit through a
temporary index so theirs stay untouched.

## Start here

The owner accepted the completed-answer redesign, then found the teaching/check
transition confusing. Their latest question was **“How does learnharness do
this?”** We checked upstream and corrected speculative recommendations. Next:
use the verified reference to settle a small native check-area/transition repair
with the owner; do not begin another broad redesign or add a new advance mechanism
as if already approved.

Read repo AGENTS.md, `docs/spec.md`, `docs/macos-design-guidance.md`,
`docs/decisions.md` §13, and `docs/learning-ui-repair-plan.md`.
Use the Impeccable skill for UI work and the Swift skills for applicable code/tests.
The native platform remains macOS even though Impeccable's loader routes it as web.

## Completed and accepted

Code baseline: **bf3c79c**; working tree was clean before this document.
A documentation-only handoff commit follows that baseline.
Do not reimplement these commits:
- `d31bf8a`: approved scope and limits recorded.
- `9fc35b1`: recognizable completed exchanges; retained alternatives,
  selection/correctness together, legible confidence/thinking, Why tucked away;
  stable streamed Markdown/Mermaid and streaming-to-saved message identity.
- `bf3c79c`: option dot/check/cross centered on the first text line; wide-row
  Selected/Correct answer captions align to that line, not the whole wrapped row.

Owner: **“that looks much better. I think there are some refinements we can make
in the future but for now I think it's good.”** Their immediate mark-alignment
request was implemented after that feedback. Keep the accepted design; unspecified
future refinements are deferred.

Both code commits passed `just fmt` and full root `just check`, including macOS
build, backend gates, Swift/WebKit/offscreen tests and faux/generated-client
journeys. Alignment tests failed on the old 2 pt offset and passed after the fix.
Synthetic production-WebKit captures were inspected in light/dark at 480/980 pt;
disposable PNGs are under `.scratch/tmp/answer-review/`. These are not app-window
captures or a measured live-stream performance verdict.

## The current confusion and verified cause

The owner supplied a screenshot showing:
1. Tutor explanation ending “The next check applies this distinction to a
   proposed design.”
2. Learner message “Ok”.
3. “Thinking while reading” input.
4. An open Check question, choices, confidence, answer-thinking and Submit.

They clarified they meant **why the lesson stopped and then these inputs appeared**,
not the raw `[!IMPORTANT]` marker also visible in the screenshot.

Read-only inspection of
`~/workspace/legacy-labs/.learning-harness/sessions/learning_04a990f1d9eb440a8824cd17b5f1c3b4.json`
at **revision 103** showed:
- The explanation ended normally (`stopReason: stop`), with no tool calls or
  question entries. It was not a failed/aborted reply or disconnection.
- The owner's ordinary “Ok” message started a new turn.
- That turn called `quiz`, with no new prose, creating the pending
  `type: check` on node `requirements`.
- The turn settled complete. Do not assume revision 103 is still current.

Thus: a **model cadence miss** (announced check not created until nudged) plus
**unclear UI grouping/purpose**, not missing history or another alignment bug.
Do not answer the pending quiz or reveal its key during investigation.
No live inference, GUI operation, record repair or course edit was performed.

Optional read-only scratch helper: `.scratch/tmp/inspect-teaching-pause.ts`.
It prints recent messages and can be verbose if a pasted README is in the tail.
Prefer bounded/redacted summaries if re-inspecting.

## What LearnHarness actually does

Verified checkout: `../learnharness` HEAD
`713377f366771e3e4730e6acd1bc290e0ebc6d6e`.
Read `docs/learnharness-notes.md` before relying on upstream claims. Re-open the
relevant files in full before proposing/copying changes; current code wins over
comments.

**Normal teaching → check:**
- The teacher prompt requires teaching prose first and a check when the step is
  complete. A prediction is different: it precedes teaching and arrives open.
- The bottom dock switches from ordinary composer to a pending-question surface.
  A teaching check normally starts as **Check your understanding**, question
  teaser, **Open**.
- A separate, **visible** “Thinking while reading” field sits above that dock.
  It is not collapsed, renamed Notes, or independently submitted.
- Opening the check reveals question/answer controls and answer-time thinking.
  The reading-thinking field stays visible until the question is resolved.
- Reading thoughts and answer thoughts are separate channels carried with the
  submitted answer. While unrevealed, Enter in the reading field opens the check.
- Nuance: a check replacing a pending question directly can arrive already open;
  reload with a pending check starts collapsed. Runtime `ask_user_question`
  arrives open, despite conflicting prompt/comment wording. Do not silently
  broaden this task into changing native ask semantics.

**Normal settled prose without a question:**
- It returns to the ordinary composer. No general **Continue lesson** button.
- `continueIfOwed`/`needsContinuation` handles eligible trailing tool results;
  an ordinary assistant prose ending does not qualify.
- Practice has a separate Next problem affordance; that is not teaching.
- The inspected question-stop hook ends runs after successful question poses;
  it does not force a question when the teacher ends in prose.
- We did not reproduce the omission in the running upstream app. UI/core/agent
  source review does not prove upstream never has the same model lapse or rule
  out unrelated background job/handoff wakes.

Sources:
- `components/{chat.tsx,question-dock.tsx,reading-thinking.tsx,composer.tsx}`
- `components/session-core.ts` (`continueIfOwed`)
- `src/core/native-messages.ts` (`needsContinuation`)
- `src/core/question-core.ts` (`questionNeedsReveal`)
- `src/agent/teacher-agent.ts` (`makeQuestionStopper`, `baseAgentOptions`)
- `src/agent/prompts/teacher/20-teaching.md`

The research delegate read the large UI files in full. Parent directly verified
the decisive UI sections and read reading-thinking/composer/teacher-agent/teaching
prompt in full. The server request/turn loop and a live upstream reproduction
were not checked for this investigation. Treat broader guarantees as unchecked.

## Corrected proposals — not approved work

Before checking upstream, the assistant suggested collapsing an optional “Notes
while reading” disclosure and adding **Continue lesson** after prose-only turns.
Those were explicitly corrected as **custom deviations, not LearnHarness behavior**.
Do not implement them as settled decisions. Likewise, do not auto-send “Ok”,
auto-continue every prose reply, impose a required reading-thought response, or
patch teaching prompts merely to hide the missing-check case.

The latest recommendation was: copy the clarity of LearnHarness's reading/check
grouping and single active input area, adapted to the accepted native shell;
investigate the omitted-check cadence separately. The owner has requested this
handoff, not yet approved an exact replacement interaction.

## Local paths and remaining work

- `app/Package/Sources/Questions/QuestionCardView.swift`: readingThinking is
  mounted above both collapsed and open checks; checkInvitation reveals locally.
- `app/Package/Sources/Session/{SessionReadingView,SessionReadingContent}.swift`:
  pending native question follows the persistent history document.
- `SessionModel.swift`: ordinary Send is blocked by any unresolved question;
  current Continue is recovery-only. A new normal-teaching Continue is not just
  a label change.
- Preserve authoritative grading, both thinking channels, draft/reveal behavior,
  skip semantics, idempotent submissions, recovery, scroll-follow, central 980 pt
  width and system appearance. No floating web-dock copy is approved.
- Existing tests: QuestionsTests `LessonContentTests`, `CardRoleTests`,
  `QuestionCardDocumentTests`, `StreamingRenderingTests`; SessionTests
  `StreamingPresentationTests`, `SessionReadingContentTests`, `OffscreenReadingTests`.

Separate known renderer gap: copied
`packages/phases/prompts/shared/40-formatting.md` promises `> [!IMPORTANT]`
outlined callouts, but our renderer displays the raw marker in a blockquote.
Upstream implements this in `components/md-blocks.tsx`
(`parseAlertMarker`, `MarkdownBlockquote`). It is real but was **not** what the
owner meant by the confusing pause. Fixed later the same day: `renderer.js`
renders all five alert markers without the marker, as a typographic "Key idea"
(the owner chose this over upstream's outline; spec §11).

Bounded learner-reference-folder access remains the approved **unimplemented**
second pass in `docs/learning-ui-repair-plan.md`. The owner has since pasted the
roadmap README into the existing session; the tutor revised its map from that
pasted text. Do not confuse that with implemented file or URL access.

## Execution limits

Continue using offline fixtures and read-only history; do not repeat the probe.
Live inference, desktop control and course-content edits require separate owner
input. Use the agent-desktop skill only if running-app inspection is authorized.
Delegates work source-only; parent runs shell checks. Balance Claude/OpenAI work.
Run `just fmt` before code commits and `just check` before declaring code done.
