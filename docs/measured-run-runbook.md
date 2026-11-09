# One measured run: owner trial

Use the existing cache-stampede single-flight code for one experiment. You run
commands and write observations; the tutor explains and interprets. No code
changes are needed for this trial.

1. **Agree who writes first.** By hand, add this to
   `~/workspace/software-learning/cache-stampede/spec.md`. That folder is a
   clean labs folder for this trial (owner, 2026-11-08): a copy of the lab
   without its old `sessions/` or `results/` files; `legacy-labs` keeps
   the originals.

   ```markdown
   ## Who writes
   For this measured-run experiment:
   - You write: predictions and observations; run commands externally.
   - Agent: explain the experiment and interpret evidence; no code or file writes.
   ```

2. **Launch with Sol explicitly**, from the learning-harness repo:

   ```sh
   just app-live --labs ~/workspace/software-learning --model gpt-6.1-sol --mechanics choice
   ```

   Without `--labs` the app opens `~/workspace/legacy-labs` and its old
   sessions. The default stays Luna. Use `--mechanics recall` if preferred. Optionally add
   `--debug-capture`; captures contain private conversation and file contents
   ([details](../app/README.md#private-model-diagnostics)).

3. **Start from your goal.** The new folder has no saved sessions; ask to
   understand single-flight through one cache-stampede run.
   Legacy lab probes end at assessment; use new learning for teaching. Review
   and approve the proposed route in chat.

4. **Choose cache-stampede explicitly** with **Use this lab** when no reply or
   question is pending. Reading/recommending a spec does not choose it. If the
   session already uses this lab, keep it and tell the tutor the agreed Who writes
   split: its saved spec snapshot may predate your edit.

5. **Optional file access:** in **Settings (⌘,) → Add Folder…**, grant the lab
   folder if you want the tutor to read named text result/log files. Lab choice
   grants no access. A denied read falls back to a paste or a Settings grant.

6. **Predict before running.** Ask the tutor what to measure and what evidence to
   bring back. Enter your fresh outcome (**number or yes/no**), **confidence %**
   and **because** in chat/the answer field, then copy it into the spec's
   **Predictions**. Old entries are history. The tutor should keep its expected
   number private until yours is written.

7. **Run externally**, from `~/workspace/software-learning/cache-stampede`.
   Both lab folders give Compose the project name `cache-stampede`, so even
   stopped containers from `~/workspace/legacy-labs` collide. Stop that stack
   first, or export `COMPOSE_PROJECT_NAME=cache-stampede-trial` in each shell
   used below, so every `just` recipe and `podman compose ps -q api` uses this
   copy. Both also use ports 3000, 5432 and 6379; a different project name does
   not free those ports.
   Start the stack:

   ```sh
   just api-start
   ```

   For a cold cache, optionally run `just restart-api-flushdb` before measuring,
   so event-1 requests produce fetch lines. Start `just tail-api-logs` in a second
   terminal, then run:

   ```sh
   just run-k6
   ```

   The real recipe uses `/scripts/load.ts`; the spec's `/scripts/load.js` example
   is stale. Note the run's UTC start/end and keep the matching
   `event:1 database fetch starting` excerpt, including its observation window.
   Restarting or stopping the API while `just tail-api-logs` follows can write
   every line twice (seen in the trial). Prefer
   `podman logs --since <start> --until <end> <api-container>` for the evidence
   window. Use RFC 3339 UTC for `<start>` and `<end>`, e.g.
   `2026-11-08T14:03:00Z`. The recipe follows Compose service `api`; get its
   container ID with `podman compose ps -q api` from the lab folder.

8. **Bring evidence back.** Pasting the k6 latency/error summary plus those logs
   and their window is the expected path. Optionally redirect the bounded log
   command from step 7 to `measured-run.log` inside the granted lab folder;
   name that text file plus its window for the tutor.
   Record observations in the spec's **Results**. A filename alone does not
   establish a fresh run; latency alone cannot establish fetch coalescing.

9. **Explain the gap**, including no gap: compare your prediction and because
   with the evidence, and say what remains unmeasured. Open **Check your
   understanding**, answer the new-case transfer check, and work through a miss
   before continuing.

10. **Reopen the same learning session.** Check that the prediction, evidence,
    gap explanation and answered transfer remain. Reopening should send nothing;
    an unanswered transfer reopens collapsed. Stop after this useful cycle.

Unverified prerequisites: current sign-in/Sol access, local Podman/Compose and
running seeded services, current folder grants, actual run/log completeness and
freshness. Source inspection confirmed the existing code/recipes; no lab command,
live tutor, Settings picker or native visual acceptance was exercised here.
Offline faux tests establish transport/storage and presentation state, not tutor
judgment, hidden-expectation discipline or learning quality.
