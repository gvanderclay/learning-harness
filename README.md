# learning-harness

A macOS app that runs hands-on learning labs with an agent tutor. See [docs/spec.md](docs/spec.md).

## Development tools

Install the pinned tools and workspace dependencies, then check that the expected executables are on the path:

```sh
mise trust
mise install
mise exec -- pnpm install --frozen-lockfile
just tools-preflight
mise exec -- pi
```

`pnpm install` also installs a lefthook pre-commit hook (`lefthook.yml`; `allowBuilds` in `pnpm-workspace.yaml` lets its install script run). It runs Biome and SwiftFormat lint on staged files only, covering the same paths `just check` gates, and changes nothing. It is a guardrail, not the gate: type-checking, tests and builds run only in `just check`. Lefthook sets unstaged changes aside while it runs, so a partially staged file is checked as staged. Skip the hook once with `LEFTHOOK=0 git commit`.

Grant Pi project trust to load the app’s `agent-desktop` skill. Other skills, hooks and agent settings are local to each checkout. Xcode supplies `swift`; XcodeGen and Xcode are also required for app builds.

Pi loads no editor or LSP extension in this project; agents use Pi's built-in tools. Nothing formats or checks a file after an edit: run `just fmt` before committing, and `just check` is the gate, including Node's built-in tests. Ultracite's own agent hooks do not cover Pi. Why is in `docs/decisions.md` §7.

## License

AGPL-3.0, see [LICENSE](LICENSE). The teaching method and prompts are adapted from [LearnHarness](https://github.com/amosblomqvist/learnharness) by amosblomqvist (AGPL-3.0).
