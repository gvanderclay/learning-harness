# Run the macOS tracer

Install the pinned dependencies, then launch the faux backend and app.

```sh
mise exec -- pnpm install --frozen-lockfile
just app
```

The launcher opens a new app instance in the background by default, keeping the
current app frontmost. For the owner's foreground launch, use:

```sh
LH_FAUX_FOREGROUND=1 just app
```

The same flag applies to `just app-preview`. `just app-live` is unchanged.
The launcher creates a lab under `.scratch/tmp/swift-faux-*` and a learning
folder under `.scratch/tmp/faux-learning-*`, binds the backend to loopback, and
passes a fresh bearer token without logging it or putting it in process
arguments. It uses `open -g -n -W`, explicitly passes the nonsecret
app settings with `--env`, and passes the token in the `open` child's environment,
which macOS inherits into the app. **Do not use `--env LH_TOKEN=…`: `open --env`
values are visible in its process arguments.** No token file is needed except
the scroll preview control file described below.

Quitting the app stops the backend. `open -W` does not relay the app's exit
status, so launcher exit 0 cannot distinguish a clean quit from a crash or
force-quit. An app that exits before `open` starts waiting makes `open` print
"initial call to kevent() failed: No such process" and exit 1; the launcher
reports that as the same exit 0. Stopping the launcher with SIGINT or SIGTERM
stops its own app instance and backend; a unique nonsecret launch argument keeps
cleanup scoped to that instance, including when another copy is running. A stuck
app receives SIGKILL after five seconds. The launcher does not contact a provider
or modify the labs folder. App stdout/stderr go to `stdout.log` and `stderr.log`
in the printed `Faux app logs` directory under `.scratch/tmp/faux-app-logs-*`
(mode 0700); `open` does not forward them to the launcher's terminal. These logs
remain after exit for inspection.

After a background launch, the launcher finds its new PID through the unique
launch argument, waits (up to 15 seconds) until `NSRunningApplication` reports
it finished launching, and sends that PID `kAEReopenApplication` using Foundation
through `osascript` (JXA). A running PID is not a ready app: reports went missing
while other instances of the same bundle launched concurrently, and a reopen sent
before launch finished is the suspected, unproved cause. The event requests no
reply or user interaction and does not permit switching the active application.
On macOS 27.0.1, `open -g` launched a windowless process when restoration was
ignored; adding SwiftUI's `.defaultLaunchBehavior(.presented)` did not resolve
it. Reopen created the main window while `lsappinfo front` stayed unchanged. App scene/restoration behavior
is unchanged. A reopen-send failure stops the owned instance and reports an error,
rather than leaving a windowless run.
On macOS 27, no Automation prompt was seen: `AEDeterminePermissionToAutomateTarget` returned `-1744`, yet reopen delivery succeeded and no permission was stored; other macOS versions remain unverified.

`scripts/faux-app.test.ts` checks that two background native fixtures each receive
their own reopen event. To check the actual built app without saved restoration
state, explicitly opt in to the native-window test after `just app-build`:

```sh
LH_TEST_APP_BUNDLE="$PWD/app/.build/xcode/Build/Products/Debug/LearningHarness.app" \
  mise exec -- node --test --test-name-pattern='reopen creates' scripts/faux-app.test.ts
```

This test uses `-ApplePersistenceIgnoreState YES` for that launch only, checks
`CGWindowList` for the PID and compares `lsappinfo front` again 500 ms after a
window appears, then stops its instance through the launcher.
It is skipped during ordinary checks, which use background fixtures without UI.

## Headless live tutor checks

`just live-drive` runs the same real backend without building or opening an app window. Its scratch settings default to ChatGPT Luna. After `just login`:

```sh
just live-drive start
just live-drive new
just live-drive say .scratch/goal.txt
just live-drive wait
just live-drive show 8
just live-drive stop
```

Write a learner goal to the file before `say`. `new [choice|recall]` creates
and remembers a learning session (choice by default). `answer FILE` reads
AnswerInput JSON from a file and answers the **first** pending question, matching
the app's card order; for example `{"kind":"submit","values":["option-value"]}`
or `{"kind":"submit","text":"My answer"}` (see `contract/openapi.json`).
`continue` and `abort` act like the app buttons. `wait [SECONDS]` defaults to
240 seconds, skips text deltas, prints live tool starts and delivered items, then
summarizes saved tool calls/results at settlement. An already finished turn returns
immediately. Timeout leaves the backend running; use `wait` again or `abort`.
`show [N]` defaults to the last eight items plus phase and recovery.

The default Luna model and real app-owned credentials are reused; ambient
`LH_*` overrides are not used. `just live-drive start PROVIDER/MODEL` explicitly overrides all three tasks for that scratch backend's runs without writing app Settings (for example `just live-drive start mistral/mistral-medium-latest`). Without an override, the scratch `models.json` follows the same validation/default rules as app Settings. Save a Mistral key through the app's Models settings first; never put a key in a command argument. Only `allowedEnvironment` crosses the process
boundary. Labs, the learning folder (`learning`), allowed folders, PDF text
cache, state and debug captures are isolated under `.scratch/live-drive/`; no
real course sessions are opened.
Allowed folders start empty; edit only the scratch `allowed-folders.json` to
grant materials deliberately. Debug capture is **on by default** for this tool.
The mode-0600 `state.json` contains a private bearer token, port, backend and supervisor PIDs,
and current session ID. A detached supervisor keeps the backend IPC owner alive;
`stop` shuts it down and clears state, but retains records and captures.
A second start refuses while the recorded process is alive. If startup is
force-killed, inspect processes before removing a stale `start.lock`.

Read the saved record before judging a model-facing change:

```sh
just debug-session SESSION_ID --learning .scratch/live-drive/learning --captures .scratch/live-drive/debug
```

These commands spend real tokens on learner turns, can refresh the app's real
credentials, and are not live behaviour in `just check`. The offline lifecycle
test injects a faux runtime instead. This is a manual diagnostic tool, not a
scripted pass/fail teaching benchmark or permission to operate the desktop.

## Live backend (probe plan step 3)

`just app-live` builds the existing app and starts a separate backend process. Defaults: labs at `~/workspace/legacy-labs`, the learning folder at `~/.learningharness`, multiple-choice questions, and app-wide Models settings (ChatGPT `gpt-6-luna` when no choices have been saved). Launch needs no sign-in so Settings remains accessible; a reply using ChatGPT still needs `just login`.

```sh
just app-live --labs "$HOME/workspace/legacy-labs" --mechanics recall
```

Choose a different tutor model (including Sol) in **Settings → Models**, not with `--model`. The old flag now refuses with Settings guidance so there is one app-wide source of truth.

This is a manual trial command, not part of offline checks or permission for the
assistant to start live inference or operate the desktop.

`--learning DIR` sets the learning folder: the course archive and saved
lessons. Without it, `LH_LEARNING_DIR` is used when set (empty counts as
unset), otherwise `~/.learningharness`. Relative values resolve like `--labs`.
The folder is admitted by the course builder's rule: a marked folder is
accepted, a missing or empty one is created with the `.course-builder-root`
mark at mode 0700, and a symlinked or non-empty unmarked folder stops the
launch with an error naming `--learning` without changing anything in it. The
admitted folder is never readable by the tutor's file tools (`read`, `ls`,
`find`, `grep`, `pdf`), even inside an allowed folder, because saved lessons
hold answer keys and the archive is not learner material.

Paths containing spaces are supported. `--mechanics` accepts `choice` or
`recall`. `LH_CREDENTIALS_FILE`, when set, is resolved by the launcher and
passed as explicit configuration; it is not inherited by the backend. Other
ambient `LH_*` model/provider settings do not configure this launcher. `LH_MODELS_FILE` overrides the backend-owned non-secret choices file through explicit IPC, like `LH_ALLOWED_FOLDERS_FILE`. The default is `~/Library/Application Support/dev.learningharness.app/models.json`.

**Tasks and credentials.** Models settings choose **Tutor** (learning, practice and long-conversation summary), **Question checker**, and **Reading and figures** (PDF reader/figure maker). Auxiliary tasks default to **Same as tutor**, including thinking. Explicit reading choices must accept images. The app catalog supplies supported thinking levels. A change takes effect on the next reply in every open session, never midway through an active reply. Ketch web reading and the local PDF embedding model do not use these model choices.

**Refresh models.** Settings → Models opens from bundled and cached metadata, then checks the public ChatGPT and Mistral catalogs if stale (four hours). Use **Refresh models** next to **Show all models** to check now. New IDs appear under **Show all models**. A failed provider check keeps that provider’s last catalog. The two non-secret catalog caches live beside the choices file as `<choices-file>.catalog.<provider>.json`. Refresh does not use provider credentials or call inference; it never runs when starting a lesson. The faux launcher supplies synthetic catalogs instead of contacting pi.dev.

ChatGPT status uses the app-owned OAuth store and points to `just login` when signed out. Mistral keys are saved/removed over the authenticated loopback API in that same private credentials file, never returned to the app or saved with model choices; no environment key is needed. An unavailable selected provider fails honestly through the existing failed-reply recovery, naming Settings, instead of switching providers. A malformed choices file likewise blocks replies until repaired with a valid save. Existing Folders/PDF search-model settings remain independent.

For an owner-run Mistral smoke check: save a key in Models settings, then in a terminal run `just live-drive start mistral/mistral-medium-latest`, `just live-drive new`, `just live-drive say .scratch/goal.txt`, `just live-drive wait`, inspect the saved record with `just debug-session`, then `just live-drive stop`. This spends API tokens; no live Mistral result is claimed without that check.

The child starts with `allowedEnvironment` from `packages/models`, not the
shell's provider, cache, proxy, debug or Node settings. Configuration and the
fresh bearer token travel over private IPC, not arguments or logs. The app
receives `LH_BASE_URL` and `LH_TOKEN`; faux-preview auto-open flags are cleared.
App exit, launch failure, SIGINT and SIGTERM stop the backend and release its
store lease. A stuck child gets a bounded shutdown followed by SIGKILL.
Quit the app (Command-Q), rather than only closing its window.

