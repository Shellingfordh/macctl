#!/usr/bin/env bash
# Build MacctlMenu.app — universal (arm64 + x86_64) when possible.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-$ROOT/dist/MacctlMenu.app}"
MACOS_MIN="${MACCTL_MACOS_MIN:-12.0}"
SDK="$(xcrun --show-sdk-path 2>/dev/null || true)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "→ Building MacctlMenu.app (universal)"
rm -rf "$OUT"
mkdir -p "$OUT/Contents/MacOS"

compile() {
  local arch="$1"
  local dest="$2"
  local args=(
    "$ROOT/Localize.swift"
    "$ROOT/Metrics.swift"
    "$ROOT/Engine.swift"
    "$ROOT/Cleaner.swift"
    "$ROOT/ChromeLimit.swift"
    "$ROOT/DnsBlock.swift"
    "$ROOT/Updater.swift"
    "$ROOT/main.swift"
    -O
    -target "${arch}-apple-macosx${MACOS_MIN}"
    -o "$dest"
    -framework AppKit
    -framework Foundation
    -framework ServiceManagement
    -framework CryptoKit
    -framework AVFoundation
    -framework ImageIO
  )
  if [[ -n "$SDK" ]]; then
    args+=(-sdk "$SDK")
  fi
  # CLT on Apple Silicon lacks x86_64 Swift compat libs — skip for cross-compile
  if [[ "$arch" == "x86_64" ]]; then
    args+=(-runtime-compatibility-version none)
  fi
  echo "  · $arch"
  swiftc "${args[@]}"
}

compile arm64 "$TMP/MacctlMenu-arm64"
compile x86_64 "$TMP/MacctlMenu-x86_64"
lipo -create -output "$OUT/Contents/MacOS/MacctlMenu" \
  "$TMP/MacctlMenu-arm64" "$TMP/MacctlMenu-x86_64"
file "$OUT/Contents/MacOS/MacctlMenu"

cp "$ROOT/Info.plist" "$OUT/Contents/Info.plist"
mkdir -p "$OUT/Contents/Resources/shared"
if [[ -f "$ROOT/AppIcon.icns" ]]; then
  cp "$ROOT/AppIcon.icns" "$OUT/Contents/Resources/AppIcon.icns"
fi
# Canonical clean tiers + ML path roots (Swift + CLI)
REPO_ROOT="$(cd "$ROOT/.." && pwd)"
cp "$REPO_ROOT/shared/"*.json "$OUT/Contents/Resources/shared/"
# RAM Limiter unpacked extension (vendored; companion app downloaded on first enable)
if [[ -d "$REPO_ROOT/shared/ram-limiter-extension" ]]; then
  rm -rf "$OUT/Contents/Resources/ram-limiter-extension"
  cp -R "$REPO_ROOT/shared/ram-limiter-extension" "$OUT/Contents/Resources/ram-limiter-extension"
fi
# Self-contained CLI inside the app (separate from Terminal install.sh CLI)
bash "$ROOT/bundle-cli.sh" "$OUT"
# bump short version if present
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString 0.3.46" "$OUT/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion 0.3.46" "$OUT/Contents/Info.plist" 2>/dev/null || true
chmod +x "$OUT/Contents/MacOS/MacctlMenu"
# Ad-hoc sign AFTER every Resource write (bundle-cli). Touching files later
# invalidates the seal → Gatekeeper "is damaged" on Intel / download.
xattr -cr "$OUT" 2>/dev/null || true
codesign --force --deep --options runtime --sign - "$OUT"
if ! codesign --verify --deep --strict "$OUT" 2>/dev/null; then
  echo "✗ codesign verify failed — refuse to ship a broken seal" >&2
  codesign --verify --deep --strict --verbose=2 "$OUT" >&2 || true
  exit 1
fi
echo "✓ $OUT (slim zip — Node downloaded once per Mac if needed)"
du -sh "$OUT" | sed 's/^/  size: /'
