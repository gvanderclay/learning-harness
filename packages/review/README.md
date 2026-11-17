# Review bank

The adapted DeepTutor practice policy is Apache-2.0; its license is retained in `LICENSE-DeepTutor`. Copyright 2025 Data Intelligence Lab, The University of Hong Kong. This TypeScript port changes persistence, enrollment, projection and grading as described below.

Pure learning-folder-wide choice-replay domain. The record store persists its unchanged aggregate at `<learning>/review/progress.json`, outside session folders. Sessions remain the authority for original questions and answers. Explicit enrollment snapshots a completed choice diagnostic/check; predictions, recall, asks, skips, pending and rejected questions are excluded.

DeepTutor `60fb3bdfddb30b7740c7ce3bd9b28d908f2af6db` sources read in full:

- `deeptutor/services/practice/scheduler.py:31–60`: SM-2-style cold-start scheduling. This port supports backend incorrect/don’t-know → Again and correct → Good only. Again rounds 10/1440 to 0.007 days (604.8 seconds), matching the upstream three-decimal nearest-even policy (including exact binary tie behavior); Good starts at three days, then interval × ease, capped at 365 days. This is not fitted FSRS.
- `deeptutor/services/practice/storage.py:13–96`: initial miss +1 day and retained correct +3 days; explicit enrollment here replaces upstream triggers/backfill.
- `deeptutor/services/practice/storage.py:219–322`: transactional receipt replay, changed-payload and stale-version conflicts, backend verdict constraint. Here one versioned JSON aggregate is the transaction, under the existing record-store lease/lane, not a second SQLite store.

No self-report rating, Hard/Easy control, key-bearing pending projection, mastery percentage, auto-enrollment, curriculum or source revalidation is ported.

`applyReview` makes an immutable candidate. `record` validates and atomically saves it before returning any projection. `reviewInbox` includes summaries and private-key-free pending attempts only; completed answers/reveals are returned by the exact submission receipt, never mixed into a later pending card. An intentional source-session link can expose the old answer; this is retrieval on a known question, not proof of blind transfer.

IDs are minted for bank items and fresh attempts; origins use the pair (session ID, question ID). A due item has at most one pending attempt. Starting is durable; answering closes it, schedules once and increments its version. Skip closes the attempt without changing the due date, review count or strength. Suspension invalidates pending attempts and keeps the reason and audit history.

`GET /v1/review` explicitly reopens the aggregate. A failed save refuses later mutations until that read succeeds; exact command retry then returns the saved outcome if rename had succeeded. Neither progress enrollment nor review repairs/rewrites a source session.
