# What the app already saves about a finished lesson

Ticket: `.scratch/wayfinder/curriculum-builder/tickets/02-what-the-app-already-saves-about-a-finished-lesson.md`
Written 2026-11-16. Read-only research: no tracked file, other repo or setting changed.

**Path note.** The ticket asked for this file at
`.scratch/wayfinder/curriculum-builder/research/02-what-a-finished-lesson-saves.md`.
This session's write permission allows only `.scratch/reports/`, so it is here. Move it
if the map wants it under `research/`.

---

## Answer

### The short version

A finished lesson is **one JSON file** per session:
`<labs-directory>/.learning-harness/sessions/<learning-id>.json`, schema version 2
(`docs/spec.md:269`). There is no index, no database, no per-lesson sidecar. Everything a
later lesson could read about an earlier one is inside that file, plus one optional
course-wide file, `.learning-harness/progress.json`, that holds review questions only.

The file is a **transcript plus derived facts**. The goal, the questions, the answers, the
plan and the concluding assessment are all stored as ordinary saved chat entries: an
assistant message, a tool call, a tool result. Nothing is stored as a tidy "lesson result"
object. So reading "what happened in this lesson" means re-deriving it from the entries,
which the app already does in a few small pure functions.

### Two real records exist today, not four

Only two saved learning sessions exist on this machine:

| | `learning_bb8d3415c3fa56b72469861628cfc54d` | `learning_f7518da2a914134dc155aea7726b4a47` |
|---|---|---|
| Lab directory | `~/workspace/legacy-labs` | `~/workspace/software-learning` |
| Size | **1,551,635 bytes (1.5 MB)** | **596,886 bytes (583 KB)** |
| Created / updated | 2026-11-15 11:44 → 13:32 UTC | 2026-11-09 00:35 → 19:38 UTC |
| Entries / revision | 186 / 206 | 77 / 105 |
| Opening goal (verbatim) | "I'm preparing for senior and staff system-design interviews. Use concrete scenarios to establish what I understand, find gaps in my reasoning, and work on the most important gap first." | "I'm preparing for system design interviews and want to learn everything I need to in order to get a job somewhere I want to work" |
| Policy stamps | `probePolicy: source-grounded`, `probeConclusionPolicy: answer-evidence`, 1 compaction | none (historical v2 policy) |
| Probe cards answered | 16 (11 correct, 13 with confidence, 10 with free-text thinking) | 21 (14 correct, 15 with confidence, 15 with thinking) |
| Clarifying `ask` cards | 2 posed, 1 answered | 4 posed, 4 answered |
| Diagnostic brief (`probe_prepare`) | 8 calls, 1 accepted brief with 6 criteria | none — this policy did not exist |
| Concluding assessment | **none** — `probe_done` never succeeded; the one `probe_finish_choice` call failed | **yes** — 6 strands, long `summary`, no `forLearner` |
| Lesson plan | **none** | **yes** — 36 nodes, 72 edges |
| Teaching checks | none | none |
| Practice sessions | none | none |
| Review aggregate | no `progress.json` on disk | no `progress.json` on disk |

