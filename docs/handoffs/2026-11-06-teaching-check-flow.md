# Handoff: teaching → reading thoughts → check

**History only.** The current state and next steps are in
`2026-11-07-next-session.md`. This file keeps the record of how they were
reached.

Resume in `~/workspace/learning-harness`.
Prepared 2026-11-06. This is a continuation checkpoint, not approval of a new flow.

**Update (2026-11-06, Hermes session):** the owner settled the flow change:
hide the message field while a question is pending, add the upstream teaser to
the collapsed check, and let Return in the reading field open it. Exact scope,
non-adopted ideas and the Pi→Hermes tooling change are in `decisions.md` §13
("Teaching-to-check flow", "Agent tooling"). The sections below are the
investigation that led there.

## Next session (as of 2026-11-07, evening; superseded)

Decided and open items at the time:
1. **Idle timeout for a silent model stream: declined (owner, 2026-11-07).** Keep
   upstream's behaviour (no watchdog; learner uses Abort, then Continue). Do not
   re-propose without new evidence. Background: live run
   below: the provider connection stayed open with zero bytes in for ~10 min
   mid-`probe_done` while the app showed "Tutor is working…"; Abort, then
   Continue recovered. Neither app times this out: upstream `713377f` streams
   ChatGPT through Pi with no inactivity timer (`src/agent/chatgpt-stream.ts:67–99`;
   its 45 s timers in `chatgpt-bridge.ts:69–80` bound bridge lease/admission
   only), and neither sets Pi's `timeoutMs`. With SSE (forced in
   `packages/models/src/index.ts`) `timeoutMs` maps to the OpenAI SDK request
   timeout, which is cleared once headers arrive, so it would not catch a stalled
   body; Pi's "idleness uses timeoutMs" note is for its WebSocket transport.
   The saved error text is Pi's end-of-stream check after Abort, not a timeout.
   An idle watchdog would be a §11 deviation; not built, by owner decision.
2. **Shift-Return verified by agent (2026-11-07), owner check no longer needed.**
   With HID-tap key events (`.pi/skills/agent-desktop/scripts/keys.swift`) in the
   faux app, the goal field kept `"line one\nline two"` and plain Return then
   submitted it (saved record has the `\n`). The same bug in "Your thinking
   (optional)", "Your answer", "Your other answer" (since made single-line, see
   item 4) and "Your goal for this lab" is fixed with the shared `shiftReturnInsertsLineBreak` modifier
   (`LineBreak.swift`); each was checked the same way in the faux app ("Your
   answer" on a recall card via a temporary `mechanics: "recall"` faux server,
   since deleted; the ask-without-options "Your answer" shares that code but was
   not reached). The learner's message rendering "line one line two" on one line
   is fixed, and so is the same bug in answered cards (see "Done 2026-11-07
   (Orca/Pi session)" below). VoiceOver checks are not wanted: owner
   wants accessibility work mainly where it lets agents drive the app
   (cua-driver).
3. **Watch (copy rule):** prober asks before reading (unchanged); and a teacher
   cadence variant, below.
4. **Closed: the "Other" field is one line, copied from upstream** (owner
   impartial, so the copy rule decided). Return and Shift-Return now submit
   when the answer can be sent (`QuestionCardView.swift`, `onSubmit`); tested
   with real key events in `ReadingFieldKeyTests.returnInTheOtherFieldSubmitsWithoutANewLine`.
   Saved answers that already have newlines still render them (`.plain`).
   Background: upstream's Other is a `singleLine` `PathInput` where every Enter,
   with or without Shift, submits (`components/question-dock.tsx:697–730`).
   Ours has been a vertical `TextField` (`lineLimit(1...8)`) since `ae6df89`,
   and `8c44f02` made Shift-Return insert a newline there. No §11 row records
   it. The answered card now keeps those newlines (`.plain`, pre-wrap), while
   upstream's `<span>` would collapse them.

**Moving to Orca (2026-11-07):** the Hermes session ended at `8c44f02` with a
clean tree. The owner continues this work in an Orca workspace with Pi, which
loads `.pi/skills/agent-desktop` for app checks. Start with the open items
above and gate on `just check`. Prefer offscreen tests and use the running
app only for what needs pixels. Ask the owner before live model calls or
system appearance changes. Don't take focus, pointer or keyboard input from
the owner's desktop. Steps that need the real Open panel (Add Folder…) or a
menu go to the owner.

**Done 2026-11-07 (Orca/Pi session):**
- Learner messages render as typed. Copied from LearnHarness `713377f`
  `components/chat.tsx:1495–1524` (`user-message` row: `whitespace-pre-wrap`,
  no markdown, no LaTeX, "$ stays $"). This copies upstream, so it adds no
  §11 row. The new `LessonBlock.Kind.plain` renders with `textContent` and
  `.lesson-plain { white-space: pre-wrap }`, and is an anchor in
  `anchorGeometry`. Tutor prose is unchanged. Visible change: markdown or math
  the learner types (`**x**`, `$x$`) now shows literally. A single-line message
  with no markdown or math syntax looks the same as before (CSS reasoning,
  not a screenshot comparison). Not copied: upstream's `PathText` file-path chips
  (this app has no chips anywhere).
- Verified offscreen only (no running app): `OffscreenReadingTests.learnerMessageKeepsLineBreaksAndIsNotMarkdown`
  failed before the fix ("line one line two", bold rendered) and passes after.
  `just check` passed. Commit `220cb48`.
- Answered cards, same fix (owner: yes): the learner's text in the card ("Your
  thinking while reading", "Your thinking", the recall and ask typed answer,
  "Other") now uses `.plain` in `QuestionCardDocument.swift`. Copied from
  upstream `components/answered-card.tsx:157,163` (`text` and `other` through
  `PathText`, no markdown; `text` is pre-wrap, `other` is a plain `<span>`,
  see open item 4) and `components/thinking-block.tsx:131` (both thinking
  channels). Upstream sends recall answers as `text` (`question-dock.tsx:396`).
  Option labels, explanations and the committed answer stay markdown, as
  upstream. Not copied, and left as they were: upstream's curly quotes around
  `text`/`other` and its italic 50% thinking style. Verified offscreen:
  `OffscreenReadingTests.answeredCardLearnerTextKeepsLineBreaksAndIsNotMarkdown`
  (recall card with reading thinking, answer, thinking) failed before and
  passes after; `just check` passed. Commit `4e5070a`.