The launcher **does not create a session or start a tutor**. The app opens on
learning entry, using authenticated `GET /v1/labs` for saved learning and the
lab catalog. New learning starts with **What do you want to learn? → Send**;
no lab choice or spec is required, even when the configured directory has no labs.
The exact nonblank opening is required and capped at 4,000 characters. Merely
browsing or typing creates nothing. Resume remains available for the remembered
session (otherwise the most recently saved, with deterministic ties), and the
saved-learning sidebar preserves access to earlier records. Browsing and
Resume never send a tutor command. Reopened learning restores its saved
plan/questions and explicit Continue/Retry when interrupted, without sending a
tutor request on open. Selected-lab probe records are no longer listed or opened
(`docs/decisions.md` §21).

New learning uses the copied goal-first flow: clarify/probe → saved starting
point → proposed dependency map → conversational confirmation → predictions,
teaching and checks. The fresh teacher starts only after the prober is durably
settled. A restart never silently consumes a pending handoff; Continue/Retry
restores it explicitly. Confirmation is ordinary conversation, not a separate
approval transaction. The toolbar shows the saved goal as title and phase · current position as
subtitle (Probe, Plan, Teach or Practice); plan-node position is not a mastery
score. Review, available Practice and Lab / Lab: name keep visible names.
The Lab chooser retains “Use a lab” as its help and accessible name. More is a
plain round … menu, without a dropdown chevron; it holds Reconnect and Development
controls. The reader clips below an opaque canvas toolbar and a one-physical-pixel
system-colour separator across the detail column, rather than showing lesson text
behind the title.

The start screen centers a 720 pt block with a 26 pt goal heading and a growing
composer card (at least 92 pt), with its circular **Send** inside. Return sends;
Shift-Return adds a line. First-use and pending **Retry start** recovery retain
their existing gates and saved IDs. The allowed-folders summary and closed native
**How the tutor works** disclosure sit below; the disclosure moves below the summary
on narrow windows. **Reload learning** appears on the page only after saved-learning
loading fails; ordinary reload is the shell's **Reload Saved Learning** (⌘R).

When a learning reply still stalls after its bounded hidden retries, the saved
recovery shows **The tutor didn't reply** for an empty final reply, or
**The tutor stopped before asking the next question.** when prose was visible,
with **Try again**. It reuses Continue to start a fresh run over saved input;
reopening alone never retries. Pending questions and ordinary connection/command
gates still take priority. Earlier
records and saved nudge text are not rewritten. Offline offscreen tests cover
the notice and accessibility activation, not a live provider or visible window.

The current map and earlier versions remain readable in the existing learning
column. Predictions arrive open; checks wait behind **Check your understanding**,
with a one-line teaser of the question; Return in **Thinking while reading** opens
the check. While any question is pending, the message field and Send are hidden.
Question keys stay backend-private until submission, and old answers/reveals
survive a plan rewrite.

A secondary lab chooser offers **Use this lab** when there is no pending question
or running/uncertain command. The tutor can list curated lab goals and read a
contained spec by ID, but reading or recommending never chooses it. Explicit
choice saves at most one lab and its exact material snapshot in the same neutral
record; later file changes do not replace that snapshot on resume. Declining a
lab or having no suitable one does not block conceptual learning. No arbitrary
filesystem, shell, research or course-edit tools are available.

For the owner trial, follow the [one measured-run runbook](../docs/measured-run-runbook.md):
agree Who writes by hand, select Sol explicitly, choose cache-stampede, record a
fresh number/yes-no prediction with confidence % and because, run externally,
return summary plus time-bounded fetch logs, explain the gap and answer a transfer
check. Evidence can be pasted or read from learner-named text files inside folders
granted in Settings; a denied read falls back to paste/Settings. The app neither
runs lab commands nor edits the spec. Historical spec predictions/results are not
fresh measurements; missing evidence must be requested.
Implementation/test status is tracked in `docs/goal-first-learning-plan.md`.

The opening is sent exactly as typed; its persisted envelope also has a 32 KiB
bound.

The live provider, native entry, map, collapsed checks and lab chooser require
owner-assisted hands-on acceptance. Offline checks use fake transport and the
actual faux server, generated client and session model. They do not establish
visual fidelity, assessment truth or learning usefulness. No real course or
credentials are used by these tests.

New starting-point assessments show a separate learner-facing list, with tutor
strands and summary behind **What the tutor was given**, collapsed by default.
Its expansion uses the same session-local state as lab-spec disclosures. Saved
assessments without the optional learner list keep their original presentation;
the teacher still receives the full assessment unchanged (`docs/decisions.md` §19).
The faux probe supplies both outputs.

The working line uses only existing live state: question tool starts say
“Writing a question…”, outstanding `read`/`pdf` starts say “Reading your files…”,
`web_search` says “Searching the web…”, and `web_fetch` says “Reading a web page…”.
A mixed active batch prefers fetch, then search, then file reading; finishing a
web call restores the line for any remaining work. Current nonblank assistant text
deltas say “Writing the next step…”. Other work says “Working…”.
Tool completions, including failures, finish the exact start occurrence. Their
result IDs prevent subsequent source deliveries from finishing another active call;
deliveries without a completion keep the existing tool-kind fallback. Repeated
starts, deliveries and completions are deduplicated. Reconnect replaces transient
state and replays only outstanding live starts, not saved history. Text, a non-read tool kind,
Abort, errors, run end/recovery and closing/reopening clear read status. Saved
history does not replay it. Beat, shimmer and Reduce Motion behavior are unchanged.
Saved web searches and page reads join the existing folder-icon disclosure groups:
files only say “Looked through your files”, web only “Looked on the web”, and mixed
groups “Looked through your files and the web”, followed by the step count. A single
fetched page shows “Read <page title>”, with a host fallback for an empty title.
Step labels preserve the search query or fetched title; output stays verbatim plain
text behind the unchanged 16 rem cap and per-step Show all / Show less.
Disabled Send composites its disc and arrow once at 25% opacity; a custom button
style prevents native plain-style dimming from being multiplied in again.
`WorkingStatusTests` and `ComposerActionButtonTests` pin these states and paint.

## Faux record reuse

To reopen records across launches, create a directory inside this checkout's `.scratch/tmp` and set `LH_FAUX_LABS` to its absolute path. The launcher refuses paths outside that directory. With `LH_FAUX_LABS` set, its learning folder is `.scratch/tmp/learning` beside that directory instead of a fresh `.scratch/tmp/faux-learning-*` folder, so saved lessons persist across launches too.

```sh
mkdir -p .scratch/tmp/manual-labs
LH_FAUX_LABS="$PWD/.scratch/tmp/manual-labs" just app
```

Every faux launch copies the invented course `tides-5f3a9c21` (8 lessons, 3 parts,
2 milestones) into its learning folder, so the sidebar's **Courses** section, the
course page and lesson details are visible without a real build. It includes a lab
lesson, a lesson with no lab, one lesson that failed the check and one moved out of
the source order. Its goal, sources and lessons are invented; it is not a real
course or a quality check. **Start** on the next-lesson block scripts the first
lesson through two source-checked diagnostic questions (gravity and the positions
of both bulges), then offers **Begin teaching with these limits** because the
script has not measured both diagnostic bounds. Choosing it saves a qualified
assessment and a plan; after your approval message, the script runs one
prediction/teaching/check cycle and asks whether to review, go deeper or stop.
Answering that final choice reaches the scripted end, not a completed-course
state or an executed lab. The evidence quote comes from the lesson's archived
notes. **Course** in the toolbar returns to the page, which still shows the
lesson in progress and offers **Carry On**. Retry reply and Carry On use the
saved stage rather than restarting the questions; reusing `LH_FAUX_LABS` keeps
that attempt across launches. This is a fixed transport/storage fixture, not an
adaptive lesson or a teaching-quality check.

The course page recommends **Carry On** for an open attempt or **Start** for
the first unstarted lesson (milestone first, then the lessons in that milestone).
Lessons with gaps or a **Needs review** standing appear under **N lessons need
another look**, even during a retake. They also stay in their milestone lists.
Each milestone shows a done count and marks **Reached** only when saved evidence
shows every outcome. Active attempts are counted separately because a retake can
still carry prior credit. Finishing a retake without new evidence does not take
credit away or clear a review standing; later scored evidence can change it.
These are projections of saved evidence, not a certification of mastery.

**Reset or delete a course.** Open its course page and choose **Reset Course…**
or **Delete Course…** from the toolbar’s **More (…)** menu. Both name the
course and ask before doing anything permanent. **Cancel** is the safe default.
Reset removes that course’s attempts, conversations, results, scores and Already
Known marks, but keeps its course, level and archived sources. Delete also
removes the course itself; its sources stay in the shared archive. Neither
action deletes an unrelated course or standalone session. There’s no undo.

A successful reset stays on the course page and reads its recommendation and
progress again. Deletion returns to learning and refreshes the sidebar. An old
window or session cannot write new progress into the removed version. If the
course is busy, let its work finish before choosing again. If a saved Review
item or separate Practice session uses an attempt, the action is refused and
those records are kept; suspending Review does not remove its link. If the app
can’t confirm what was saved, use **Reload Courses** to check without resending
anything. If recovery still blocks the read, relaunch the app. A new course with
the old folder name is never selected automatically as part of recovery.
See [the removal contract and offline safety evidence](../docs/course-removal.md).

In an unstarted lesson's details, **Mark as Already Known** skips that lesson
in recommendations without giving it credit. While marked, both **Start** and
**Undo Already Known** remain available. Once an attempt exists, its state takes
precedence over the mark. Start uses the course version shown in the window;
claim and undo also use the displayed build. After a claim or undo refusal or
failed response, the app rereads the lesson without granting or removing a mark
locally or automatically sending another write. If the reread fails, retry the read before changing the
mark again. Built material stays readable if progress or claim storage cannot
be read, and the app does not treat missing data as zero progress.

