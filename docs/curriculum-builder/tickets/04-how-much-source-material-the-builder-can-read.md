---
id: "04"
title: "How much source material the builder can read"
label: wayfinder:research
status: closed
assignee: research subagent (done)
map: ../map.md
blocked-by: []
---

# How much source material the builder can read

## Question

With the reading tools the app has today (local text, PDF including whole books, web pages), how much of a source curriculum can one model run take in? Give the real limits per tool, how a whole book or a many-page site would have to be read, the context sizes of the stronger models the app can already use, and a rough cost and time for reading one whole source curriculum. How do task-specific model settings work today?

Feeds: "How a source curriculum is cut into lessons", "Which model builds a course and where the build runs".
Start from: `docs/spec.md` §6, `docs/pdf-reading-plan.md`, `docs/web-reading-plan.md`, `packages/sources`, `packages/pdf-reader`, the models settings in `docs/spec.md` near "models.json".

## Resolution

Closed 16 November 2026. Findings: [research/04-reading-capacity.md](../research/04-reading-capacity.md).

**Answer.**
- One run can hold about 150,000 tokens (roughly 100,000 words) in view, whichever model is chosen. That limit comes from the app's own compaction setting, not from the model.
- A roadmap-style folder just fits: `SDE-Interview-and-Prep-Roadmap` measured about 144,000 tokens. `system-design-primer` is about 189,000 and does not fit. A 500-page book or a 100-page site is several times too large.
- So a build must read in stages for anything book-sized: the outline first, then one part at a time.
- The PDF tool does not return page text. It answers a question about the PDF with a short brief and page citations. The whole book is stored and searchable on disk.
- Web pages come back whole with no app limit. Local text comes back 2,000 lines or 50 KiB per read.
- Reading runs are awaited inside a turn today. There is no background job.
- Models are chosen per task in `models.json`: Tutor, Question checker, and Reading and figures. On this machine they are DeepSeek, GPT-6.1 Sol and GPT-6.1 Terra. The reading task requires a model that accepts images.
- Rough cost of reading one whole source, by arithmetic only: a folder about $0.05 to $1, a book about $0.40 to $10, a large site about $0.30 to $6.50, depending on the model. Time: minutes for a folder, possibly one to two hours for a book.

**Limits of the evidence.** Costs and times are calculated, not measured. A future build run need not reuse the 150,000-token setting.

**Checked by the coordinator:** the read limits in `packages/sources/src/text.ts`, the compaction constants in `packages/session/src/compaction-core.ts`, the image requirement in `packages/models/src/settings.ts`. Not re-checked: PDF per-call bounds, prices, folder measurements.
