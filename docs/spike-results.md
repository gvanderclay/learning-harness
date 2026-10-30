# Spike results

## Repository tooling

- Node 24.22.0 and pnpm 10.33.0: a fresh clone with the untracked tooling copied in passed `mise install`, `mise exec -- pnpm install --frozen-lockfile`, and `just check` with zero tests.
- Biome 2.6.4 extending `ultracite/biome/core` 8.1.0 reported `lint/nursery/noFloatingPromises` for a deliberately floating promise. Both requested nursery rules are enabled.
- A temporary workspace package exported an `index.ts` containing a typed value. Node imported it by package name through pnpm's workspace link and printed `type stripping works` without a build; the fixture was removed.
- With `allowImportingTsExtensions` enabled and `noEmit` set, a relative `./value.ts` import passed `tsc -p tsconfig.json` and ran under Node 24.
- Gate behaviour, checked on a fresh clone with one fixture at a time: under `packages/`, a type error in a package with no scripts, a floating promise, a format error and a failing test each failed `just check`. A failing test under `spike/` failed it too. A spike file with format, lint (floating promise) and type errors printed those diagnostics and `just check` still exited 0.
- The root `types.d.ts` (`export {}`) exists because `tsc -p tsconfig.json` fails with "No inputs were found" while no version 1 package exists yet. It can go once one does.

The gate typechecks TypeScript outside `spike/` using the root tsconfig. Spike packages are typechecked by their own scripts, with diagnostics advisory; spike format and lint diagnostics are advisory too. Tests gate everywhere. Contract drift and Swift checks will be added when those components exist.
