# learning-harness

- Read `docs/spec.md` before changing anything; read `docs/teaching-methodology.md` before changing a prompt, a phase or a question tool.
- Changes to the teaching method follow the copy rule in `docs/spec.md` §2. LearnHarness is the starting point, not a limit: when a saved session, debug capture, lab note or the owner shows a copied behaviour failing, change it rather than waiting for lab notes or upstream, and record the deviation with its evidence in §11.
- Before proposing a change based on LearnHarness, Pi's packages or any other outside source, read the relevant files in full and cite the file. Say plainly which claims you have not checked. Proposals made from a skim in the design session stated guesses as facts and had to be redone. Read `docs/learnharness-notes.md` first for the claims that went wrong.
- The curriculum builder (`packages/course-builder`) serves any subject; the owner's system design course is only its first test. When a build of that course shows a fault, fix it with a rule that holds for every subject. Put no subject, kind of goal, or example from the owner's sources in a builder prompt, rule or code path, and do not choose the course's sources, scope or lessons by hand: those are the builder's decisions.
- The course repo plan, including what moves where and what is paused, is in `docs/course-repo-plan.md`.
- Before native macOS UI design, implementation or review, read `docs/macos-design-guidance.md`; it lists the product, flow, visual and behaviour docs to read for the task.
- Before changing or reopening an existing design, behaviour or tool choice, check `docs/decisions.md` for its record.
- For code changes, run `just fmt` before committing and get a passing `just check` before declaring completion. `just check` reuses a success receipt when no test-relevant input changed; its skip line names changed allowlisted docs that tests do not cover. Use `just check force` after changing machine state the receipt does not track (decision §48), not to retry a failure: failed checks have no receipt. No editor extension formats or checks files after an edit.
- Manage missing tools through mise; `just tools-preflight` checks them.
- Keep Biome exclusions in `biome.jsonc`.
- Tests: Biome rejects focused/skipped test calls; fix or delete disabled tests, or suppress with a reason.
  `scripts/check-test-conventions.ts` requires fail-closed session setup and one copy of identical test files;
  use `test/support.ts` and get owner approval for shared-helper moves, with reasoned exceptions only.

After changing a tutor tool's input schema or a prober or teacher prompt, run one session with `just live-drive` and read the saved record before declaring the change done; offline tests use inputs written by code, not by a model.
