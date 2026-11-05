# learning-harness

A macOS app that runs hands-on learning labs with an agent tutor. See [docs/spec.md](docs/spec.md).

## Development tools and Pi Agent IDE

Install the pinned tools and workspace dependencies, then verify the selected prerequisites (the existing preflight command retains its Lens-era name):

```sh
mise trust
mise install
mise exec -- pnpm install --frozen-lockfile
just lens-preflight
mise exec -- pi
```

Grant Pi project trust to load `npm:pi-agent-ide@0.9.4`. Run `/agent-ide-doctor --no-apply` in Pi to inspect IDE's effective tool mappings. The shell preflight checks selected executables, not every optional IDE feature. Xcode supplies `swift` and `sourcekit-lsp`; XcodeGen and Xcode are also required for app builds.

IDE uses the mise-pinned Nick Lockwood `swiftformat`, matching `just fmt` and `just check`, through `.pi/pi-agent-ide/formatters.json`. Project settings disable the conflicting `pi-bg-bash` and `pi-codemode-diff` extensions; IDE supplies the terminal and editing tools instead. SSH support is disabled. A project extension repairs missing execute permissions on node-pty's macOS spawn-helper after installation.

Swift diagnostics arrive asynchronously. An empty SourceKit snapshot is not a completed clean check; `just check` remains the gate, including Node's built-in tests. IDE is not a verified replacement for every Lens scanner. Existing scanner tool pins and Lens install-disable environment variables are retained, but do not enable Lens in this project.

## License

AGPL-3.0, see [LICENSE](LICENSE). The teaching method and prompts are adapted from [LearnHarness](https://github.com/amosblomqvist/learnharness) by amosblomqvist (AGPL-3.0).
