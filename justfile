set shell := ["sh", "-cu"]

v1_swift := "app/App app/Package/Package.swift app/Package/Sources app/Package/Tests"
# Gated Biome paths, shared by check and fmt; add new top-level source directories here.
biome_paths := "package.json tsconfig.json biome.jsonc packages scripts"
# Lower priority and fewer jobs keep the Mac usable during builds and checks (docs/decisions.md §56).
# Not `taskpolicy -b`: it confines work to the two efficiency cores and stalls builds. Put
# `gentle` on leaf commands only; `nice` adds up when one niced recipe runs another.
# Priority does not reduce how many cores a check uses; the caps do: four compile jobs here, four
# Node test files at once (`LH_TEST_JOBS=<n>` or `LH_TEST_JOBS=max just check` to change it), and
# one check at a time across every worktree (scripts/check-receipt.ts).
gentle := "nice -n 10"
build_jobs := "4"
renderer_resources := "app/Package/Sources/Questions/Resources/diagrams.js app/Package/Sources/Questions/Resources/renderer.js app/Package/Sources/Questions/Resources/index.html app/Package/Sources/Questions/Resources/lesson.css"

# Reuse only a success receipt covering the current inputs; force also checks unlisted machine state.
check mode="":
    @mise exec -- node scripts/check-receipt.ts {{mode}}

check-status:
    @mise exec -- node scripts/check-receipt.ts status

[private]
_check:
    mise exec -- pnpm exec biome check --no-errors-on-unmatched {{biome_paths}}
    mise exec -- pnpm exec biome check {{renderer_resources}}
    {{gentle}} mise exec -- pnpm exec tsc -p tsconfig.json
    mise exec -- node scripts/check-import-boundaries.ts
    mise exec -- node scripts/check-test-conventions.ts
    {{gentle}} mise exec -- node scripts/run-node-tests.ts
    mise exec -- node packages/server/scripts/contract.ts check
    just app-test
    mise exec -- swiftformat --cache ignore --lint {{v1_swift}}
    just app-build
    just app-integration

# Fast TypeScript subset of check (Biome, tsc, node tests) for agent hooks and goal gates; not a substitute for check.
check-fast:
    mise exec -- pnpm exec biome check --no-errors-on-unmatched {{biome_paths}}
    mise exec -- pnpm exec biome check {{renderer_resources}}
    {{gentle}} mise exec -- pnpm exec tsc -p tsconfig.json
    {{gentle}} mise exec -- node scripts/run-node-tests.ts

# Apply Biome's safe fixes and SwiftFormat to authored sources.
fmt:
    mise exec -- pnpm exec biome check --write --no-errors-on-unmatched {{biome_paths}} {{renderer_resources}}
    # A stale SwiftFormat cache can hide changes after configuration updates.
    mise exec -- swiftformat --cache ignore {{v1_swift}}

# Check that the pinned development tools are installed before starting Pi.
tools-preflight:
    mise exec -- sh scripts/tools-preflight.sh

contract:
    mise exec -- node packages/server/scripts/contract.ts write

# Sign in with ChatGPT to the app-owned credential store.
login:
    mise exec -- node packages/models/scripts/login.ts

# Stop all backend/login processes before clearing a dead credential lock.
unlock:
    mise exec -- node packages/models/scripts/unlock.ts

# One real ChatGPT request; spends tokens and is not part of check.
check-live:
    @mise exec -- node packages/models/scripts/check-live.ts

# Real Claude Code; spends tokens, never part of check.
check-claude-code:
    @mise exec -- node packages/models/scripts/check-claude-code.ts

app-resources:
    mise exec -- node scripts/app-resources.ts

app-test: app-resources
    {{gentle}} mise exec -- swift test --jobs {{build_jobs}} --package-path app/Package

app-xcodeproj:
    cd app && xcodegen generate --quiet

app-build: app-resources app-xcodeproj
    cd app && {{gentle}} mise exec -- xcodebuild -jobs {{build_jobs}} -project LearningHarness.xcodeproj -scheme LearningHarnessApp -configuration Debug -derivedDataPath .build/xcode -destination platform=macOS -skipPackagePluginValidation -quiet build

app-integration: app-resources
    {{gentle}} mise exec -- node scripts/faux-app.ts --test

[positional-arguments]
app *args: app-build
    mise exec -- node scripts/faux-app.ts "$@"

# Real ChatGPT; no session or tutor turn is started by the launcher.
[positional-arguments]
app-live *args: app-build
    mise exec -- node scripts/live-app.ts "$@"

# Headless real ChatGPT session; spends tokens on say/answer/continue, never part of check.
[positional-arguments]
live-drive *args:
    mise exec -- node scripts/live-drive.ts "$@"

# Build an archived course through approval, chapters and joining; review/status use no model.
[positional-arguments]
build-course *args:
    LH_INVOCATION_DIR={{quote(invocation_directory())}} mise exec -- node scripts/build-course.ts "$@"

# Open a prepared faux question without the development popover (Debug only).
app-preview state="question": app-build
    mise exec -- node scripts/faux-app.ts --preview {{state}}

# Append to the running scroll preview; reuse the printed ID for an uncertain retry.
preview-append id="":
    mise exec -- node scripts/preview-append.ts {{id}}

# Read-only private diagnostics from the saved record and optional provider captures.
[positional-arguments]
debug-session *args:
    mise exec -- node scripts/debug-session.ts "$@"
