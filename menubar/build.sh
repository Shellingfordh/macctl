#!/usr/bin/env bash
# Build MacctlMenu.app (menu bar) — needs Swift + macOS SDK (Xcode CLT ok).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-$ROOT/dist/MacctlMenu.app}"
BIN="$OUT/Contents/MacOS/MacctlMenu"
SDK="$(xcrun --show-sdk-path 2>/dev/null || true)"

echo "→ Building MacctlMenu.app"
rm -rf "$OUT"
mkdir -p "$(dirname "$BIN")"

ARGS=(
  "$ROOT/main.swift"
  -O
  -o "$BIN"
  -framework AppKit
  -framework Foundation
)
if [[ -n "$SDK" ]]; then
  ARGS+=(-sdk "$SDK")
fi

swiftc "${ARGS[@]}"
cp "$ROOT/Info.plist" "$OUT/Contents/Info.plist"
chmod +x "$BIN"
echo "✓ $OUT"
echo "  open -a \"$OUT\"   or:  macctl menubar"