A live lesson shows **Finish Lesson…** beside Carry On on its details page, and
**Finish Lesson** in the conversation toolbar; both ask first and send the exact
saved session and revision. Finishing seals the attempt and shows a dated
**Attempt result** with its own saved outcomes, quiet gap statuses and counted/excluded
disclosures. The faux script leaves the opening question unanswered, so a finish
without further answers is a **Finished with gaps** result, not a failure and not
a claim that the learner was wrong. **Take Again…** is offered only on the
finished result, asks for confirmation, and starts one successor; opening the
details never starts it for you. The dated result's verdict can differ from the
course's current standing; for example, a **Done** result can remain readable on
a lesson that **Needs review**. When present, **From teaching** opens selected
saved teaching excerpts, not a coverage or misunderstanding report. Older results
remain under **Past attempts**, each read by its own sealed session. A rebuilt
lesson that is not started still lists its older dated results, so a rebuild never
hides history. Past rows show their finished state and date, not a bare attempt number,
because numbering restarts in a rebuilt chain; the session selects the saved
result, and the summary has no build marker to claim. The conversation
toolbar's **Course** back button never finishes. A busy finish can be retried with
the same saved intent; a stale or already-finished attempt returns to the lesson
page to read the authoritative result. A 409 from Start or Take Again leaves the
lesson on screen and shows the backend's plain message beside its controls, even
when the reload lands on not-started or in-progress; it is never a silent no-op.
This is still a fixed fixture: the
dates, outcomes and gaps exercise transport and presentation, not teaching
quality.

Use learning entry and **Send** to try a goal-first faux session. The faux response is scripted around cache misses regardless of the
opening goal; it proves transport/mechanics, not goal-adaptive tutor quality. For the retained debugging path, choose **More (… menu) → Development controls** in the toolbar, choose **Create session**, dismiss the popover, enter a message, and select **Send**. Creation and opening do not start a turn. The same popover holds open-by-ID and the copyable current session ID. It creates a goal-first learning session. The window title uses the saved goal rather than the editable creation field. **Free recall** selects the recall mechanic at creation. The faux script asks one graded question and a preference question, then saves the assessment. The learning session then continues to a map, waits for an approval message, then exercises one prediction/teaching/check cycle. `LAB_BRIDGE_FIXTURE` is an explicit offline test message for curated lab reads and native lab choice. `MEASURED_RUN_FIXTURE` in the opening goal extends that path through an ungraded forecast, external-run instructions, missing logs, learner gap explanation and a tagged transfer check. Generated-client tests exercise both mechanics and reopen saved evidence/answers; presentation tests keep the typed forecast literal and the pending transfer collapsed. The script is intentionally fixed, not goal-adaptive. Interactive responses wait 1.5 seconds so composer **Stop** (or ⌘.) can be exercised. It does not evaluate the teaching method.

A lesson's details page also reads the lesson attempt's outcome evidence
(`GET /v1/courses/{course}/lessons/{lesson}/evidence`) for the active attempt only, separately from the lesson details and only there.
The course page makes no per-lesson evidence request and does not poll. Each outcome shows its score and the pass mark as labelled figures,
named as built only from counted answers, and one status (Shown, Not shown,
Unresolved). No
counted answers reads as absent evidence, not 0.00 or a fail, and an unresolved
outcome may stay unresolved after further correct answers. Counted answers and high-level exclusions sit
behind a disclosure that starts closed, and answer and question text is drawn as
inert text. A lesson with no attempt, an earlier unscored attempt, a read that
does not repeat the lesson's saved outcome texts and numbers, and a failed read
each read differently; a failed read offers Retry and leaves the lesson and its
Start/Carry On button intact. Evidence is never joined across lessons or course
builds. It shows nothing private: no answer key, grading explanation, private
rationale, pending question or lesson-completion state. The read is formative
and can change as the attempt gains evidence. It is read only for a live attempt;
a finished lesson reads its immutable result instead, so the page never joins a
sealed result to the current formative view. The faux course's lesson shows this
section after **Start** saves an attempt, but the scripted faux flow is a
transport/storage fixture, not a scoring or calibration check.

### Native menus and windows

**Change a shortcut.** Open **Settings → Shortcuts**, choose **Toggle Sidebar**, press the new keys and choose **Use Shortcut**. The current keys stay in the row until you confirm. A conflicting combination names the command that owns it and leaves both assignments alone. **Clear** removes the keys without disabling the command; **Restore Default** brings back the factory binding. These preferences are local to this Mac and separate from the tutor and course data. Shortcuts remains available without a backend connection.

Menu shortcuts follow the active window. In learner input, the focused field owns the action: Return can send a message, open a waiting check, or submit an answer. Select a command to see its alternate bindings. The single-line *Other* answer doesn't insert line breaks. **Submit Answer** rejects Option plus a printable key: WebKit can deliver a different character from the one the native recorder displays (for example, ⌥⌘J can produce `∆`). The existing modified Return bindings are unaffected. Escape still cancels dialogs and closes an expanded diagram. **⌘↑** and **⌘↓** glide to the top and bottom of the reading or course page. Scroll the trackpad or mouse wheel to take over. With macOS Reduce Motion on, the jump is immediate. While typing, they move the caret to the start or end of the text instead. Neither is a shortcut setting. Key equivalents elsewhere in this guide are factory defaults.

**Quick window check after rebuilding:** open two learning windows. In Settings change Toggle Sidebar to an unused combination. With each learning window in front, check the View menu and press the new keys: only that window should change. The old keys should no longer toggle it, and the toolbar button and Full Screen should still work. Reopen Settings and restore the default if you prefer it. No course reset is needed.

**File → New Learning** (⌘N) opens a fresh learning window with an empty goal,
matching the existing multiwindow scene. The current window keeps its session.
**Learning → Stop** (⌘.) calls the same Abort method as composer **Stop** and
is enabled only while the focused session runs. **Continue Stopped Reply** uses
the button's Continue method and gates, and is offered only for an aborted reply.
Settings defaults to ⌘,. Standard text editing and Tab traversal are not app shortcuts.
The session view publishes enablement booleans as focused scene values when its
observed state changes. Menu actions and buttons use one tracked task owner;
another action replaces that task, and leaving the session cancels it.

**Saved-learning sidebar.** Each window is a two-column split view whose sidebar
lists saved learning newest first in Today, Yesterday, Previous 7 days,
Previous 30 days, then month/year sections (system calendar and locale).
The existing title stays two lines with tail truncation. One 11.5 pt secondary
line pairs a decorative neutral dot with **Your answer**, **Reply stopped**, or
**Reply failed**, and a trailing short time today or weekday/date on older
status rows. Older idle rows have no secondary line. Full titles and
**Updated …** dates remain in help/accessibility. The sidebar is shown by default and
hidden with **View → Hide Sidebar** (default ⌃⌘S) or the toolbar
toggle; each window remembers its choice (`@SceneStorage`). The selected row is
the destination this window is opening/showing; selection commits before the
asynchronous open. Failure clears it and shows an explicit entry error; choose
the row again to retry. Choosing another row uses Resume's path: the
current session's watch closes (its draft is kept and a running turn keeps
running on the backend) and the row opens. Rows are disabled while a session
opens or a start is unfinished. The list is refetched when a turn ends, when a
question appears and after new learning is created; other windows refresh on
their own next trigger. Back keeps rows visible during background refresh.

**Delete saved learning.** Right-click any row and choose **Delete…** without
opening it. Right-click is the only session-deletion entry point; ⌫ / Edit › Delete
were dropped after ⌫ did nothing in the owner's live check (owner, 2026-11-15).
A standard confirmation names the session and warns that its
conversation, answers and review questions will be permanently deleted; **Cancel**
leaves it untouched. There is no Trash or undo. Delete is disabled during
Start/open, like switching rows. The backend stops a running turn first, removes
that record and its owned review items/attempts/receipts under the store lease,
then refreshes the list. Deleting the open session returns to entry; an open
watch in another window does the same with “This session was deleted.” Practice
sessions retain their own immutable material and continue independently; shared
PDF caches, settings and debug captures are untouched (decisions §52).

**Learning → Reload Saved Learning** (⌘R) calls entry reload in the focused
window, retaining rows during the request; it is disabled during a transaction.
Inline reload is reserved for foreground catalog-load failure, not Start/open
errors or a failed background refresh. There is no Open Recent menu.

**Switch measurement (synthetic offscreen, 2026-11-12).** On this machine,
a 1,000/10,000-item pure snapshot restore took 83.56/8,354.98 ms with linear
upsert scans, then 1.01/9.06 ms with the ID index (last-value/first-position
dedup semantics unchanged). With the production reader remounted by its
session ID, the indexed 20/2,000-text-item switches measured:

| Milestone after logical click | 20 items | 2,000 items |
| --- | ---: | ---: |
| Watch snapshot emitted | 0.3 ms | 52.2 ms |
| Snapshot applying | 105.5 ms | 53.8 ms |
| Initialized | 106.6 ms | 58.6 ms |
| Open completion | 111.5 ms | 69.0 ms |
| First accepted document measurement | 179.2 ms | 287.5 ms |

Selection now commits in the List binding setter, before these async milestones.
The post-open document tail was 67.7/218.5 ms; that includes WebKit
remount/load/render and native scheduling, not isolated WebKit CPU time.
The pre-index 2,000-item switch took 628.4 ms overall, including 328.7 ms in
snapshot application versus 2.7 ms indexed. These are single synthetic runs,
not network/live-history latency guarantees. The reader's ID reset remains:
removing it without resetting per-session scroll/follow state is not safe.
Capturing the native List in an unordered window yielded black cached content;
typography-only row/section captures do not verify live selection/material.

**Help → How the tutor works** opens a reusable nonmodal native window containing
the start screen's disclosure text. This is useful from a session without leaving
the lesson, and replaces the default unavailable Help Book action.

