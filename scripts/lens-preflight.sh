#!/bin/sh
# Run via mise exec; missing tools are errors, not a Lens clean verdict.
set -eu
missing=0
for tool in node pnpm swift swiftformat sourcekit-lsp typescript-language-server vscode-css-language-server vscode-json-language-server vscode-html-language-server yaml-language-server marksman markdownlint-cli2 opengrep gitleaks; do
  if command -v "$tool" >/dev/null 2>&1; then
    printf '%-28s %s\n' "$tool" "$(command -v "$tool")"
  else
    printf '%-28s MISSING\n' "$tool" >&2
    missing=1
  fi
done
if ! pnpm exec biome --version; then
  echo 'Biome missing: run mise exec -- pnpm install --frozen-lockfile' >&2
  missing=1
fi
if ! pnpm exec tsc --version; then
  echo 'TypeScript missing: run mise exec -- pnpm install --frozen-lockfile' >&2
  missing=1
fi
exit "$missing"
