# learning-harness

A macOS app that runs hands-on learning labs with an agent tutor. See [docs/spec.md](docs/spec.md).

## Development tools and Pi Lens

Install the pinned tools and workspace dependencies, then verify the selected Lens prerequisites:

```sh
mise trust
mise install
mise exec -- pnpm install --frozen-lockfile
just lens-preflight
mise exec -- pi
```

Grant Pi project trust to load the project-local `npm:pi-lens@4.4.8` package. The preflight checks the selected executables, not every optional Lens tool or scanner. Xcode's Swift toolchain supplies `swift` and `sourcekit-lsp`; XcodeGen and Xcode are also required for app builds. Mise sets Lens's tool and LSP install-disable flags, while scanner defaults remain enabled. These flags are not a network sandbox: published Lens has native lazy-download paths that may bypass them. Review the package and use OS-level controls if downloads must be prohibited. Lens diagnostics can be incomplete or falsely clean; `just check` remains the gate, including Node's built-in tests. Format with `just fmt`.

## License

AGPL-3.0, see [LICENSE](LICENSE). The teaching method and prompts are adapted from [LearnHarness](https://github.com/amosblomqvist/learnharness) by amosblomqvist (AGPL-3.0).
