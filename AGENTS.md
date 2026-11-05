# learning-harness

- Read `docs/spec.md` before changing anything; read `docs/teaching-methodology.md` before changing a prompt, a phase or a question tool.
- Changes to the teaching method follow the copy rule in `docs/spec.md` §2: copy LearnHarness, and record each deviation with its reason in §11.
- Before proposing a change based on LearnHarness, Pi's packages or any other outside source, read the relevant files in full and cite the file. Say plainly which claims you have not checked. Proposals made from a skim in the design session stated guesses as facts and had to be redone. Read `docs/learnharness-notes.md` first for the claims that went wrong.
- The course repo plan, including what moves where and what is paused, is in `docs/course-repo-plan.md`.
- Before native macOS UI design, implementation or review, read `docs/macos-design-guidance.md` for the project’s Impeccable adaptation.
- Settled decisions the spec does not state (renderer, reading-surface scrolling, probe UI constraints, backend record behaviour, spike retention, test runner, diagnostics tooling) are in `docs/decisions.md`; read the matching record before changing or reopening one.
- Before app UI work, read `app/README.md`, `docs/experience-map.md` for the approved flow, and `docs/design/probe/README.md` for the visual references.
- For code changes, run `just check` before declaring completion; IDE diagnostics do not replace the project's tests and builds.
- If IDE reports missing tooling, run `/agent-ide-doctor --no-apply` in Pi. Manage missing tools through mise.
- Keep Biome exclusions in `biome.jsonc`.
