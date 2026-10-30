# Course repo plan

Status: decided 2026-10-30, not started. The app's spec (§5) defines what the app reads and writes; this file records the plan for the course repo itself.

## Now

- The course repo is `~/workspace/legacy-labs`, unchanged until this app works. Its cache-stampede lab is the one version 1 runs on.
- Labs and drills are paused until the app can run a lab session. No drill reviews are due: a topic's questions only come due once its one-pager replaces the template's TODO (interview-prep `SKILL.md`), and cache-stampede's hasn't been written.
- When the app works, cache-stampede resumes there with the new method from its current point: goal check and probe first, then the remaining runs (cache-aside, stampede, single-flight, outage). Its spec already has a no-cache baseline result and predictions for the later runs.
- Before that session, add a `## Who writes` section to `cache-stampede/spec.md` by hand (spec §5.2).

## Later: the `software-learning` repo

- Start a fresh git history for `software-learning`.
- Layout: `labs/<id>/` for labs, `course/` for the study plan, catalog and topics, `research/` for research.
- Purpose: general software learning, with doing well in technical interviews as the current focus.
- Bring over the study plan, lab catalog, topics and learning research. Keep the cache-stampede spec with the predictions and results.
- The moved Pi commands and scripts are reference material for app features, not something to keep working in Pi.
