# record

The root public API owns v2 learning records, explicit phase/handoff facts,
receipt replay, save-time question validation, repair, contained course reads and
atomic file storage. Records retain their identity and neutral storage path after
optional lab use. Version 1 records are unsupported, never migrated or rewritten;
the retired per-lab sessions namespace is not traversed. The lab catalog exposes
only IDs and contained specs, not historical records.

## Copied plan substrate

`src/mermaid-plan.ts` and `src/plan-tree.ts` copy LearnHarness
`src/agent/tools/mermaid-plan.ts` and `src/core/plan-tree.ts` at
`713377f366771e3e4730e6acd1bc290e0ebc6d6e` (AGPL-3.0).
Full original sources are retained under `test/fixtures/`; the parity test
executes their type-stripped versions and compares parser/DAG results.
Adaptations are type imports, local formatting/lint-safe syntax, and removal
of the unused upstream `edgeKey` helper. No size ceiling or progress ledger
has been added. `PlanTree.version` stays 1 per rewritten tree; transcript
occurrences distinguish saved revisions.

`planFromMermaid` returns a validated result. The caller saves it as the
matching `plan_init` tool result. `savedPlans`, `RecordView.plans` and
`currentPlan` derive maps from successful results; a dangling call alone is
not a map. Teacher question tags validate against the saved prefix before
their assistant message, never retroactively against a newer map.

`learningPhase(entries)` copies the sequential native LearnHarness fold:
probe until the durable conclusion; plan until the first raw nonempty
nodeId-tagged quiz/explain call after it; teach thereafter (including a failed
or aborted tagged call). Discovery and session projection share this fold.

## Handoff

Settlement creates a durable pending intent for new learning. Only a successful
still-running prober may consume its automatic intent via `teacher-handoff`;
consumption and the fresh unfinished ticket are atomic. Internal tickets choose an
unused deterministic suffix and stay reserved against later learner command IDs.
Opening only repairs:
it disables automatic delivery and restores explicit continuation. A consumed
ticket interrupted before its first request is never automatically replayed.
Explicit learner input consumes a pending intent through the normal receipt
lane. Same-current-turn complete settlement can be amended to aborted/failed
when cancellation arrives during its fsync; an older turn cannot be rewritten.

## Bounded lab use

`RecordStore.readLab(id)` reuses the catalog's canonical contained-spec loader.
It never selects a lab or writes a record. The `use-lab` durable input contains
only the lab id. Within the record lane, Handle first checks exact receipt replay,
busy/pending state and any prior association. Only a first allowed
attachment reads material. It atomically saves the association, exact raw spec
snapshot, fixed user-role material message, receipt and turn ticket.
A retry after deletion/spec edits returns the saved receipt without rereading;
a second different lab is refused. Reopening never refreshes supplied material.