- Review follow-ups (owner: "do those things"):
  - `OffscreenReadingTests.answeredAskLearnerTextKeepsLineBreaksAndIsNotMarkdown`
    renders an ask card's typed answer and Other, and checks the tutor's
    option label stays markdown. Putting both fields back on markdown makes it
    fail.
  - Deleted `CardResultView.swift`. It was the native view for an answered
    card, which `decisions.md` §1 moved into the conversation document
    (`c8aa503`). `QuestionCardView` is built only for `reading.pending`, which
    holds only cards with no result, and the same `SessionReadingView` body
    reads `card.result`, so an answered card leaves that view. Proved by
    reading the code paths, not by a test.
  - Old worktrees removed (owner: "all the ones that are merged and any that
    aren't needed"). All 17 under `../learning-harness-worktrees` are gone, and
    none was tracked by Orca. The 14 merged branches were deleted with
    `git branch -d`. Three unmerged branches were deleted as not needed:
    - `interrogate/06-a` `c3b6c82` and `interrogate/06-b` `519a47a`: failing-test
      repros whose defects `main` now covers (`conclusion.test.ts`,
      `sessions.test.ts:42,75,94,120`, the §11 known-boundary row).
    - `setup/pi-lens` `4d529fe`: Lens setup, rejected in `decisions.md`; its
      other commits have equivalents on `main`.

    Discarded uncommitted files: a deliberate `lensUndefinedSymbol` diagnostic
    probe and a spike config (`spike-pi-agent-ide`), and an older
    `scripts/live-app.ts` draft that `main`'s version replaces
    (`v1-09-live-probe`). The remaining branches went too (owner: "up to
    you"); only `main` is left:
    - `v1/02-questions`, `v1/03-record` and `v1/05-models` were merged.
    - `interrogate/03-a` `61ef49c` and `interrogate/03-b2` `5c1c3c8` held record
      repro tests, run against `main` before deletion. F1 asserted the bug (a
      question still pending after a conclusion) and now fails because it is
      fixed. F2–F4 are refused at save time ("would save a session record that
      cannot be read back"); the repros fail on today's record shape. The
      directory-fsync repro expects the prior disk state to be kept, but `main`
      deliberately reports an unknown outcome and refuses further commits
      (`write-failure.test.ts:79`). The other four passed.

- Codex review of `2216d05` (Other one line): no production bug. One low
  risk: the new key test waited a fixed 20 ms for an asynchronous submission;
  it now waits until the submission arrives, up to 5 s. Added
  `docs/orca-worker-brief.md` (referenced from `AGENTS.md`) and moved the
  current state to `2026-11-07-next-session.md`.

**Done 2026-11-07 evening (Hermes session, owner: "do what you recommend"):**
- Reads presentation (spec §11 row "Learner-file reads in the conversation"):
  each step's output is a plain-text `.output` block capped at 16 rem with a
  fade and its own Show all / Show less. Upstream's inner scroll box was not
  usable here: `ScrollForwardingWebView` sends every vertical gesture to the
  native scroll view. Step labels are children of their output block so a
  growing group keeps the first step's node and expansion. Show less reports a
  `keep` anchor so native holds the pressed control in place
  (`ConversationLayout.keep`); a `keep` on a stale-revision measurement carries
  to the next accepted one (`ConversationCoordinator.pendingKeep`).
- `.lesson-label` uses `--review-secondary` instead of `GrayText` (contrast now
  ≥4.5:1 light and dark, tested).
- Verified: `just check`; offscreen light/dark renderer tests; a mutation check
  of the stale-keep test; in the running app (owner away, foreground input
  allowed) a real wheel over a capped box scrolls the reader, Show all keeps the
  reading position, Show less keeps its button in place (y 360→364). Cross-lab
  review (gpt-deep) found two races: Show less losing its anchor when its
  measurement arrives with a stale revision, and a second read resetting the
  first step's expansion. Both fixed, with tests.

**Done 2026-11-07 afternoon (Hermes session):**
- Shift-Return in the start screen's goal field: `d786021` (`LineBreak`, plain
  Return still submits via `onSubmit`). `just check` passed. Newline behaviour
  not confirmed by a real keypress (synthetic Shift-Return is unreliable).
- Dark mode, without changing system appearance: `-AppleInterfaceStyle Dark` as
  a launch argument has no effect on macOS 27. Used a temporary offscreen test
  (deleted) with `window.appearance = .darkAqua` and the real pass2 find/grep/read
  outputs; the renderer reported `prefers-color-scheme: dark`. Collapsed and
  expanded reads and Settings (available, missing, protected) render correctly
  in dark; long output lines scroll horizontally inside `pre`. Captures:
  `.scratch/tmp/dark-check/{reads,settings}-{dark,light}*.png`. Only finding is
  the label contrast above.
- Live run past `probe_done` (owner-approved, `gpt-6-luna`, copy of pass3 state
  in `.scratch/tmp/pass5-teacher/`; pass3 left intact). Six probes answered
  (one "I don't know" on stampede), stall and recovery as in open item 3, one
  more probe, then `probe_done` → handoff → `plan_init` → route approved. The
  teacher planned from the prober's earlier `read` already in the conversation
  (no new tool call). Asked whether the repo has a separate caching note, it ran
  `find *cach*` (no match), `find **/*.md`, `grep cach(e|ing)` and answered
  correctly (README.md:1505 and :1655; Redis guide; `System Design/Microservices.md`
  — verified). One grouped "looked through your files in 3 steps" row showed.
- **Cadence variant (record, entry 30):** after resolving the prediction, the
  teacher wrote "**Check your understanding:** …?" as prose and ended
  (`stopReason: stop`, 188 output tokens) instead of calling `quiz`, so the
  learner got the composer, not the check surface. Related to the watched
  "announced a check, posted none" lapse; second occurrence of a prose-ending
  where a check was due. Not patched.

To repeat an on-screen check: `just app-build`, then launch your own instance
against scratch state (`.pi/skills/agent-desktop/app-notes.md` "Live run";
`.scratch/tmp/pass2/labs` has a teacher session with three adjacent reads,
`.scratch/tmp/pass4-screen/allowed-folders.json` lists available, missing and
protected folders). Disclosures now open with a background accessibility press;
the Open panel needs the window visible and foreground input.

Hermes session `local-5c1f759ff149e50b5ac7c50c836825127e16117d51e2927a28a058a6e5b20e0a`
holds the earlier detail; search it with `chat_history_lookup` if this file is not enough.
From 2026-11-07 the work runs in Orca: `orca search` searches its agent sessions.
The owner chose to keep handoffs lightweight: this file is the record, no Kanban.

**State before this session's work:** Pass 2 (read-only allowed folders) was built
and committed in `3f30b93`. Item 1 below is closed (watch for recurrence).

**Live run, 2026-11-07** (owner-approved, `gpt-6-luna`, scratch labs and
folders file under `.scratch/tmp/pass2/`; course repo and real settings untouched):
- Settings showed available, missing and protected (`~/.ssh`) folders with the
  right notes; Remove rewrote the file and refreshed the list.
- Asked to, the teacher ran `find`, `grep "cach"` and `read README.md` on
  `~/workspace/SDE-Interview-and-Prep-Roadmap`, reported its caching checklist
  correctly (`README.md:1505-1513`) and added a "Stampede prevention" map node.
  Saved results: `find` 4,390 chars, `grep` 35,080, `read` 565 with a
  continuation notice. Three `source-read` rows appeared in the conversation.
- Problems found:
  1. The **prober has no file tools**, so with the roadmap path in the goal it
     twice asked for a paste; the teacher then repeated "the roadmap file wasn't
     available" and only looked when told. Upstream arms `read`/`ls`/`find`/`grep`
     for the prober too (`src/agent/tools.ts:321-329`;
     `prompts/prober/10-probe-doctrine.md:39`).
  2. The **start screen** (`LearningIntroductionView`) still says the tutor "has no
     other file, execution or research tools", which is now false.
  3. **Source-read rows** are repetitive (one line plus disclosure per call) and
     show raw patterns ("looked for files: * in …", "searched your files for cach").
  Smaller: protected and missing folders share the question-mark icon; the
  window title says "learning-harness Settings" (existing product name).
- Not checked: Add Folder… through the real Open panel, an expanded
  "Show what the tutor read", dark mode. Background automation cannot reach
  them (see `.pi/skills/agent-desktop/app-notes.md`); needs the owner on screen.
- The owner's separately running instance (pid 13056) exited during the run;
  it received no input from the agent. Cause unknown; its sessions are on disk.

**Next, as proposed to the owner:**
1. ~~Commit Pass 2 as is.~~ Done: `3f30b93`.
2. ~~New learning only: arm the prober with the four file tools, copying upstream's
   probe-doctrine `read` line without `pdf`/`research`; update the start screen.~~
   Done 2026-11-07 (owner-approved; `decisions.md` §13, spec §11).
   **Live re-run, 2026-11-07** (owner-approved, `gpt-6-luna`, scratch state in
   `.scratch/tmp/pass3-prober/`, roadmap clone as the only allowed folder): the
   start screen showed the new sentence. Goal named
   `~/workspace/SDE-Interview-and-Prep-Roadmap/README.md`. Turn 1: the prober
   asked a scope question (`ask_user_question`) and said it would inspect the
   roadmap, with no tool call yet. After the answer it called `read` on the
   path itself (51,267 chars, lines 1–1752 of 1900, which include the
   caching checklist), then posed a cache-aside invalidation `probe` question.
   One "The tutor read …" row showed. No paste request. Not continued past that
   question.
3. ~~Group source-read rows to one line per tutor reply with one disclosure and
   readable step labels; presentation only, no contract or record change.~~
   Done 2026-11-07: adjacent reads form one section keyed by the first read
   ("The tutor looked through your files in N steps", or the single step's
   sentence), with a label per step inside (`SessionReadingContent.swift`
   `SourceStep`; pattern and folder are split back out of the saved target).
4. Owner on-screen check, 2026-11-07, in an agent-launched instance on
   `.scratch/tmp/pass2/labs` (no inference):
   - Grouped row and expanded disclosure checked by screenshot (light).
   - Settings: the first lock icon (`lock.folder`) rendered blank, since no such
     SF Symbol exists. Now `lock`, with a test that every status icon exists.
   - Add Folder…: the real Open panel added and saved a folder (foreground
     input while the owner had the window visible).
   - Disclosures were not pressable through accessibility (VoiceOver uses the
     same press action, so probably affected too; not tested with VoiceOver);
     summaries are now `role="button"` with `aria-expanded`, and a background
     press opens them.
   - **Not checked:** dark mode.

## Earlier next-session notes (2026-11-06 evening)

Done and committed: the flow change, the Shift-Return newline fix in both input
fields and the Debug-only accessibility scroll buttons (`4304474`); the key-idea
callouts, a typographic "Key idea" that deviates from upstream by the owner's
choice (spec §11), landed in `6f37052`; the owner's Caps Lock and carriage-return
Shift-Return follow-up is `08e9447`. `just check` passed.

Open, in the owner's priority order:

1. **Why the tutor announced a check and then posted none** (the original "Ok"
   pause). **Investigated 2026-11-07 (read-only, record still at revision 103);
   no change proposed yet, owner to decide.** Entry 69 is the teacher's reply to
   a correct, confidence-100 *prediction* answer: 984 chars resolving it, ending
   "The next check applies this distinction to a proposed design.", then
   `stopReason: stop` with no tool call, no thinking block and 197 output tokens
   (`openai/gpt-6.1-sol`, medium reasoning requested). After "Ok", entry 71 posted
   the `type: check` quiz. It is the only prose-then-stop after a question in the
   record (entry 61's stop correctly asks for a pasted README). Parity with
   upstream `713377f`: teacher prompt bytes pinned by `packages/phases/test/teacher.test.ts`
   (only the documented `10-planning` research line differs); model-facing answer
   shape matches `compactAnswerForModel`; our `questionStopper` matches
   `makeQuestionStopper`; neither side continues after a prose ending; both send
   the system prompt as `developer` on reasoning models. Upstream's
   `send_to_user`/narration guard is Claude-only (`tools/send-to-user.ts`
   `sendToUserApplies`), and its ChatGPT transport (`chatgpt-stream.ts`) forces
   no tool call. So upstream has the same exposure; this is a model cadence lapse,
   one occurrence. Unchecked: a live upstream repro, and whether upstream's
   ChatGPT tool namespace wrapping changes GPT behaviour. A fix would be a
   spec §2 deviation and needs owner approval and evidence.
   **Owner decision (2026-11-07): change nothing; watch for recurrence.** Note
   candidate, not yet written anywhere in the course repo: `friction` — the
   teacher announced a check after resolving a prediction, then ended its reply
   without posting it; the learner had to send "Ok" to get it. Recurrences
   are the evidence the copy rule needs before any guard or prompt deviation.
   Scratch helpers: `.scratch/tmp/{scan-teacher-endings,inspect-entries,usage-scan}.ts`
   (print no options or answer keys).
2. **Pass 2: read-only learner-allowed reference folders**, built 2026-11-07
   (`docs/learning-ui-repair-plan.md`; shape and storage in `decisions.md` §13;
   deviations in spec §11). `packages/sources` holds the copied tools, path
   guard and folder file; the teacher (not the prober) gets `read`/`ls`/`find`/
   `grep`; successful reads appear in history as `source-read` items behind a
   disclosure; ⌘, opens Settings › Allowed folders. Offline tests only. Still
   unverified: a look at the Settings window and a source-read disclosure in the
   running app (light/dark), and the plan's live check with the
   `../SDE-Interview-and-Prep-Roadmap/` clone, which needs live inference and
   the owner's go-ahead.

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

Bounded learner-reference-folder access (the plan's second pass) was built on
2026-11-07; see "Next session" above. Before that, the owner pasted the roadmap
README into the existing session and the tutor revised its map from the pasted
text. URL access is still not implemented.

## Execution limits

Continue using offline fixtures and read-only history; do not repeat the probe.
Live inference, desktop control and course-content edits require separate owner
input. Use the agent-desktop skill only if running-app inspection is authorized.
Delegates work source-only; parent runs shell checks. Balance Claude/OpenAI work.
Run `just fmt` before code commits and `just check` before declaring code done.
