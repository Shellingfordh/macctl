#!/usr/bin/env bash
# Embed cleanup engine (single-file cli.cjs) into MacctlMenu.app — keep the zip small.
# Node is NOT shipped in the zip (~90MB×2). The app fetches one arch-matched Node
# on first use into Application Support (or uses system Node if present).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$ROOT/.." && pwd)"
APP="${1:?usage: bundle-cli.sh /path/to/MacctlMenu.app}"
RES="$APP/Contents/Resources"
NODE_VERSION="${MACCTL_NODE_VERSION:-v22.12.0}"

mkdir -p "$RES/macctl"
rm -rf "$RES/runtime"

echo "→ Embedding slim CLI engine (no Node binary in zip)"

if [[ ! -f "$REPO_ROOT/src/index.ts" ]]; then
  echo "missing src/index.ts" >&2
  exit 1
fi
(
  cd "$REPO_ROOT"
  if [[ ! -d node_modules ]]; then
    npm install --omit=dev --no-fund --no-audit --silent
  fi
  npx --yes esbuild src/index.ts \
    --bundle \
    --platform=node \
    --target=node20 \
    --format=cjs \
    --outfile="$RES/macctl/cli.cjs"
)
chmod 644 "$RES/macctl/cli.cjs"
# Shared tier / ML path contracts (single source for CLI runtime + Swift Resources)
mkdir -p "$RES/shared"
cp "$REPO_ROOT/shared/"*.json "$RES/shared/"
cp "$REPO_ROOT/shared/"*.json "$RES/macctl/"
printf '%s\n' "$NODE_VERSION" > "$RES/macctl/RUNTIME_VERSION"

cat > "$RES/macctl/run" <<'EOF'
#!/bin/bash
# Dev helper: prefer system node; Application Support node is managed by the app.
ROOT="$(cd "$(dirname "$0")" && pwd)"
if command -v node >/dev/null 2>&1; then
  exec node "$ROOT/cli.cjs" "$@"
fi
SUPPORT="$HOME/Library/Application Support/com.shellingfordh.macctl.menubar/runtime/node"
if [[ -x "$SUPPORT" ]]; then
  exec "$SUPPORT" "$ROOT/cli.cjs" "$@"
fi
echo "No Node yet — open MacctlMenu once (it downloads a portable runtime)." >&2
exit 1
EOF
chmod +x "$RES/macctl/run"

echo "✓ Engine → $RES/macctl/cli.cjs ($(du -h "$RES/macctl/cli.cjs" | awk '{print $1}'))"
echo "  Node: download-on-first-use ($NODE_VERSION, current Mac arch only)"