Start-screen titles read **Learning Harness**. Session titles use a single-line
projection of the saved goal (at most 80 characters); the saved text is
unchanged. The default window is 1036 × 800 pt, with the existing
480 × 420 pt content minimum. The WindowGroup keeps SwiftUI's existing defaults:
automatic restoration (subject to the macOS window-restoration setting) and
automatic resizing, which uses the content minimum for ordinary windows. The
premium pass changes the default size, rather than adding frame persistence;
the separate help window disables restoration at launch.
Apple documents that [scene restoration saves size and position](https://developer.apple.com/videos/play/wwdc2024/10148/)
and that [restored sizes take precedence over default sizes](https://developer.apple.com/documentation/swiftui/scene/defaultsize(width:height:)).
The defaults are documented in [restorationBehavior](https://developer.apple.com/documentation/swiftui/scene/restorationbehavior(_:))
and [windowResizability](https://developer.apple.com/documentation/swiftui/scene/windowresizability(_:)).

`SessionWindowPresentationTests` checks goal/lab title projection and the stopped
reply's recovery, running, connection, pending-command, question and assessment
gates without ordering a window onscreen. Actual menu invocation, focus between
multiple windows, shortcut handling in native text fields and quit/relaunch frame
restoration still need owner-assisted verification; these tests do not prove them.
`SessionCommandActionsTests` verifies observed enablement snapshots and shared-task
cancellation/replacement for Stop and Continue without moving desktop focus.

## Durable initial Start (probe plan step 5)

Session-internal `DurableStart` owns the per-window durable memory/unknown-write
knowledge, guarded persistence and persist/create/check/send/open/clear protocol.
`LabEntryModel` keeps catalog/selection, busy/refresh coordination, introduction,
error/loading copy and navigation. Its observable forwarding still tracks the
nested core. Resume writes and development rechecks use that same durable owner.

`StartOwnership.shared` is the single production main-actor pool across windows,
keyed by canonical store/create identity. Tests can inject a pool for an independent
fake fixture group; production does not allocate one per window. Recovery is awaited
in the caller's task, not detached. Ownership spans suspension, completed-elsewhere
catalog refetch/validation, open, cancellation checks, current+clear persistence and
one synchronous entry-publication callback. Waiting feedback ends when acquisition
exits; release wakes all waiters, handing unfinished recovery on only when the
owner task is cancelled (not merely when an operation throws CancellationError).
This is a locality/testability extraction, not a new durability or retry policy.

Before any create/send request, the app atomically saves one bounded Start intent
(create UUID, command UUID, start kind `learning`, mechanic, exact opening text,
then the returned session ID), versioned 2. A pending selected-lab Start left by an
earlier build (missing version, version 1, or kind `legacyLab`) is ignored, including
an explicit version-1 intent written during recovery with or without a returned session ID:
it is never created, checked, sent or converted into learning, and the remembered current session is
kept (`docs/decisions.md` §21). It lives in
`~/Library/Application Support/LearningHarness/entry/<storeId>.json`, alongside a
single current-session ID, not a second history/draft store. Files are private
inside a mode-0700 directory. Atomic replacement is process-crash recovery, not a
power-loss durability claim.

Catalog `config.storeId` is SHA-256 of the learning folder's real path. This is
the minimal backend metadata needed because launch ports/tokens change, lab
slugs may overlap and the app must not recover a live Start into a faux learning folder.
It exposes no raw folder path. Moving the learning folder changes its scope; replacing
content at the same canonical root intentionally keeps that scope. Symlink aliases
of the same root share it. Resume validates the remembered ID against the catalog.
The former unscoped SceneStorage ID is not migrated. Preview startup inspects
entry state without recovering a Start or changing remembered state. A pending or
unknown Start blocks preview auto-open just as it blocks development open-by-ID.

An unfinished Start is the **only** automatic send-on-launch exception. Recovery
reuses the original create ID and command ID/payload. It checks authoritative
acceptance before sending a missing opening. A lost receipt, failed status check
or failed open keeps the intent and offers Retry; no fresh-ID substitute or
discard is provided. Other windows cannot overwrite
an intent changed since their last load. The launcher supports one app/backend
process; cross-process entry-file coordination is not provided.
Within that process only one window at a time recovers a given Start. Another
restored window keeps its controls disabled and shows **Another window is restoring
this start…** while waiting. When the owner releases recovery, waiting windows wake:
a successful completion refetches the catalog so Resume names the completed
learning, without sending again. An ordinary failure preserves the pending Start
and offers explicit Retry; it does not make each waiting window retry the failed
operation. Only a cancelled owner hands recovery to another window, using the
exact saved request and IDs. Closing the window stops waiting and leaves the
owner's recovery running. Recovery resumes from the release signal.

Development create/open is gated by the same entry state in both native enablement
and the programmatic transaction. Active recovery, any unfinished Start, unreadable
entry state, or a possibly-replaced failed write blocks switching sessions. The
transaction re-reads durable state and holds the entry gate through create/open;
copying the current session ID remains available. Cancellation cannot publish a
late session handoff or clear an unfinished intent.

Before any recovered opening is checked or submitted, its session ID must match
the creation identity. `SessionID.forLearningCreation` mirrors
`packages/record/src/ids.ts`: `learning_` followed by the first 32 lowercase hex
characters of SHA-256 of the compact JSON array `["learning", createId]`, using the
UUID string actually sent by the generated client. Untagged session IDs are invalid.
Mechanics are checked for creation-payload conflicts rather than changing the ID. Real faux-server integration checks parity. A mismatched
stored session is preserved and refused, not sent into; a saved-but-missing
session is not recreated.

`POST /v1/sessions/{id}/commands/check` accepts the existing Command body and
returns `{accepted: boolean}`. It runs read-only in the same acceptance lane as
submit, matches the saved payload fingerprint, returns 409 for ID reuse, and
never replays input or continues an interrupted turn. Authentication and normal
typed session/storage failures apply. This narrow reusable contract addition
supplies evidence absent from snapshots and is reused by ordinary session recovery.
A false check is a point-in-time
observation; subsequent submissions must still reuse the same ID and exact payload
to remain safe against an earlier in-flight request.

Learning receives a goal-derived probe/material prompt. Neutral v2 records are
stored in `<learning>/lessons/`, as mode-0600 JSON files. The kernel store lease locks the learning folder; sharing labs with another learning folder does not conflict. Old `<labs>/.learning-harness` records are left untouched, not listed or opened by ID, and still refused by tutor file tools. The labs folder now serves specs only. Learning titles are bounded local projections of the saved opening, not model
generations. Invalid/unsupported neutral files are counted and omitted from
listing without repair; unsafe metadata directories are refused, not followed.
No ordinary-draft/history duplication or course-content editing is added.
Use **Learning** in the session toolbar to return to entry; it disconnects the view,
not the tutor run. **More (… menu)** holds Reconnect and Development controls
(create/open-by-ID/copy-ID); composer **Stop** or ⌘. calls Abort. These actions,
uncertain-command controls and faux previews remain available.

## Live practice

From a saved learning session with a plan, choose **Practice** in its toolbar. The action is disabled during tutor work, an open question or unresolved recovery. It creates a separate saved practice session from a fixed snapshot of that learning session's plan, assessment and tutor prose; it does not change the original learning session or claim every plan node was taught.

The Problem card shows only the statement. **Your thinking → Submit thinking** is one channel for working traces, claimed answers, questions and requests for hints; Return sends and Shift-Return adds a line. Hints arrive as tutor prose and leave the problem active. The committed model solution remains backend-private until a successful **Concluded** result shows the original solution, verdict and outcome. **Metadata** exposes the saved mode, targets, hint rung, miss class and retest flag only after conclusion.

Between problems, ask about the last one or choose **Next problem** when ready. No automatic next problem is posted by conclusion. Ask to stop an active problem through the same thinking field; there is no separate dismissal keyboard shortcut. Retests, interleaving and one-rung hints follow the copied doctrine, not a deterministic scheduler or mastery score. The blind fairness checker, spaced review and a knowledge graph are not part of this slice.

Practice creation reuses the durable Start protocol, persisting its exact source id before the create request. Lost replies/restarts reuse the same creation and command ids. Ordinary practice submissions use the existing uncertainty, Reconnect (in More), Continue, Retry and composer Stop / ⌘. behavior. Practice rows appear alongside learning in the saved sidebar and indicate when a problem is waiting for the learner.

`just app-preview practice` prepares a synthetic learning plan and separate active practice problem through normal backend APIs. Its preview test checks the real source-grounded probe/plan/create path without launching a window. Swift model/wire/durable tests and the production offscreen reader cover the thinking/hint/conclusion/reveal/pause; the generated-client faux journey exercises both HTTP and SSE. None is a real-provider or live-window acceptance check.

## Prepared question preview

`just app-preview question` builds the Debug app and opens a throwaway choice session
directly at the existing faux question, without using the development popover.
The launcher submits Start through the session API, waits for the settled event
(with a 15-second feed timeout), verifies a saved pending probe, then passes its ID
in `LH_FAUX_PREVIEW_SESSION`. The app uses its normal open path; it does not send
another message or overwrite the remembered session during preview startup.

The auto-open branch is Debug-only and also requires the launcher's
`LH_SWIFT_INTEGRATION=1`. Ordinary `just app` and `just app-integration` clear the
preview ID. Preparation failure stops the backend without launching the app.
Records use the same scratch-directory restrictions as the ordinary faux launcher.

This is the real rendering surface, not a mock UI or a screenshot framework.
It bypasses creation UI and does not prove physical label hit-testing. The default faux options are plain strings, so neither preview exercises long Markdown, math or descriptions inside open option labels; their wrapping and label hit-testing need a fixture that adds them.
The default background launch preserves the frontmost app; macOS may still
change window placement. Background validation must not move, resize or focus
the window, inject keys, or change AeroSpace.
Inspect exact-window screenshots and report unsupported background actions.

### Long scrolling preview

Run `just app-preview scroll` for 32 numbered passages and a saved probe with a
large **Why** disclosure. A **Renderer checks** section at the end adds a sequence diagram, intentional diagram failure, wide table, currency/math and blockquote samples for light/dark and narrow-window inspection. It prepares and answers that probe through the ordinary
session APIs; the app opens with no pending question and the composer available.

From another terminal, run `just preview-append` to append eight more numbered
passages without touching the app's composer. The helper uses the ordinary backend
message endpoint. It prints a command UUID; if delivery is uncertain, reuse that ID
with `just preview-append <uuid>` rather than generating a duplicate command.

Only scroll mode creates `.scratch/tmp/scroll-preview-control.json`, exclusively
with mode 0600. It contains the loopback port, preview session ID and private bearer
token; do not display or commit it. The helper refuses symlinks, nonprivate files,
invalid fields and redirects, and always targets 127.0.0.1. Normal launcher exit
removes it. A crash can leave it behind: after confirming no scroll preview is
running, remove that specific file before relaunching. A second scroll launcher
refuses to overwrite it.

You can also send a message manually through the composer.
Nothing appends on a timer. Opening/closing Why changes document height without
changing the saved answer. This supplies repeatable growth for scroll checks without
new server endpoints or production controls.

Debug builds add four accessibility-only buttons over the reading view: **Scroll
to top**, **Scroll up a page**, **Scroll down a page** and **Scroll to bottom**.
They are invisible and not clickable; background automation presses them when a
window can't take scroll events (for example on a hidden AeroSpace workspace).
They move the page like a reader, so following resumes only at the bottom.
Release builds omit them.

Background automation must still respect tool visibility checks. If the composer,
scroll area or an offscreen disclosure cannot be operated semantically, report the
blocked check rather than focus the app or inject input. The fixture does not itself
prove real trackpad behavior or anchoring above an offscreen reading position.

## Probe reading surface

The presentation uses a compact native toolbar and a centered reading column capped at 980 points, shrinking with the window, with no enclosing question card. One persistent WebView holds history, saved answers and the assessment. Only the first unanswered question is shown natively below it; sibling questions advance after authoritative answers or skips, with the existing backend deciding when the tutor resumes. In the message composer, Return sends when sending is enabled and the text is nonempty; Shift-Return inserts a newline. The message field and Send are hidden while a question is pending. Return in **Your answer** / **Your thinking** submits only when the card can submit; Shift-Return inserts a newline and ⌘/Ctrl-Return also submits. Return in **Thinking while reading** still opens a collapsed check. Single-choice answers use real HTML radio inputs; multiple-choice answers use real checkboxes in one dedicated open-list WKWebView fragment (decision §51). Stem/details remain read-only fragments; confidence, thinking, typed answers and actions stay native. Confidence retains the six existing stops and 50% default. Submitted reasoning is labeled **Your thinking**; **Why** reveals the saved probe key and explanation, and recall exposes the tutor's committed answer separately. The read-only conclusion is **Your starting point**, using the existing per-strand data.

The app follows system appearance. The owner accepted light and dark rendering, appearance switching and narrow windows on 2026-11-05; layout constraints and reasons are in `docs/decisions.md` §3.

### Completed-answer review and streaming repair

The follow-up in `docs/learning-ui-repair-plan.md` groups completed exchanges
without changing native open-question controls, grading or records. The learner's
selection and saved correctness are marked together, alternatives stay visible,
confidence is subordinate, and both thinking channels have legible labels.
Ungraded and recall answers receive no client grade; Other is a selected row.
Why/committed-answer disclosures remain closed by default and survive snapshots.

The existing WebKit renderer reuses unchanged Markdown blocks and diagram slots.
Incomplete streamed Mermaid fences wait without displaying source; changed
diagrams keep the old SVG until replacement is ready. Actual parse failure shows
an explanation and source. A bounded appearance/source cache rebases SVG IDs and
local references per insertion. Streamed tutor prose keeps its message section
identity and accessible authorship on save; ordinary You/Tutor labels are no
longer visible. Learner messages use the quiet outlined strip in DESIGN.md.
In-flight appended prose is paced using Paseo's 150 ms backlog horizon / 60 Hz
limit, with immediate completion/history and plain append under Reduce Motion.
Height-changing reveal commits post current generation/revision geometry in
addition to ResizeObserver; native alone decides following/anchoring.
No teaching prompt/tool or record format changes.

`LessonContentTests.completedReviewsKeepChoicesVerdictsAndThinkingReadable`
renders synthetic saved cards using the production WebKit/CSS in light/dark at
480/980 pt, checks layout/contrast and writes disposable captures to
`.scratch/tmp/answer-review/`. These are not pixel goldens, real-session captures
or native-window acceptance. `StreamingRenderingTests` exercises long deltas,
incomplete fences, finalization, caching, selection/anchor preservation and stale
source/theme/section results. Existing offscreen native-scroll tests still apply.
The owner should check the repaired history/window without repeating the probe;
no running-app/trackpad or real-provider verdict follows from the offline tests.
Reference-folder access remains a separate, unimplemented pass.

The open question uses full-width neutral outlined choice rows in one HTML fragment.
Real inputs retain radio/checkbox semantics and browser keyboard selection; CSS ink
ring/dot and box/tick styling keeps both selected and unselected glyphs visible
even in inactive windows. Glyphs align to the first line of wrapped/rich labels. The six-stop confidence
slider is ink-tinted. **Your answer** and **Your thinking** use shadow-free composer-family
fields; **Submit answer** is a neutral ink capsule and **Skip question** a quiet text
button, not a link. All answer paths share a latest-DOM-input barrier before the
native submission is formed; native state stays authoritative. Patches retain Other's
DOM, caret and composition; reload/card switches restore the native draft. Card identity,
navigation generation and input revision reject stale events.
No general Return-to-submit hint is shown. **Your answer** / **Your thinking** submit on
Return (also ⌘/Ctrl-Return) only when the card can submit; Shift-Return inserts a newline.
Inline **Other** still submits on Return.

### Behaviour to preserve

Keep these when changing the UI; each is existing, tested or owner-approved behaviour.

Questions and saved content:

- Backend option order is authoritative; selected values submit in content order. Single-select replaces, multi-select toggles.
- **I don't know** clears selected options and omits confidence; choosing an option clears it and keeps the prior confidence position.
- Recall requires nonempty trimmed text, submits no confidence and gets no client-side grade.
- Ungraded questions keep free-text, single/multi-select and **Other…** semantics, including keeping typed Other text after deselecting it.
- Optional thinking submits with the answer; it is not a separate clarification message.
- Skip needs no answer, resolves the question and reveals no key. Submitted cards stay locked.
- Results come only from authoritative saved answers and reveals: probe selections, correctness, correct options, explanation, confidence and thinking; recall answer and committed answer; ungraded text, selections, Other and thinking. Never fabricate a grade or show an unrevealed answer.
- Card identity is reused across snapshots so drafts survive.

Session and recovery:

- Keep the existing enablement gates for Send, Answer, Continue and submission locking. Only lifecycle events establish running or idle, never HTTP acceptance or a question's arrival.
- Keep creation and open errors, Retry creation, open by ID, the copyable session ID, More → Reconnect, composer Stop / ⌘. while running, explicit Continue and uncertain-command recovery reachable.
- Retries resend the original command ID and exact payload after reloading saved state; there is no discard or new-ID substitute and no automatic retry layer. Known acceptance followed by a failed reconnect stays accepted; a definite rejection keeps the input and adds no history.
- Opening or reconnecting never continues an interrupted turn. Abort does not delete an idle pending question.
- Goal-first learning continues through the durable teacher handoff described above. Opening history never starts a tutor request.

### Reply and submission recovery (probe plan step 6)

A saved provider failure offers **Retry reply**, using Continue over the saved
conversation, not another learner message or answer. The snapshot and agent-end
recovery states distinguish provider failure, a manually stopped reply, and a
crash-interrupted turn. Resume/Reconnect only restore state. A crash offers explicit
Continue; Abort offers Continue stopped reply, not Retry reply. Pending questions
and the read-only assessment retain precedence. Completed messages and answers
remain saved; partial streaming text without a message-end is not persisted.
Recovery errors use safe app text rather than arbitrary provider exception details.

After an uncertain submission, Send, answers and reply recovery stay locked.
**Check saved command** reloads history and asks the authenticated command-check
endpoint about the original ID and exact payload. Accepted commands are reconciled
without another POST. Only a negative check exposes **Retry the same command**;
that separate click checks again and resends the unchanged ID/payload if still
missing. Check failures (including ID conflicts) remain locked. There is no discard
or new-ID shortcut. A delayed original POST is protected by normal idempotency, and
known acceptance never becomes a resubmission after a failed reconnect.

No automatic model retry layer is added; the installed Pi/provider retry policy is
unchanged. The existing single read-only stream reattachment is transport recovery,
not a request to rerun the tutor. Ordinary uncertain commands and drafts remain
window-memory only, except the durable initial Start intent above.

Offline verification covers returned and thrown provider failures, reopen without
a turn, exact-payload checks, delayed original acceptance, cancellation/session
switches, question drafts and final answered-card reconciliation. The generated
client also exercises failure/retry against the actual faux server. Native visual
inspection and real-provider recovery remain unverified; no GUI or live credentials
are used by these checks.

## Queued messages while the tutor works

The message field remains available while the tutor is working. Send saves a
message into the session queue; a quiet right-aligned line waits above the field
until the next tutor step receives it. The composer card has 14 pt corners and contains
a neutral circular Send; with an empty field during work it becomes **Stop**
(same Abort action as ⌘.). Typing restores Send for queued input. Return with
an empty field never stops the turn. The line's dismiss button removes only
undelivered input, with the same saved command-receipt/recovery rules as Send.
Delivery moves the exact message into history. A dismissal that loses the race
with delivery cannot remove history.

A pending question still owns input: answer or skip it through its card. A
message accepted while the turn is live, just before the card appears, waits
behind it rather than being rejected or treated as an answer.
Messages already waiting remain visible and dismissible behind that card and
ride the next answer run. Waiting messages survive backend restart, Abort and
provider failure. Reconnect never runs them; Continue/Retry reply or the next
explicit learner run delivers them. A message that missed the final delivery
poll offers explicit Continue rather than silently starting another reply.

Offline tests cover these rules; real-provider responsiveness, native appearance
and hands-on accessibility acceptance remain unverified.

When work is live, the single 14 pt status line prefers **Writing a question…**
when known, otherwise **Working…**. Its 6 pt dot has a finite 400 ms beat every
5 s and its text a restrained 1.8 s shimmer. Reduce Motion makes both static;
Connecting/Disconnected retain their existing half-second connection rule.

**Jump to latest** floats above the composer stack only when the existing
scroll-follow policy is suspended and newer content arrived or the tutor is
running. Pressing it moves immediately to the bottom and resumes following.
The capsule alone has a short entrance/exit transition; the scroll never
animates. Disclosure expansion/closing holds the clicked row even from the
bottom, suspending follow unless the held position is still at bottom.

## Checks

- `just app-test` prepares local web assets and runs Swift Testing.
- `just app-integration` starts the actual v1 server with Pi's faux provider and runs generated-client choice and recall journeys through HTTP and SSE. The faux launcher explicitly grants one synthetic reference note under its throwaway labs folder; the scripted new-policy journey discovers and reads it, saves a diagnostic brief, checks the exact question/private answer through a separate no-tools request, publishes receipt-bearing diagnostics, concludes and reaches the teacher plan. The same run marks a disposable course lesson Already Known, checks that it is skipped without credit, checks a stale-build refusal, undoes the mark, then starts a marked lesson anyway. It finishes the attempt, replays the exact finish, retakes it once and checks that its earlier dated result stays readable. The journey uses only the scratch learning folder. It never auto-grants a real folder, downloads semantic PDF weights or calls a live provider.
- `just app-build` prepares assets, generates the Xcode project, and builds the macOS app.
- `just check` runs all existing backend and spike gates, plus these checks and strict authored Swift formatting.

Question fixtures share the bounded 20 s `waitForQuestionCondition` production-signal wait; native field setup keeps its placeholder, enabled and settled-opacity predicate rather than adding a paint delay. Native input suites use `.exclusiveFieldEditor` as well as `.serialized`: SwiftUI shares one field editor across never-shown windows, so another suite can steal first responder across an await. `FieldEditorOwnershipProofTests` documents that boundary. Choice-list pixel assertions use the real choices WebKit view's after-screen-update snapshot: the glyph and label share that viewport. Mixed native/WebKit `cacheDisplay` captures remain visual evidence only; they can omit WebKit layers even after DOM/font and paint readiness.

Direct `swift test --package-path app/Package` works after `just app-resources`. The package manifest fails with that instruction when its generated web assets are absent. Generated Swift and copied web assets are not committed.

`CoursePageScrollTests` traverses a 205-lesson production course page down and back
up in a never-shown native window, both with ordinary progress and with all 205
lessons also listed under Needs another look. The test visits every row in both
lists, checks one page read and no evidence reads, and guards against eagerly
creating a whole section with per-instance row-body counts, not time thresholds. [Course scroll measurements](../docs/course-page-scroll-performance.md)
record the Debug/Release before-and-after evidence and the remaining fast-jump and
real-window acceptance limits.

`CourseEvidenceCaptureTests` renders the production lesson page with synthetic
subject-neutral evidence at 1036 and 480 pt in both appearances: closed and
opened evidence, no attempt, an earlier unscored attempt, a failed read, 300
exclusions and an unbroken answer token. It also hosts the production course
page and asserts it makes no evidence request. `CoursePageCaptureTests` captures
course progress and the claimed lesson's Start and Undo controls at the same
widths and appearances. `CourseAttemptCaptureTests` includes a Needs review
lesson with a dated Done result, live finish controls, dated gaps, an opened gap
disclosure and past attempts. PNG files are under `.scratch/tmp/ui-validation/`.

`CourseClaimModelTests` checks mark/undo, stale-build recovery, failed writes and
failed reloads without local grants. `CourseAttemptModelTests` covers retry,
conflicts, result scoping and a failed open. The generated-client tests cover
paths, bodies, conflict codes and DTO mapping. `LiveBackendTests` runs the
scratch-only claim → undo → start → finish → retake journey against the real
faux server when `LH_SWIFT_INTEGRATION=1`.

`CourseRemovalLiveBackendTests` uses a nonce-named target and sibling
provisioned only by `just app-integration`, in a new scratch root (ignoring
`LH_FAUX_LABS`). The Swift subprocess receives the fixture IDs, not a
filesystem path. It cancels Reset and Delete independently without submitting
either, makes a confirmation stale from a second connection, resets through
the generated API, observes terminal deletion on the old attempt’s watcher
and refuses an old Start. It then discards one genuine successful response
before the model sees it, checks read-only recovery, and explicitly selects
the course again to delete it. Sibling claims and a connected standalone
session survive. The launcher checks that the original archive files and
sibling/shared publications are byte-identical, and the target folder is gone.
The first-five report CLI also refuses a valid pending reset intent with a
nonzero code, no report, and no byte changes. No owner data or inference is used.

`CourseRemovalModelTests` exercises independent Cancel paths, busy, stale and
uncertain writes, failed reload, invalidation of late cached data and same-slug
nonselection across course versions/roots. Its `course-removal-reload-*` PNGs
in `.scratch/tmp/ui-validation/` show read-only recovery at 480 and 1036 pt in
both appearances. The scroll test also checks that reset keeps the course
scroll view and does not jump to the top. These are offscreen captures and
disposable-data checks, not a running-window or owner acceptance check; actual
menu/alert interaction and keyboard focus are not exercised.

## Target ownership

`API` is generated from the symlink to `contract/openapi.json`. `Connection` maps generated values into domain IDs, events, actions, and failures. It owns authentication, readiness, and OpenAPIRuntime's SSE decoder.

`Questions` owns card presentation and per-window drafts. It preserves backend option order and never computes a grade or answer key. `Session` imports Connection and Questions, not API. Its reducer replaces history on snapshots and upserts stable IDs. Only lifecycle events establish whether a turn is running. The app target owns the window and connection setup.

`SessionModel.reading` assembles the ephemeral `SessionReadingContent` projection,
including progress identity, map position and session-local disclosure state.
Reading presentation and answer eligibility share the first-unresolved-card
selector without building document sections in the answer gate. Saved-section
IDs and logical-entry disclosure routing live beside the projection; the model
still owns the card cache and the separate per-session disclosure sets. Reading
does not restore cards or mutate drafts, results or disclosure state.

The approved sketch gained `retryPending()`, derived readiness and command properties, domain initializers, and the shared `LessonContent` view. There is no discard operation for an uncertain command. Recovery reads a replacement snapshot and checks authoritative acceptance before enabling an explicit retry of the original command ID and payload. A rejected send adds no local history. Known acceptance followed by a failed reconnect is reported as accepted, not as a new command to send.

Unsent drafts and uncertain command IDs survive reconnects and session switches within a window. They are not persisted across app termination, apart from the bounded initial Start intent described above. Saved answers, reveals, and history come from the backend after restart.

## Offscreen scroll integration tests

`app/Package/Tests/WebKitTestSupport/BoundedWebKit.swift` is the single bounded
WebKit callback wait and JavaScript-adapter implementation for QuestionsTests and
SessionTests. This internal SwiftPM support target has no product or shipping
consumer. Questions' bundled-page/navigation fixture stays in
`Tests/QuestionsTests/OffscreenWebPage.swift`; Session's readiness and
quiet-geometry polling stay in `Tests/SessionTests/OffscreenReadingHost.swift`,
separate from callback settlement.

The never-finishing-script deadline test asserts the deadline-specific error, not
an upper wall-clock bound on the test caller resuming. Main-actor scheduling is
not hard real time: a controlled six-second runner suspension reproduces the old
five-second assertion failure while the native deadline still settles correctly.
Cancellation, late callbacks and first-settlement behavior have separate tests.

Native screenshot OCR uses Vision's async `RecognizeTextRequest` through
`Tests/WebKitTestSupport/TextRecognition.swift`, explicitly off the main actor.
Synchronous OCR blocked other offscreen fixtures' view tasks and deadlines under
CPU load. The answer-typeface comparison captures once its fragment layers have
fully arrived, then recognizes that immutable image once. It previously compared
the first recognizable (sometimes very faint) frame and could either miss the
label entirely or compare OCR boxes from different fade phases. The original
font-width and leading-inset assertions and their tolerances are unchanged.

A separate diagnostic caught Vision returning widths 91.9 and 99.2 pt for
pixel-identical 16 pt native labels (after a 1 pt row-y translation). Repeating
Vision on each saved full PNG produced stable results, both alone and under CPU
load: its boxes depend on image context, not only the label's glyph pixels.
The typeface comparison therefore uses Vision only to locate the text, then
`Tests/WebKitTestSupport/TextInkBounds.swift` measures actual non-background ink.
It uses the same 3% contrast cutoff as the existing native leading-edge test,
rejects empty or horizontally clipped locators, and keeps both 5 pt comparisons.
Synthetic locator-padding tests and a 13 pt font mutation protect the measurement
and the original regression independently.

`swift test --package-path app/Package --filter OffscreenReadingTests` hosts the
production SessionView and real WebView with an in-memory session feed. It creates
an NSWindow but never orders it onscreen, makes it key, or activates the app.
It sends no desktop input and changes no window-manager settings.

An unattached NSHostingView rendered content and emitted geometry but did not
execute SwiftUI's bottom-scroll request. Attaching it to a never-shown window
allowed that request and native clip-view movement to complete. Tests cover
long-content rendering, append-at-bottom, scroll-away followed by viewport shrink
and append, return-to-bottom resumption, and growth above an unchanged passage.
Readiness waits are predicate-driven with an eight-second deadline, not fixed
restoration delays. Hidden-window cases are serialized and each host/feed is torn
down after its test.

Tests scroll through `OffscreenReadingHost.scrollNatively(to:)`, which first lets the
main queue drain. A programmatic `ScrollPosition` scroll queues a main-queue block
(`HostingScrollView.updateAnimationTarget`) that applies the same target again; a scroll
that runs before that block is undone. Scrolling the clip view directly made
`growthAboveUnchangedPassagePreservesItsViewportPosition` fail about 1 run in 7 to 22.
`scrollQueuedBeforeBottomFollowLandsIsKept` scrolls in that window and fails without the
drain. Whether real trackpad input can land in that window is unknown; SwiftUI does not
document the step.

The titled test window has a nonzero top inset. Bottom detection now compares
content height with the visible rect in the same coordinates; point-scroll requests
convert back to SwiftUI's inset-relative position. The tests exercise both directions
of that conversion. The app's exact compact-toolbar configuration, trackpad gestures,
momentum, appearance and all possible asynchronous reflows remain outside this fixture.

The same suite's `siblingQuestionWaitsForFragmentsBeforeArriving` samples the
real fragment layers at 0/50/100/150/250/500/750 ms after a probe sibling swap
and a check reveal, alongside DOM readiness. It multiplies ancestor opacities
rather than assuming SwiftUI puts the fade on a particular backing layer.
`swift test --package-path app/Package --filter ReadyQuestionArrivalTests` checks
the one-second failed-fragment fallback, ready-triggered fade, 4 pt render-only
rise and unchanged layout, including instant Reduce Motion. It passes the motion
preference directly to the production modifier: the public SwiftUI accessibility
preference is read-only, and tests must not change the owner's system setting.

Neither test now requires a sampled mid-fade frame: async DOM probes and runner
suspension can span the whole fade while it still paints correctly. Instead,
`ReadyQuestionArrivalClockTests` wraps the real arrival site's animation using an
internal identity-default transform and public `CustomAnimation`, holding its
start/middle/end times explicitly. It asserts the actual intermediate opacity,
the system curve and the Reduce Motion bypass, not merely a policy constant.
Removing the scoped animation at that site or ignoring Reduce Motion makes the
binding test fail. The original hidden-until-ready, final-visible, rise and
unchanged-layout checks remain; no private hosting clock, delay or tolerance was
added to production.

`answerHandoffTimeline` keeps exact fragment and spinner footprint checks in the
native scroll document's coordinates. Bottom-follow can move the clip view after
SwiftUI reports the next column geometry but before AppKit installs the page's
new frame; viewport-relative rectangles then translate without any control
changing size or position in the document. This caused the same intermittent
assertion on main `519ab75` and the web-reading branch (2/10 full SessionTests
runs on each). `heldFootprintIgnoresScrollingButDetectsControlLayoutChanges`
reproduces that translation synchronously and still detects a one-point control
move or resize. Card retention, spinner presence, and column collapse/overshoot
checks remain unchanged; no timing delay or tolerance was added.

### Scroller-style coverage and known handoff defect

The reader's native viewport is not always the window width. With overlay scrollers,
480 pt minus the two 28 pt gutters leaves a 424 pt page. A visible legacy scroller
uses AppKit's style-specific width (17 pt on the current SDK), leaving 407 pt.
The 980 pt column cap still applies. PDF and web-result presentation tests exercise
both styles, both appearances and narrow/wide windows; width expectations use
`NSScrollView.contentSize(forFrameSize:…scrollerStyle:)`, not the measured page or a
hard-coded scrollbar allowance. The original wrapping, clipping, contrast, retained
bytes and disclosure assertions remain.

`OffscreenReadingHost.setScrollerStyle` sets only the mounted reader's public
`NSScrollView.scrollerStyle`. SwiftUI reassigns the preferred style on later updates,
so a test-only KVO observer reasserts the requested style synchronously. A one-shot
setter was accepted but silently reverted overlay tests to legacy before Submit.
The observer is released on host teardown; neither the owner's preference nor any
process-wide defaults are changed. Tests assert the actual style, and
`readerUsesNativeViewportWidthInBothScrollerStyles` covers fitting → overflowing →
fitting content at 480, 1036 and 1200 pt. Overlay keeps the same width throughout.
The minimum-window question test checks wrapped stems/options and real HTML radio,
checkbox, confidence and field containment at 480 × 420 pt with either style.
Native offscreen captures are `scroller-{overlay,legacy}-480-{short,long}.png` in
`.scratch/tmp/ui-validation/`; PDF captures also name their scroller style.

**Known app defect, not flaky timing:** in `answerHandoffTimeline`'s single-question
legacy case, the message composer returns on the authoritative result and shortens
the viewport before the measured review handoff. The legacy scroller appears;
held native fragments become one native gutter narrower while their origins,
heights and pending spinner stay unchanged. This violates the existing hold-size
contract in `DESIGN.md` Motion. Only the exact gutter-width loss is a known issue:
all other footprint changes still fail normally, as do removal-before-measurement,
collapse/overshoot and every overlay/batch assertion. `withKnownIssue` expects this
one legacy failure and reports an unexpected pass if it is repaired; it is not an
intermittent allowance, disabled test or widened tolerance.

A persistent legacy gutter (`autohidesScrollers = false`) was investigated but is
**not shipped**: the clip narrowed immediately while SwiftUI kept its first,
wider content proposal until the next model update, so the handoff still resized.
Earlier attachment and explicit hosted-document layout invalidation did not fix
it. `scrollIndicators(.visible)` still autohides a fitting legacy scroller; content
margins configure insets, not a style-aware stable gutter. A stable-gutter repair
needs further native layout work and an owner choice: an always-present legacy
track versus autohiding with the visible resize, or a separately implemented
reservation-only layout. The fixed composer is also wider than the scrolling
column while a legacy scroller is present; that alignment choice is separate and
unchanged. No running window, physical mouse/trackpad or live model was exercised.

## Scroll-follow diagnostic trace

To trace reading-surface scrolling, quit the old preview and launch:

```sh
LH_SCROLL_TRACE=1 just app-preview scroll
```

Read `stderr.log` in the printed `Faux app logs` directory for the trace and
native runtime diagnostics; `stdout.log` holds the launcher/server output.
The Debug app traces only when both `LH_SCROLL_TRACE=1` and
`LH_SWIFT_INTEGRATION=1` (set by the faux launcher) are present.
Lines prefixed `[reading-scroll]` record a reader-instance identifier, sequence,
uptime, geometry, phase transitions, the bound SwiftUI edge/point and user flag,
policy state, and app-issued destinations. Geometry lines also include raw content
offset, insets, content/container sizes, bounds and visible rect so coordinate
normalization can be checked independently. They contain no conversation text or
credentials. Logging does not change the follow policy or issue extra scrolls.
It is synchronous diagnostic logging, not a performance measurement.

Why the follow policy works as it does is in `docs/decisions.md` §2.

## Local content renderer

Native SwiftUI controls own selection and submission. WKWebView renders Markdown, LaTeX and conversation diagrams. Marked 18.1.3, KaTeX 0.19.1 and Mermaid 12.3.0 are exact development dependencies. `scripts/app-resources.ts` copies their browser files, fonts and licenses into ignored SwiftPM resources. Mermaid loads on demand only when conversation history contains a Mermaid fence, not for current-question fragments.

Model text reaches JavaScript through `callAsyncJavaScript` arguments, not source interpolation. Raw HTML is escaped. Markdown links render as text and images render as alt text. CSP blocks network requests, frames, images, and form submission. Navigation is restricted to the bundled document. KaTeX runs with `trust: false`, bounded macro expansion, and bounded sizes. The conversation renderer updates stable-ID sections without navigating; generation/revision-tagged, coalesced measurements size the document. Saved-answer disclosures retain their per-card state. Small read-only WebViews remain for the current question's stem/details; one separate
interactive fragment holds its entire open choice list, including I don't know and Other. Vertical gestures forward to the native scrolling surface.

The renderer supports inline dollar and parenthesis math, display dollar and bracket math, and ordinary markdown. Bottom-following and block-level reading anchors are implemented using the native scroll view and document geometry; the owner accepted the final hands-on scrolling check after the follow-policy correction. New content follows only at the bottom; active gestures take precedence over automatic corrections. Unchanged DOM blocks anchor earlier reading, with a surviving section as fallback when text is replaced; this is not word-level preservation inside rewritten text. Mermaid uses `securityLevel: "strict"` and `startOnLoad: false` under the unchanged CSP. Rendering is sequential and scans only current DOM nodes; detached sections and old appearance completions are discarded. Invalid diagrams retain their source. Appearance changes redraw diagrams without replacing surrounding prose. Links/images remain inert, and no diagram event bindings are installed. Interactive lesson demos remain out of scope. External links and images are deliberately inactive.

API evidence read for this implementation:

- Marked 18.1.3 `README.md` and `lib/marked.d.ts`.
- KaTeX 0.19.1 `README.md`, `katex.ts`, and `src/Settings.ts`.
- Pi 1.4.0 `dist/providers/faux.d.ts` and `faux.js`.
- LearnHarness `src/core/question-core.ts`, read in full for the confidence stops, single-select and multi-select Other rules, recall input, and skipped-answer behavior. Backend grading replaces LearnHarness client grading as required by spec §11.

## Hands-on checks

Builds, package tests and WebKit DOM tests are not visual evidence. After a UI change, ask the owner to inspect the affected items in `just app` or a preview:

1. Unanswered, selected, submitting, submitted and completed states; recall, ungraded/Other and skipped answers.
2. Light and dark appearance, including switching appearance while the window is open.
3. Normal and narrow windows: long prose and options, inline and display math, code, tables and diagrams.
4. Native/web seams, secondary, error and disabled text.
5. Saved history after reopening the same session; More → Reconnect, composer Stop / ⌘., uncertain-command and Continue controls when their states occur. Do not report a recovery scenario as exercised if it was only checked statically.

This UI repair performs no sign-in, live inference or bundled-backend startup trial.
Earlier owner-run goal-first probe/planning evidence is recorded in
`docs/learning-ui-repair-plan.md`; automated teacher execution uses only the faux
provider. Native-window acceptance and learning-quality judgments remain separate.

## App icon

`App/AppIcon.icon` is the chosen Page card design (`docs/decisions.md` §14).
Xcode 27.2 / macOS SDK 27.2 and XcodeGen 2.46.0 build this Icon Composer
package directly; `ASSETCATALOG_COMPILER_APPICON_NAME` selects it. Xcode
generates the bundle's `AppIcon.icns` and `Assets.car`, including appearance
variants and raster sizes, from the vector layers at build time.

The two original, unmasked SVGs are committed in `App/AppIcon.icon/Assets/`,
copied unchanged from `docs/design/drafts-2026-11-07/v2/icons/`. Their 1024-unit
canvases and positions stay intact. The JSON lists the foreground group first
(front to back); layer glass, group specular highlights, translucency and group
shadows are disabled to preserve the drawn page and lines. The system supplies
the outer mask, inset and enclosure treatment; the draft preview's mask, shadow
and sheen are never imported.

`b-page-card-bar.svg` repeats just the amber rectangle, at its original position,
as the front layer of the page group. Keep it aligned with the matching rectangle
in the original foreground SVG when editing the artwork. Its default fill stays
amber; its `tinted` fill specialization is black, which Icon Composer maps to a
distinct tone in both clear and tinted appearances. Without this specialization,
the amber and grey lines convert to similar tones and the highlight is lost.

Dark appearance overrides the background with a deeper sage gradient
(`#385e55` → `#183d36`) and reduces the page layer opacity to 88%; the separate
bar retains the original amber. Clear and tinted appearances use the system's
monochrome rendering with the bar specialization above. No appearance preference
is changed to build or preview.

To regenerate, edit the SVG sources or `icon.json`, then run `just app-build`.
For an offscreen preview with the installed Xcode (no app launch):

```sh
"$(xcode-select -p)/../Applications/Icon Composer.app/Contents/Executables/ictool" \
  app/App/AppIcon.icon --export-image --output-file /tmp/AppIcon-512.png \
  --platform macOS --rendition Default --width 512 --height 512 --scale 1
```

Use `Dark`, `ClearLight`, `ClearDark`, `TintedLight` or `TintedDark` in place of
`Default` to preview other appearances. These exports fill the canvas; the compiled
macOS bundle icon also has the system grid inset. The build, rather than an
exported preview PNG, remains the app icon source. Integration follows Apple's
[Icon Composer guide](https://developer.apple.com/documentation/xcode/creating-your-app-icon-using-icon-composer)
and the installed Xcode macOS Icon Composer template; the minimal layer schema
was checked against XcodeGen's complete
[TestIcon fixture](https://github.com/yonaskolb/XcodeGen/blob/master/Tests/Fixtures/TestProject/App_iOS/TestIcon.icon/icon.json),
and appearance specialization against HandBrake's complete
[icon.json](https://github.com/HandBrake/HandBrake/blob/master/macosx/HandBrake.icon/icon.json).


## PDF reader and optional local search model

New learning's prober and teacher can read PDFs in Allowed folders using the
session's selected model.
Saved PDF reader deliveries (including explicit failures) appear in the existing
source-result disclosure; reopening never reads the file or runs the model again.
A single PDF target is middle-truncated after its row is inserted and before
geometry is measured, independent of ResizeObserver delivery in hidden WebKit.
The complete target stays in the accessible name and help text. The deterministic
`LessonPolishTests.processLabelFitsWithoutResizeObserverDelivery` regression
covers initial/reopened rows, updated targets, width/font changes, grapheme
boundaries and mutation-free repeated measurements.
Reader excerpts and rendered pages are sent to the selected provider; local
indexing and search-by-meaning embeddings stay on this Mac.

Settings → **PDF search by meaning** explains the pinned EmbeddingGemma 2 download
(about 310 MB) before **Download Model**. It is optional: PDFs remain readable
without semantic weights using exact lookup/extraction and available rendering.
No PDF toggle or automatic in-turn download/consent/replay exists. Settings shows
indeterminate progress, matching-operation Cancel Download, Downloaded, or explicit
Try Again. A lost response shows uncertainty/Check Status and never automatically
repeats POST. Closing Settings stops observation, not approved backend acquisition;
reopening refreshes authoritative status. One view-managed task awaits the model's
observation scope: the model owns the one-second polling and GET-error pause policy.
Successful explicit Check Status to a pending state resumes polling in that scope;
failed checks stay paused, and terminal status stops periodic GETs. No view restart
token or app-scoped polling task is retained. Tutor Abort does not cancel that download.
Backend shutdown cancels and drains it and the active reader before releasing
native/runtime/store resources.

PDF text and vectors live at `<learning>/archive/pdf-text/<hash>/`, derived from the learning folder without a separate PDF store setting. Builder-written compatible text is reused without extraction. The tutor does not read or migrate its old Application Support PDF store; text is rebuilt on first use. Model weights remain at `~/Library/Application Support/dev.learningharness.app/pdf-models/`, passed explicitly over private IPC. Faux mode uses
throwaway roots and fake acquisition/embeddings plus synthetic files; it never
downloads weights or initializes inference. Generated-client/offscreen tests are
offline evidence, not real-book/provider quality or native appearance acceptance.
Full schema/lifecycle and verification limits: `docs/design/pdf-reading-step4.md`.

## Review later and the Review inbox

The learning-folder inbox lives at `<learning>/review/progress.json`, outside `lessons/` so it is not counted as an unavailable session. Deleting a session removes its review items. Old labs-folder inboxes are not migrated or read.

Answered choice diagnostics and teacher checks offer **Review later** beneath their saved result. Predictions, asks, skips, recall, pending and rejected questions cannot enroll. The **Review** toolbar destination is available from entry or a session; it does not start a tutor run. It lists due items first, upcoming items next and suspended items separately, with **All saved** / **Mistakes** and **Open source session**.

A miss/don’t-know starts due next day; an explicitly retained correct answer starts in three days. Only due items offer an enabled **Review question**. The backend saves a fresh pending card before it is shown; closing/reopening can **Resume attempt** without another identity. No old selected answer, private key or explanation is returned with that card. Submit uses backend choice/set grading; only the saved result reveals Why and the next due date. Skip keeps the deadline/strength unchanged. Confidence does not select the interval.

If a response is uncertain, **Reload and retry the same action** first reopens saved state, then replays the exact command ID/payload. It never substitutes a new attempt or answer. An accepted result remains accepted if the summary refresh fails. **Suspend…** requires a reason and keeps the original evidence; it is not a correction/regrade tool. Frozen wording/keys are not reverified against current sources, and intentionally opening the source session can show the old completed answer: this is known-item retrieval, not independent blind transfer.

Storage and scheduler provenance are in `packages/review/README.md`, spec §8 and decision §33. Offscreen tests cover eligible controls, 480/980 pt inbox/source/attempt actions, private pending mapping and lost-response recovery. Running-window, physical input and appearance-switch acceptance were not performed; the parent reserved those for the owner after merge.

## Checked static figures

The teacher can request `visual {brief}` for precise spatial figures that Mermaid cannot express.
The awaited maker uses the session model to write, render and inspect its final SVG before the
figure appears in the lesson. Text-only models report the missing capability and produce no figure.
Figures are bounded static SVG, independently checked before rasterization and WebKit display;
no scripts, CSS, animation, image/file/network loads or interactive demos are admitted.
The saved result includes the delivered figure and notes, so reopening never regenerates it.
The maker’s separate usage/model identity is private saved data, not foreground usage.
This is a model inspection gate, not a correctness guarantee; offline coverage and adaptations
are recorded in `docs/decisions.md` §34. Learner-image annotations and artifact controls are not included.

## Private model diagnostics

Capture is off by default. Enable it explicitly for a launch:

```sh
just app-live --debug-capture
just app --debug-capture
```

The launcher prints the capture root once. Files go outside the labs folder to
`~/Library/Application Support/dev.learningharness.app/debug/<session id>/`:
`requests.jsonl` observes each adapter payload and `events.jsonl` observes raw
provider events plus run/request markers. Session IDs and saved turn IDs correlate
both files with the record. Directories are owner-only (0700), files are 0600;
each file stops at 20 MB with one truncation marker. There is no automatic expiry;
delete session capture directories manually when finished.

**Do not share raw captures.** They contain full system prompts, tools, private
conversation and learner-file content, including answer keys. Credential/header
fields are redacted, but this is not a guarantee that private text contains no
secrets. Capture does not enable extra reasoning or change requests. Serialization
and disk errors do not stop the tutor.

Read a timeline without opening the app or starting a model turn:

```sh
just debug-session learning_SESSION_ID --learning /path/to/learning
just debug-session /path/to/session.json
just debug-session /path/to/session.json --full-system
```

The Markdown is printed to stdout. Requests show role/phase, model, reasoning and
include settings, system-prompt hash/length, tools and input-item count, followed by
saved responses, tool calls/results, reasoning summaries, usage and stop reasons,
and notable raw events. `--full-system` prints system text; `--captures DIRECTORY`
selects another capture root. The record still renders when captures are missing,
with an explicit notice; partial JSONL lines are reported and skipped. Treat
rendered timelines as private too.

Pi's faux provider does not invoke either diagnostic hook. `just app --debug-capture`
therefore writes run/request markers only; offline tests invoke simulated adapter
callbacks at the options seam to verify capture wiring for the prober and teacher.
The real Responses-adapter test in
`packages/session/test/debug-capture-adapter.test.ts` also verifies exact wire
payloads and raw-event capture using fake SSE; it does not prove server behaviour.
Live capture acceptance is a separate,
owner/coordinator-run check (`docs/decisions.md` §15).
