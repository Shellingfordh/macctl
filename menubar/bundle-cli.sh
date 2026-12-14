#!/usr/bin/env bash
# Embed a self-contained CLI (Node + single-file cjs) into MacctlMenu.app Resources.
# App and Terminal CLI are separate products — this makes the .app standalone.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$ROOT/.." && pwd)"
APP="${1:?usage: bundle-cli.sh /path/to/MacctlMenu.app}"
RES="$APP/Contents/Resources"
NODE_VERSION="${MACCTL_NODE_VERSION:-v22.12.0}"
CACHE="$ROOT/.cache/node-${NODE_VERSION}"

mkdir -p "$RES/runtime" "$RES/macctl" "$CACHE"

echo "→ Embedding CLI runtime into app"

# --- Single-file CLI (no node_modules needed at runtime) ---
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
printf '%s\n' "$NODE_VERSION" > "$RES/macctl/RUNTIME_VERSION"

# --- Portable Node for both Intel and Apple Silicon ---
fetch_node() {
  local arch="$1" # arm64 | x64
  local dest="$RES/runtime/node-darwin-${arch}"
  local tgz="node-${NODE_VERSION}-darwin-${arch}.tar.gz"
  local cached="$CACHE/$tgz"
  if [[ ! -f "$cached" ]]; then
    echo "  · downloading Node $NODE_VERSION ($arch)…"
    curl -fsSL "https://nodejs.org/dist/${NODE_VERSION}/${tgz}" -o "$cached"
  else
    echo "  · cached Node $NODE_VERSION ($arch)"
  fi
  local extract
  extract="$(mktemp -d)"
  tar -xzf "$cached" -C "$extract" --strip-components=1
  cp "$extract/bin/node" "$dest"
  chmod +x "$dest"
  # Drop debug symbols — keeps universal zip smaller
  /usr/bin/strip -x "$dest" 2>/dev/null || true
  rm -rf "$extract"
}

fetch_node arm64
fetch_node x64

# Tiny launcher for debugging inside the bundle
cat > "$RES/macctl/run" <<'EOF'
#!/bin/bash
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ARCH="$(uname -m)"
case "$ARCH" in
  arm64) NODE="$ROOT/runtime/node-darwin-arm64" ;;
  x86_64) NODE="$ROOT/runtime/node-darwin-x64" ;;
  *) echo "unsupported arch: $ARCH" >&2; exit 1 ;;
esac
exec "$NODE" "$ROOT/macctl/cli.cjs" "$@"
EOF
chmod +x "$RES/macctl/run"

echo "✓ Embedded CLI → $RES/macctl (Node $NODE_VERSION arm64+x64)"
du -sh "$RES/macctl/cli.cjs" "$RES/runtime/node-darwin-arm64" "$RES/runtime/node-darwin-x64" | sed 's/^/  /'