The ticket's second example, `learning_7156e012…` (the "algebra" session that reached
teaching), **is not on disk**. It is described in `docs/course-map-plan.md:16` ("an
11-question assessment, a 9-node plan, and about 20 teaching cards") and in
`docs/spec.md:425,429`, but the file is gone. Neither surviving record ever reached
teaching, so **the teaching-check shape below comes from code and tests, not from a real
record**. That is the biggest gap in this research.

### Every kind of saved fact

| Fact | Where it lives | Shape | In which records | Existing bounded, privacy-safe projection |
|---|---|---|---|---|
| **Goal** | the first `user` entry with `origin: "learner"`, `.message.content` | string (or text blocks) | all | `learningTitle()` takes the first 120 chars (`packages/record/src/title.ts:4-24`); `learnerGoal()` takes the whole trimmed text (`probe-preparation.ts:417-424`) |
| **Goal clarifications** | `ask` question cards on the assistant entry (`.questions[].face`, `kind: "ask"`, options with labels + descriptions) and their answers in the matching tool result (`.message.details.answer`) | `{kind:"ask", text, details?, multiSelect, options[{label,value,description?}]}` + answer `{kind:"ask", values[], text?, other?}` | all | `questionWire()` / `answerWire()` (`session/src/history.ts:85-171`) |
| **Diagnostic brief and criteria** | tool result of `probe_prepare`: `.message.details.preparation` | `Preparation {acceptedAt, anchors[], coverage{gaps,notes,supported}, criteria[], goal, id, protocol, targetRevision}`; each `Criterion {ability, evidence[], expectation, id, mode}` (`probe-preparation.ts:121-143`) | **only stamped source-grounded sessions** (A yes, B no) | **none.** The brief is private; public history omits it (`packages/record/README.md`, "Source-grounded probe policy") |
| **Each graded answer** | card + key on the assistant entry (`.questions[]`), the learner's answer in the tool result `.message.details.answer` | card `{id, askedAt, face{text, details?, kind, options[], nodeId?, type?}, key{correctValues[], explanation} or key{committedAnswer}}`; answer `{answeredAt, kind:"probe", values[], answers[{index,label}], correct, dontKnow, confidence?, thinking?, thinkingWhileReading?, text?}` (`schema.ts:122-200`) | all | `answerWire()` + `revealWire()` (`history.ts:127-177`): answer and reveal only after answering; the key is never in the card |
| **Concluding assessment and strands** | tool result of `probe_done` (or `probe_finish_choice`): `.message.details.event.assessment` | `{forLearner?, strands[{strand, assessment}], summary?}` (`schema.ts:201-230`, `record/src/index.ts:133-141`) | B yes (strands + summary, no `forLearner`); A no | `assessmentWire()` → public `handoff` history item (`history.ts:179-188, 401-443`) |
| **Learner-facing summary** | `assessment.forLearner` (markdown bullets, second person) | string | **new only** — required by the current `probe_done` schema (`phases/src/index.ts:307-315`), absent from B | shown by name in the app: "Your starting point", with the tutor's strands folded behind a "What the tutor was given" disclosure (`app/Package/Sources/Session/SessionReadingContent.swift:119-135`) |
| **Partial-finish limits** | `.message.details.event.completion` (private, outside `assessment`) | `{kind:"complete"|"partial", briefId, targetRevision, strands[], omittedCriteria[{criterionId,reason}], limits[{bound:"floor"|"ceiling"|"omitted"|"superseded", briefId, criterionId, label?, reason?, strand?, strandIndex?}], outcomes[{question, correct, dontKnow}]}` (`probe-conclusion-schema.ts:8-34`) | only answer-evidence sessions that finished partially — **neither record** | `limitationText()` turns limits into learner prose using only `label`/`strand`/`reason`, never criterion IDs or evidence (`probe-conclusion.ts:526-539`); a partial finish appends that prose to `forLearner` (`phases/src/index.ts:370-380`) |
| **Lesson plan** | tool result of `plan_init`: `.message.details.tree`, plus the `mermaid` string in the matching tool-call arguments | `PlanTree {nodes[{id,title,summary?}], edges[{from,to}], version}` (`record/src/plan.ts:12-40`) | B yes (36 nodes, 72 edges); A no | public `plan` history item: nodes (id + title only), edges, canonical mermaid, 1-based version (`history.ts:273-292`, `contract/src/index.ts:282-302`) |
| **Position in the plan** | **derived, never stored**: `planPosition()` walks nodeId-tagged `quiz`/`explain` calls | `{current: nodeId|null, visited: nodeId[]}` (`phases/src/plan.ts:99-127`) | derived for both | `snapshot().plan = {current: entryId, position, visited}` (`history.ts:423-443`, `contract/src/index.ts:438-447`) |
| **Teaching checks** | `.questions[].face.type` (`"predict"` or `"check"`) plus `.face.nodeId` | tag `{nodeId, type}` (`contract/src/index.ts:37-46`) | **none in either real record** | public `question.tag` (`history.ts:85-125`); the app renders checks collapsed behind "Check your understanding" |
| **Review items** | `<labs-directory>/.learning-harness/progress.json` | `{version:1, policy:"deeptutor-practice-again-good-v1", items[], attempts[], receipts[]}`; an item holds the full immutable card **including its private key**, plus `sessionId`, `questionId`, schedule (`ease`, `intervalDays`, `lapses`, `reviewCount`, `streak`, `dueAt`), `isMistake`, `suspension?` (`review/src/index.ts:31-205`) | **no file exists** in either lab directory | `reviewInbox()` + `publicItem()`: question text, due date, counts, session/question IDs — no key, no options, no answer prose (`review/src/index.ts:390-405, 462-470`) |
| **Practice sessions** | their own v2 file, `kind:"practice"`, same directory | `practice {source, title, assessment (JSON string), nodes[], edges[], taught}` copied from the parent at creation (`record/src/practice.ts:6-27`, `store.ts:732-769`), plus `problem`/`conclude` exchanges `{problem{statement, modelSolution, mode, target?}, conclusion{outcome, verdict, rung, missClass, retest}}` (`practice.ts:29-120, 192-236`) | **none on disk** | `practiceItems()` public items (`session/src/practice.ts:153`), `practiceExchanges()` |
| **Private bookkeeping** | `commands[]` (fingerprint + receipt), `compactions[]`, `teacherHandoff`, `queuedSteers[]`, `association` | see `schema.ts:274-385` | A: 18 commands, 1 compaction (6,099-char summary, 150,327 tokens before); B: 26 commands, `teacherHandoff: consumed` | never projected; `docs/spec.md:283` says public history/snapshots/events expose neither summaries nor private accounting |

### How sessions are listed today

- One call: `RecordStore.listLearning()` → `StoredLearningSessions`
  (`record/src/index.ts:389-405, 418`), implemented in `store.ts:805-866`.
- It reads the sessions directory, decodes each `*.json`, and returns one summary per
  readable file, newest `updatedAt` first. Files that fail to decode are counted, not
  shown: `unavailableLearningSessions` (`store.ts:864`), which the sidebar renders as
  "N saved learning session(s) could not be listed".
- **A list entry holds exactly**: `id`, `title`, `mechanics` (`choice`|`recall`),
  `phase` (`probe`|`plan`|`teach`|`practice`), `revision`, `createdAt`, `updatedAt`,
  and an optional `waiting` (`answer`|`reply`|`retry`) (`record/src/index.ts:389-398`,
  `contract/src/index.ts:474-495`).
- `title` is **not stored**: it is `view.title ?? learningTitle(entries)`, i.e. the first
  120 characters of the learner's opening message (`store.ts:839`, `title.ts:4-24`).
- `phase` is derived from the entries, not stored (`store.ts:835-837`).
- Served over `GET /v1/labs` together with the lab catalog (`server/src/app.ts:306-319`).
- The sidebar shows the title (2 lines), a status word ("Your answer" / "Reply stopped" /
  "Reply failed") and a compact date (`app/Package/Sources/Session/SavedLearningRow.swift:1-45`,
  `SavedLearningSidebar.swift:44-110`). Nothing about assessment, plan or answers is in
  the list.

### What is private and must not reach a later tutor request or the learner

1. **Answer keys** — `key.correctValues`, `key.explanation` (probe) and
   `key.committedAnswer` (recall), stored on the card in the assistant entry
   (`schema.ts:122-166`). They also appear verbatim in the raw tool-call arguments of that
   same assistant message, so **copying a transcript copies the keys**. Only
   `reveal()` returns them, and only for an answered, non-skipped question
   (`questions/src/index.ts:552-560`).
2. **Practice committed solutions** — `problem.modelSolution` in the tool-call arguments
   (`practice.ts:29-58`). The prompt calls it "the reveal".
3. **Private criteria and evidence** — `Criterion.expectation`, the evidence quotes,
   canonical paths and snapshot hashes in `Preparation.criteria`
   (`probe-preparation.ts:121-143`). `packages/record/README.md` says public limitation
   prose "uses that label, never a private criterion ID, expectation, evidence/quote or
   answer key", and warns that ability text is not semantically filtered and may hint at
   the answer.
4. **Receipts and checker packets** — `CheckReceipt` and `evidenceView` manifests
   (`probe-preparation.ts:163-180`); "Public history/snapshots/events/errors do not expose
   it" (`record/README.md`).
5. **The review aggregate's raw file** — items carry the full card with its key;
   `docs/spec.md:285`: "Raw progress JSON, keys and completed attempts are never supplied
   to the tutor; public inbox reads expose summaries and pending cards only".
6. **Compaction summaries and command receipts** — private accounting, never projected
   (`docs/spec.md:283`).
7. **Other sessions' records as files** — learner-file tools are refused inside
   `.learning-harness/` and `<lab>/sessions/` precisely because those files "hold pending
   answer keys and other sessions' assessments" (`session/src/course.ts:60-77`).

### What this means for the three decisions

- **What a later lesson can be shown about earlier ones.** Everything needed already
  exists in the files, but **no function today reads another session for a tutor**. The
  only cross-session projection in the codebase is the review inbox, and it is
  question-level, not lesson-level. Any "earlier lessons" catalog would be new code that
  must project deliberately — the raw file is not safe to hand over because it contains
  keys, private criteria and receipts.
- **What a course can display as a lesson's result.** The honest, already-projected
  material is: the derived title, the phase, the timestamps, `assessment.forLearner`
  (new records only) or the strands + summary (all records with a conclusion), the plan
  node titles and the derived position, per-strand check counts if you compute them, and
  the review items for that session. There is **no stored "completed" flag** anywhere:
  `PlanPosition` is only current/visited, and `docs/spec.md:429` says explicitly that "No
  saved course completion exists (`PlanPosition` is only current/visited); a final-node
  correct answer is not completion".
- **Where a course record would sit.** Next to the sessions, inside the same private
  namespace: `<labs-directory>/.learning-harness/` already holds `sessions/` and
  `progress.json` (`docs/spec.md:281`, `store.ts:439-446`), and that whole directory is
  already refused to learner-file tools (`session/src/course.ts:60-77`). The earlier
  unapproved draft proposed exactly `.learning-harness/courses/<course-id>.json`
  (`docs/course-map-plan.md`, §7).

---

## Evidence

### The record contract

- `docs/spec.md:269` — §8 opens: "Each learning or practice session is one version-2 JSON
  file at `<labs-directory>/.learning-harness/sessions/<learning-id>.json` under the store
  lease". The same paragraph says the format "holds the transcript (pi-ai messages,
  including tool calls and results), phase events, the probe assessment, every question
  with the learner's answer, confidence and thinking, and pending job deliveries."
- `packages/record/src/schema.ts:274-385` — `fileSchema`: the only top-level keys are
  `commands`, `createdAt`, `createId`, `entries`, `id`, `kind`, `mechanics`,
  `revision`, `turn`, `updatedAt`, `version: 2`, plus optional `association`,
  `compactions`, `contextLayout`, `practice`, `probeConclusionPolicy`, `probePolicy`,
  `queuedSteers`, `teacherHandoff`. **There is no `title`, no `goal`, no `assessment`,
  no `plan`, no `course` key.** `additionalProperties: false`.
- `packages/record/src/schema.ts:231-273` — `entries` is a union of `user`,
  `assistant` (with `questions[]`), `tool` (with `source: {assistantId, ordinal}`), and
  `probe-handoff`.
- `packages/record/src/index.ts:239-261` — `RecordView` is the read boundary: it exposes
  `entries`, `questions` (as `QuestionState`), `plans`, `currentPlan`, `phaseEvents`,
  `practice`, `probePolicy`, `probeConclusionPolicy`, `teacherHandoff`, `title?`, `lab?`,
  `revision`, `turn`, `compactions?`, `queuedSteers`. The comment above it: "Read boundary
  exposes knowledge, never mutable storage or raw JSON."

### Where each fact is derived, not stored

- Goal: `probe-preparation.ts:417-441` (`learnerGoal` → `currentTarget`, revision 1 is the
  opening goal, a saved reopen advances it).
- Title: `title.ts:4-24` — "A local saved-opening projection, never a generated title or a
  replacement goal."
- Phase: `transcript.ts:402-423` (`learningPhase`: probe → plan at the conclusion → teach at
  the first nonempty `nodeId`-tagged `quiz`/`explain` call).
- Plan: `plan.ts:78-102` (`savedPlans` folds successful `plan_init` results and pairs each
  with the `mermaid` argument of its call).
- Plan position: `phases/src/plan.ts:99-127`.
- Assessment: `record/src/index.ts:133-141` (`ProbeAssessment`), produced by
  `phases/src/index.ts:330-381` (`conclude()`), which also appends the limitation prose to
  `forLearner` for a partial finish.
- Answers: `transcript.ts:152-187` (`answerIn`/`questionStates` read
  `.message.details.answer` from the tool result and match it to the card by question id;
  a card with an error result and no answer is `rejected`).

### Existing projections, in full

- `session/src/history.ts:401-443` — `history(view)` is the public item list: learner text,
  tutor text, question cards (no key), answered cards with `answer` + `reveal`, plan maps,
  the assessment `handoff`, lab material, source reads, figures, practice items.
- `history.ts:445-472` — `snapshot(view)` = `{continuation, history, id, title, lab?, phase,
  plan?{current, position, visited}, queuedSteers, recovery, revision}`.
- `review/src/index.ts:390-405` — `publicItem()` is the redaction boundary for review items.
- `review/src/index.ts:462-470` — `reviewInbox()` returns `{items: publicItem[], pending:
  pendingAttempt[]}`; `pendingAttempt()` (lines 406-424) omits the key.
- `record/src/store.ts:805-866` — the listing, including the repair-on-read projection and
  the `unavailable` count.
- `record/src/store.ts:313-343` — `summaryWaiting()`, which decides `answer`/`reply`/`retry`.

### Privacy statements I read, not inferred

- `packages/record/README.md` (Answer-evidence conclusion policy): "Public limitation prose
  uses that label, never a private criterion ID, expectation, evidence/quote or answer key.
  Ability text is not semantically filtered and may itself hint at the skill or answer
  being tested."
- `packages/record/README.md` (Source-grounded probe policy): "Public history/stream/snapshot
  projection remains the privacy boundary and omits draft keys, private criteria and
  checker packets."
- `packages/record/README.md` (Web evidence): "Public history/snapshots/events/errors do not
  expose it [`evidenceView`]."
- `docs/spec.md:283` — compaction: "Public history, snapshots and events expose neither
  summaries nor private accounting."
- `docs/spec.md:285` — review: "Raw progress JSON, keys and completed attempts are never
  supplied to the tutor; public inbox reads expose summaries and pending cards only and
  never launch inference."
- `session/src/course.ts:60-77` — `courseRecordDenial` refuses learner-file tools inside
  `.learning-harness/` and `<lab>/sessions/` because they "hold pending answer keys and
  other sessions' assessments".

### Real-record measurements (commands run, not memory)

- `ls -l` on both files → 1,551,635 and 596,886 bytes.
- `jq 'keys'` on both → the top-level key sets quoted above (A: `commands, compactions,
  createId, createdAt, entries, id, kind, mechanics, probeConclusionPolicy, probePolicy,
  revision, turn, updatedAt, version`; B: the same minus `compactions`,
  `probeConclusionPolicy`, `probePolicy`, plus `teacherHandoff`).
- `jq` entry counts → A 186 (`user` 1, `assistant` 85, `tool` 100), B 77 (`user` 1,
  `assistant` 34, `tool` 41, `probe-handoff` 1).
- `jq` tool-name counts → A: `probe` 20, `probe_question_check` 29, `read` 24, `grep` 8,
  `ls` 7, `probe_prepare` 8, `web_fetch` 2, `ask_user_question` 1, `probe_finish_choice` 1.
  B: `probe` 21, `read` 8, `ls` 5, `ask_user_question` 4, `find` 1, `plan_init` 1,
  `probe_done` 1.
- `jq` on `probe_prepare` → A's first accepted brief has keys
  `[acceptedAt, anchors, coverage, criteria, goal, id, protocol, targetRevision]` and 6
  criteria; a criterion reads
  `{ability, evidence[{canonicalPath,end,handle,id,kind,quote,snapshotHash,start,target,tool}], expectation, id, mode}`.
- `jq` on B's `probe_done` → assessment keys are `["strands","summary"]`, **no
  `forLearner`**; 6 strands, strand texts 487–859 characters.
- `jq` on B's `plan_init` → 36 nodes, 72 edges; first nodes
  `{id:"requirements", title:"Product goals and constraints"}` etc.
- `jq` on answered cards → A 16 probe + 1 ask; B 21 probe + 4 ask. Neither record has any
  question with `face.type` or `face.nodeId` set, so neither reached teach.
- `jq` on A's compaction → `kind: "complete"`, summary 6,099 characters,
  `tokensBefore: 150327`.
- `fd` for `progress.json` under `~/workspace` and `~/Library/Application Support` → **none**.
- `fd` for `7156e012` under `~/` → only doc references; **no record file**.
- `fd` for `.learning-harness` directories under `~/` → only
  `~/workspace/legacy-labs/.learning-harness` and
  `~/workspace/software-learning/.learning-harness`.

---

## Not checked

- **No real teaching-phase record exists**, so the teaching-check shape
  (`face.type`, `face.nodeId`, the public `tag`) is taken from
  `contract/src/index.ts:37-46`, `schema.ts:96-121`, `history.ts:85-125` and
  `session/test/teaching.test.ts:314`. I did not open a saved record that contains one.
- **No real practice record exists**, so the practice shapes come from
  `record/src/practice.ts`, `store.ts:732-769` and `session/src/practice.ts`. I did not
  read a saved practice session.
- **No `progress.json` exists**, so the review aggregate's on-disk shape is from
  `review/src/index.ts:31-205` and `docs/spec.md:279-285`. I did not see a real file or a
  real enrolled item.
- I did not run the app, the tests, a build or any live model call, and did not read
  `private study notes`.
- I did not read `packages/session/src/index.ts` in full (only the `listLearning` wrapper
  at 1510-1521) or `packages/record/src/reduce.ts`/`invariants.ts`, so how each field is
  written and validated at save time is unchecked beyond the schema and the README.
- I did not check how compaction interacts with reading old answers back (the
  `compaction-evidence.ts` rebuild path) beyond the README's statement that it "rebuilds
  evidence and approvals from the full record".
- I did not check whether the two surviving records are the only ones the owner ever
  made; `docs/course-map-plan.md` names four, and three are gone. I did not look for a
  backup, Trash copy or another machine.
- I did not verify that `learning_7156e012…`'s 9-node plan / 20 teaching cards description
  is accurate, since the file is missing.
- I did not check the SwiftUI tests or the offscreen renderer for how a lesson result is
  displayed beyond `SessionReadingContent.swift:119-150`.
