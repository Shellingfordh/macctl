#!/usr/bin/env bash
# curl -fsSL https://raw.githubusercontent.com/Shellingfordh/macctl/main/uninstall.sh | bash
set -euo pipefail

PREFIX="${MACCTL_PREFIX:-$HOME/.macctl}"
BIN_DIR="${MACCTL_BIN_DIR:-$HOME/.local/bin}"

rm -f "$BIN_DIR/macctl"
rm -rf "$PREFIX"
# leftover global npm link/install if any
if command -v npm >/dev/null 2>&1; then
  npm uninstall -g macctl >/dev/null 2>&1 || true
fi

echo "✓ macctl removed ($PREFIX)"
echo "  (PATH lines in shell rc were left untouched — remove manually if you want)"
