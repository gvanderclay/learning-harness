# Plan: the real ChatGPT probe

**Historical plan; selected-lab implementation removed 2026-11-10 (`decisions.md` §21).** The entry/record/prompt path below no longer exists. Goal-first learning is the only supported flow; this file preserves the original milestone and evidence, not current instructions.

The first milestone in `PRODUCT.md`. The owner approved this plan before implementation. Delete this file when the milestone has been judged. Two read-only `gpt-6.1-sol` reviews checked the claims and the plan; their findings are folded in below.

**Status:** implementation steps 1–6 are merged and pass `just check`. The owner completed an initial real probe before the entry/recovery changes. That run proved operational completion, not tutor quality: its assessment contains an invented finding (`probe-trial-review.md`). The new entry/recovery screens still need hands-on verification; UI polish remains deferred.

**Product-direction correction:** the owner subsequently confirmed goal-first new learning (`decisions.md` §10). The lab-first entry below records this implemented tracer, not the intended permanent journey. Do not extend it as a mandatory product entry or rewrite the existing implementation by assumption; see `experience-map.md` for the revised direction.

## What you'll be able to do at the end

1. Run one command. It starts the backend with real ChatGPT and opens the app.
2. The app opens on your current lab with **Resume**. Choosing another lab is a secondary option. On first use you see the labs in `~/workspace/software-learning`.
3. A new lab shows a short introduction: the lab's goal, what the tutor can see, and what you'll get at the end. You can say in a few words what you want from the lab, then press **Start probe**. LearnHarness also starts from the learner's own words (`../learnharness/components/start-session.ts`).
4. **Goal check.** The tutor works out what you're actually after and can suggest trimming or refocusing the lab before probing (`docs/spec.md` §4.1, `docs/teaching-methodology.md`, `docs/course-repo-plan.md`: "goal check and probe first"). Suggesting other labs or researching new ones comes later.
5. **Probe.** One question at a time, it finds the edge of what you know on each topic the lab depends on.
6. **Assessment.** It's saved and shown read-only. For each topic: what you solidly know, where your knowledge runs out, any misconceptions, and where to start.
7. You run all of this on cache-stampede and judge it.

## Steps, in order (each one is a small commit)

1. **Sign-in.** Implemented; the owner signed in and a real request succeeded.
   - Port the spike's ChatGPT sign-in as `just login`.
   - Store the tokens as `docs/spec.md` §6.4 decides.
   - Add a ChatGPT provider to `packages/models`.
   - Give a plain error when port 1455 is busy.
   - `just unlock` clears a dead owner's credential lock after all backend/login processes are stopped; live locks are not stolen.
2. **One live request check.** Version 1 provides `just check-live`, which prints a small summary without writing a log. The rest of the spike was deleted under the conditions in `docs/decisions.md` §5.
3. **Real launcher and lab list.** Implemented as `just app-live` and authenticated `GET /v1/labs` (UI consumption implemented in step 5; real launcher used in the initial trial). Defaults: `~/workspace/software-learning`, `gpt-6-luna`, `choice`. Override with `--labs`, `--model`, `--mechanics`.
   - One command starts the backend with ChatGPT and opens the app.
   - The labs directory, the model and the question style are settings on that command.
   - The backend's environment is actually limited at a child-process boundary using the allowed variables, as `docs/spec.md` §6/§10 require. The faux launcher remains in-process.
   - An endpoint lists each lab's name and goal, plus its sessions, so the app can resume one.
4. **Honest prompts.** Implemented. These changes are recorded as deviations in `docs/spec.md` §11, and the upstream copy stays as provenance:
   - Reword the lines saying the tutor can search and read your files.
   - `probe_done`'s result text now ends at the saved assessment rather than promising teaching next.
   - Add the goal-check step on top of LearnHarness's "make the goal concrete" step.
   - Stop sending other labs' starting-point notes, and update the docs that describe them.
5. **Starting and resuming.** Implemented and offline-tested, including the generated client against the faux backend; new native screens not yet visually verified.
   - **Start probe** creates the session and sends your opening words, the same way LearnHarness does. If the app dies between those two, the next launch finishes the start instead of creating a second session.
   - **Resume** opens the saved session and never starts a tutor turn by itself.
   - A finished assessment reopens as it was saved.
6. **Recovery behaviour required by `PRODUCT.md`** (implemented and offline-tested; native/live recovery checks remain unverified):
   - **Retry reply** after a provider failure, keeping your input.
   - No resubmitting until the app has confirmed the earlier submission wasn't accepted. Implemented with a read-only check followed by a separate explicit exact-ID/payload retry; provider failure now offers Retry reply over saved input. Offline fault and generated-client/faux checks cover this; real-provider recovery and native visual inspection remain unverified.
7. **The real run with you**, then a decision on what comes next. An initial run is complete; findings are below. Tutor-quality acceptance is still open.

## Calls already made (overrule any of these)

- The introduction is fixed app text plus the lab's `## Goal` paragraph. Nothing about the tutor is generated.
- The session is created only when you press **Start probe**.
- Multiple choice by default; free recall is a launcher setting. Each session keeps one question style. LearnHarness also arms one style at a time.
- The tutor gets the whole spec. There's no Lab context button (`docs/decisions.md` §3).
- The model defaults to the spike's model and can be changed on the command line. Picking a better model is your preference after the first run.

## Accepted gaps

- A crash in the middle of a reply loses that reply. Saved questions and answers survive.
- A crash in the middle of a token refresh may lose the login. Whether OpenAI still accepts the old token is unknown.
- Sign-in fails while a Codex sign-in is using port 1455.

## Not in this milestone

- The app starting the backend itself, a sign-in screen and a Settings window.
- Suggesting other labs and research.
- Planning, teaching and everything after them.
- Deleting `AssessmentView`.

## Judging the run

- The questions target real gaps, with no busywork.
- It finishes in about 15 questions or fewer.
- The assessment matches what you actually know.
- Your own overall judgement.

## First real trial

The owner completed a cache-stampede probe using the existing development controls. The app was mostly functional; tutor usefulness remains undecided. Transcript review found one invented assessment claim and incomplete bracketing; see `probe-trial-review.md`. This operational run does not close the milestone. Entry/resume and recovery were implemented afterward and have offline coverage; their new UI and real-provider recovery remain unverified.

## Feedback for a later design pass

Owner-reported during the real probe trial; capture only, not implementation scope:

1. **Make answer correctness visible without expanding “Why”.** The owner cannot tell at a glance whether an answer was right or wrong. Show the outcome outside the explanation disclosure; the explanation can remain expandable. Exact presentation is deferred to the design pass.
2. **Overall UI polish remains deferred.** The owner found the completed probe mostly functional, but wants a later polish pass; no further visual changes have been specified.

## Still unverified

- Whether the tutor follows the prompts reliably with real ChatGPT; the first run failed assessment faithfulness and complete bracketing.
- Hands-on appearance and interaction of the new entry and recovery controls; real-provider failure recovery.
- How long or formatted option labels look in the native controls.
- Whether the assessment is useful to you.
