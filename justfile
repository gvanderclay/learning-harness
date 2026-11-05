set shell := ["sh", "-cu"]

# Authored spike Swift. Generated client code lives under .build/ and is never listed.
spike_swift := "spike/app/App spike/app/Package/Package.swift spike/app/Package/Sources spike/app/Package/Tests"
v1_swift := "app/App app/Package/Package.swift app/Package/Sources app/Package/Tests"
# Gated Biome paths, shared by check and fmt; add new top-level source directories here.
# spike/ is advisory and left unformatted.
biome_paths := "package.json tsconfig.json biome.jsonc packages scripts"
renderer_resources := "app/Package/Sources/Questions/Resources/diagrams.js app/Package/Sources/Questions/Resources/renderer.js app/Package/Sources/Questions/Resources/index.html app/Package/Sources/Questions/Resources/lesson.css"

# Spike diagnostics are advisory; tests still gate.
check:
    mise exec -- pnpm exec biome check --no-errors-on-unmatched {{biome_paths}}
    mise exec -- pnpm exec biome check {{renderer_resources}}
    mise exec -- pnpm exec tsc -p tsconfig.json
    mise exec -- node scripts/check-import-boundaries.ts
    -mise exec -- pnpm exec biome check --no-errors-on-unmatched spike
    -mise exec -- pnpm -r --filter './spike/**' --if-present run typecheck
    mise exec -- node --test
    mise exec -- node packages/server/scripts/contract.ts check
    mise exec -- node spike/backend/scripts/contract.ts check
    swift test --package-path spike/app/Package --quiet
    # Spike Swift format/lint is advisory; version 1 Swift gets the same line without the leading -.
    -mise exec -- swiftformat --cache ignore --lint {{spike_swift}}
    just spike-app-build
    just app-test
    mise exec -- swiftformat --cache ignore --lint {{v1_swift}}
    just app-build
    just app-integration

# Apply Biome's safe fixes and SwiftFormat to authored sources.
fmt:
    mise exec -- pnpm exec biome check --write --no-errors-on-unmatched {{biome_paths}} {{renderer_resources}}
    # A stale SwiftFormat cache can hide changes after configuration updates.
    mise exec -- swiftformat --cache ignore {{spike_swift}} {{v1_swift}}

# Check that the pinned development tools are installed before starting Pi.
tools-preflight:
    mise exec -- sh scripts/tools-preflight.sh

contract:
    mise exec -- node packages/server/scripts/contract.ts write

spike-contract:
    mise exec -- node spike/backend/scripts/contract.ts write

# Sign in with ChatGPT using only .scratch/spike-auth.json (or LH_SPIKE_AUTH_FILE under .scratch/).
spike-login:
    mise exec -- node spike/backend/scripts/login.ts

# Check A2 (ticket 08), on demand and never part of check: the phase switch on live providers.
# Spends real tokens. Logs (credentials redacted) go to .scratch/tmp/a2/.
check-live providers="openai opencode-go" runs="3":
    LH_A2_PROVIDERS="{{providers}}" LH_A2_RUNS={{runs}} mise exec -- pnpm --filter @learning-harness/spike-check-a2 run check:live

# Rescore saved check-live logs offline (no model calls); dirs are relative to the repo root.
check-live-rescore dirs=".scratch/tmp/a2":
    LH_A2_RESCORE="{{dirs}}" mise exec -- node spike/check-a2/live.ts

# Generate the spike's Xcode project from spike/app/project.yml (not committed).
spike-xcodeproj:
    cd spike/app && xcodegen generate --quiet

# Build the spike app with xcodebuild; no Xcode GUI, plugin trust skipped on the command line.
spike-app-build: spike-xcodeproj
    cd spike/app && xcodebuild -project LearningHarnessSpike.xcodeproj -scheme SpikeApp -configuration Debug -derivedDataPath .build/xcode -destination platform=macOS -skipPackagePluginValidation -quiet build

# Build, start the backend on 127.0.0.1 with a fresh token, and run the app until it quits.
# The backend needs LH_LABS_DIR (records go to <LH_LABS_DIR>/<LH_LAB or cache-stampede>/sessions/).
# LH_PROVIDER=faux|openai|opencode-go (default faux), LH_MODEL (real default gpt-6-luna).
# Extra env such as LH_SESSION_ID, LH_AUTOSEND=hello, LH_AUTOANSWER=first and LH_QUIT_AFTER_REPLY=1 is passed through.
spike-app port="4317": spike-app-build
    #!/usr/bin/env bash
    set -euo pipefail
    token=$(openssl rand -hex 16)
    # Records go to a throwaway labs folder unless LH_LABS_DIR points elsewhere.
    export LH_LABS_DIR="${LH_LABS_DIR:-$PWD/.scratch/tmp/labs}"
    LH_TOKEN=$token LH_PORT={{port}} mise exec -- node spike/backend/src/main.ts &
    backend=$!
    trap 'kill $backend 2>/dev/null || true' EXIT
    # Ready when /health answers 200 to this launch's token, so an unrelated listener can't pass.
    deadline=$((SECONDS + 20))
    until curl -sf -o /dev/null -H "Authorization: Bearer $token" http://127.0.0.1:{{port}}/health; do
        kill -0 $backend 2>/dev/null || { echo "backend exited before it was ready" >&2; exit 1; }
        (( SECONDS < deadline )) || { echo "backend not ready after 20 s" >&2; exit 1; }
        sleep 0.2
    done
    LH_TOKEN=$token LH_BASE_URL=http://127.0.0.1:{{port}} spike/app/.build/xcode/Build/Products/Debug/LearningHarnessSpike.app/Contents/MacOS/LearningHarnessSpike

app-resources:
    mise exec -- node scripts/app-resources.ts

app-test: app-resources
    swift test --package-path app/Package

app-xcodeproj:
    cd app && xcodegen generate --quiet

app-build: app-resources app-xcodeproj
    cd app && xcodebuild -project LearningHarness.xcodeproj -scheme LearningHarnessApp -configuration Debug -derivedDataPath .build/xcode -destination platform=macOS -skipPackagePluginValidation -quiet build

app-integration: app-resources
    mise exec -- node scripts/faux-app.ts --test

app: app-build
    mise exec -- node scripts/faux-app.ts

# Open a prepared faux question without the development popover (Debug only).
app-preview state="question": app-build
    mise exec -- node scripts/faux-app.ts --preview {{state}}

# Append to the running scroll preview; reuse the printed ID for an uncertain retry.
preview-append id="":
    mise exec -- node scripts/preview-append.ts {{id}}
