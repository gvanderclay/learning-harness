# PDF reading research (2026-11-09)

Evidence for `decisions.md` §20. Read in this order: `pdf-copy-plan.md` (upstream
mapping), `pdf-research-providers.md`, `pdf-research-extraction.md`,
`pdf-research-agents.md`, `embeddings-apple.md`, `embeddings-models.md` (its
fusion recipe is superseded) and `embeddings-eval2.md` (the deciding run, with
`questions.json` and `per-question.md`). Paths under `/tmp` in the reports were
scratch locations and are gone. `scripts/` keeps the passage chunker
(`extract.mjs`), the llama.cpp embedding run (`llembed.mjs`) and the scorer
(`eval2.mjs`) verbatim; their `/tmp` paths are arguments or need adjusting. `extract.mjs` labels a book
"DDIA" when its filename contains `Kleppmann` and "Xu" otherwise, so keep the
original filenames or pass only those two books.
