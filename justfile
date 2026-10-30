set shell := ["sh", "-cu"]

# Spike diagnostics are advisory; tests still gate.
check:
    # Add new top-level source directories to this Biome path list.
    mise exec -- pnpm exec biome check --no-errors-on-unmatched package.json tsconfig.json biome.jsonc types.d.ts packages
    mise exec -- pnpm exec tsc -p tsconfig.json
    -mise exec -- pnpm exec biome check --no-errors-on-unmatched spike
    -mise exec -- pnpm -r --filter './spike/**' --if-present run typecheck
    mise exec -- node --test
