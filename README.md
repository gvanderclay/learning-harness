# learning-harness

A macOS app that runs hands-on learning labs with an agent tutor. See [docs/spec.md](docs/spec.md).

## Development tools and Pi Agent IDE

Install the pinned tools and workspace dependencies, then check that the expected executables are on the path:

```sh
mise trust
mise install
mise exec -- pnpm install --frozen-lockfile
just tools-preflight
mise exec -- pi
```

`pnpm install` also installs a lefthook pre-commit hook (`lefthook.yml`; `allowBuilds` in `pnpm-workspace.yaml` lets its install script run). It runs Biome and SwiftFormat lint on staged files only, covering the same paths `just check` gates, and changes nothing. It is a guardrail, not the gate: type-checking, tests and builds run only in `just check`. Lefthook sets unstaged changes aside while it runs, so a partially staged file is checked as staged. Skip the hook once with `LEFTHOOK=0 git commit`.

Grant Pi project trust to load `npm:pi-agent-ide@0.9.4`. Run `/agent-ide-doctor --no-apply` in Pi to inspect IDE's effective tool mappings. The shell preflight checks selected executables, not every optional IDE feature. Xcode supplies `swift` and `sourcekit-lsp`; XcodeGen and Xcode are also required for app builds.

IDE uses the mise-pinned Nick Lockwood `swiftformat`, matching `just fmt` and `just check`, through `.pi/pi-agent-ide/formatters.json`. The same file runs the project's Biome after each edit as `biome check --write --linter-enabled=false`, which formats and sorts imports and keys like `just fmt` but applies no lint fixes; `.pi/pi-agent-ide/linters.json` reports `biome lint` findings. Both pass `--no-errors-on-unmatched`, so files `biome.jsonc` excludes are skipped rather than failed. Project settings disable the conflicting `pi-bg-bash` and `pi-codemode-diff` extensions; IDE supplies the terminal and editing tools instead. SSH support is disabled. A project extension repairs missing execute permissions on node-pty's macOS spawn-helper after installation.

Swift diagnostics arrive asynchronously. An empty SourceKit snapshot is not a completed clean check; `just check` remains the gate, including Node's built-in tests. Ultracite's own agent hooks do not cover Pi. Why the project uses Pi Agent IDE is in `docs/decisions.md` §7.

## License

AGPL-3.0, see [LICENSE](LICENSE). The teaching method and prompts are adapted from [LearnHarness](https://github.com/amosblomqvist/learnharness) by amosblomqvist (AGPL-3.0).
