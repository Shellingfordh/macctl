#!/usr/bin/env bash
# macctl one-line installer — no preinstalled Node / Homebrew required.
# Usage: curl -fsSL https://raw.githubusercontent.com/Shellingfordh/macctl/main/install.sh | bash
set -euo pipefail

REPO="Shellingfordh/macctl"
BRANCH="${MACCTL_BRANCH:-main}"
NODE_VERSION="${MACCTL_NODE_VERSION:-v22.12.0}"
PREFIX="${MACCTL_PREFIX:-$HOME/.macctl}"
BIN_DIR="${MACCTL_BIN_DIR:-$HOME/.local/bin}"
APP_DIR="$PREFIX/app"
RUNTIME_DIR="$PREFIX/runtime"
WRAPPER="$PREFIX/bin/macctl"

red() { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }
dim() { printf '\033[2m%s\033[0m\n' "$*"; }

if [[ "$(uname -s)" != "Darwin" ]]; then
  red "macctl only supports macOS."
  exit 1
fi

ARCH="$(uname -m)"
case "$ARCH" in
  arm64) NODE_ARCH="arm64" ;;
  x86_64) NODE_ARCH="x64" ;;
  *)
    red "Unsupported CPU: $ARCH (need Apple Silicon or Intel)"
    exit 1
    ;;
esac

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || {
    red "Missing required command: $1"
    exit 1
  }
}

need_cmd curl
need_cmd tar
need_cmd mkdir
need_cmd ln

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

echo "→ Installing macctl into $PREFIX"
mkdir -p "$PREFIX/bin" "$BIN_DIR" "$tmpdir"

# --- Portable Node (only if system Node is too old / missing) ---
pick_node() {
  if command -v node >/dev/null 2>&1; then
    local major
    major="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
    if [[ "$major" -ge 20 ]]; then
      command -v node
      return 0
    fi
  fi
  return 1
}

NODE_BIN=""
if NODE_BIN="$(pick_node)"; then
  dim "Using system Node: $("$NODE_BIN" -v)"
else
  echo "→ Fetching portable Node $NODE_VERSION ($NODE_ARCH)…"
  NODE_TGZ="node-${NODE_VERSION}-darwin-${NODE_ARCH}.tar.gz"
  NODE_URL="https://nodejs.org/dist/${NODE_VERSION}/${NODE_TGZ}"
  curl -fsSL "$NODE_URL" -o "$tmpdir/$NODE_TGZ"
  rm -rf "$RUNTIME_DIR"
  mkdir -p "$RUNTIME_DIR"
  tar -xzf "$tmpdir/$NODE_TGZ" -C "$RUNTIME_DIR" --strip-components=1
  NODE_BIN="$RUNTIME_DIR/bin/node"
  dim "Portable Node: $("$NODE_BIN" -v)"
fi

NPM_BIN="$(dirname "$NODE_BIN")/npm"
if [[ ! -x "$NPM_BIN" ]]; then
  # system node without sibling npm — fall back to portable
  echo "→ npm missing beside Node; fetching portable Node…"
  NODE_TGZ="node-${NODE_VERSION}-darwin-${NODE_ARCH}.tar.gz"
  NODE_URL="https://nodejs.org/dist/${NODE_VERSION}/${NODE_TGZ}"
  curl -fsSL "$NODE_URL" -o "$tmpdir/$NODE_TGZ"
  rm -rf "$RUNTIME_DIR"
  mkdir -p "$RUNTIME_DIR"
  tar -xzf "$tmpdir/$NODE_TGZ" -C "$RUNTIME_DIR" --strip-components=1
  NODE_BIN="$RUNTIME_DIR/bin/node"
  NPM_BIN="$RUNTIME_DIR/bin/npm"
fi

# --- App package ---
echo "→ Downloading macctl ($BRANCH)…"
curl -fsSL "https://github.com/${REPO}/archive/refs/heads/${BRANCH}.tar.gz" -o "$tmpdir/macctl.tgz"
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR"
tar -xzf "$tmpdir/macctl.tgz" -C "$APP_DIR" --strip-components=1

if [[ ! -f "$APP_DIR/dist/index.mjs" ]]; then
  red "Package missing dist/index.mjs — cannot install."
  exit 1
fi

echo "→ Installing dependencies…"
(
  cd "$APP_DIR"
  # npm's shebang is `env node` — keep the chosen Node first on PATH
  export PATH="$(dirname "$NODE_BIN"):$PATH"
  "$NPM_BIN" install --omit=dev --no-fund --no-audit --silent
)

# --- Wrapper (absolute Node path — required for menu bar / GUI launches) ---
# Do NOT use `#!/usr/bin/env node`: LaunchAgents / MacctlMenu inherit a tiny PATH.
cat > "$WRAPPER" <<EOF
#!/bin/bash
# macctl CLI launcher (install.sh) — pinned Node, works from Terminal and MacctlMenu.app
exec "$NODE_BIN" "$APP_DIR/dist/index.mjs" "\$@"
EOF
chmod +x "$WRAPPER"
ln -sfn "$WRAPPER" "$BIN_DIR/macctl"
# Drop a marker so the menu bar can detect the official install
mkdir -p "$PREFIX"
printf '%s\n' "$NODE_BIN" > "$PREFIX/node-path"
printf '%s\n' "$APP_DIR/dist/index.mjs" > "$PREFIX/entry-mjs"

# --- PATH hint (only auto-edit shell rc for default ~/.local/bin) ---
path_ok=0
case ":$PATH:" in
  *":$BIN_DIR:"*) path_ok=1 ;;
esac

if [[ "$path_ok" -eq 0 ]]; then
  export PATH="$BIN_DIR:$PATH"
  DEFAULT_BIN="$HOME/.local/bin"
  if [[ "$BIN_DIR" == "$DEFAULT_BIN" ]]; then
    SHELL_NAME="$(basename "${SHELL:-bash}")"
    RC=""
    case "$SHELL_NAME" in
      zsh) RC="$HOME/.zshrc" ;;
      bash) RC="$HOME/.bash_profile" ;;
      fish) RC="$HOME/.config/fish/config.fish" ;;
      *) RC="$HOME/.profile" ;;
    esac
    LINE="export PATH=\"$BIN_DIR:\$PATH\""
    if [[ "$SHELL_NAME" == "fish" ]]; then
      LINE="fish_add_path $BIN_DIR"
    fi
    if [[ -n "$RC" ]] && ! grep -Fqs "$BIN_DIR" "$RC" 2>/dev/null; then
      printf '\n# macctl\n%s\n' "$LINE" >> "$RC"
      dim "Added $BIN_DIR to PATH in $RC"
    fi
  else
    dim "Add to PATH: export PATH=\"$BIN_DIR:\$PATH\""
  fi
fi

# --- Menu bar: GitHub Release zip → /Applications (system Apps, not ~/Applications) ---
MENU_DEST="${MACCTL_MENU_DEST:-/Applications/MacctlMenu.app}"
install_app_to_applications() {
  local src="$1"
  local dest="$2"
  rm -rf "$HOME/Applications/MacctlMenu.app" 2>/dev/null || true
  if [[ -w "$(dirname "$dest")" ]] || [[ -w /Applications ]]; then
    rm -rf "$dest"
    if command -v ditto >/dev/null 2>&1; then
      ditto "$src" "$dest"
    else
      cp -R "$src" "$dest"
    fi
    return 0
  fi
  # Need admin to write /Applications
  echo "→ Installing menu bar to /Applications (admin password may be required)…"
  local qsrc qdest
  qsrc="$(printf '%q' "$src")"
  qdest="$(printf '%q' "$dest")"
  if osascript -e "do shell script \"rm -rf ${qdest} && ditto ${qsrc} ${qdest}\" with administrator privileges" 2>/dev/null; then
    return 0
  fi
  return 1
}
install_menubar_release() {
  need_cmd unzip
  local api json url
  api="https://api.github.com/repos/${REPO}/releases/latest"
  echo "→ Installing menu bar from latest GitHub Release…"
  json="$(curl -fsSL -H 'Accept: application/vnd.github+json' -H 'User-Agent: macctl-install' "$api")"
  url="$(printf '%s' "$json" | /usr/bin/python3 -c '
import json,sys
j=json.load(sys.stdin)
for a in j.get("assets") or []:
  if a.get("name")=="MacctlMenu-macos-universal.zip":
    print(a.get("browser_download_url") or "")
    break
' 2>/dev/null || true)"
  if [[ -z "$url" ]]; then
    return 1
  fi
  curl -fsSL "$url" -o "$tmpdir/MacctlMenu.zip"
  rm -rf "$tmpdir/menu_extract"
  mkdir -p "$tmpdir/menu_extract"
  unzip -qo "$tmpdir/MacctlMenu.zip" -d "$tmpdir/menu_extract"
  local app
  app="$(find "$tmpdir/menu_extract" -name 'MacctlMenu.app' -type d | head -1)"
  if [[ -z "$app" || ! -d "$app" ]]; then
    return 1
  fi
  if ! install_app_to_applications "$app" "$MENU_DEST"; then
    red "Could not install to /Applications — drag MacctlMenu.app there manually."
    return 1
  fi
  green "✓ Menu bar → $MENU_DEST"
  return 0
}

if ! install_menubar_release; then
  if command -v swiftc >/dev/null 2>&1 && [[ -f "$APP_DIR/menubar/build.sh" ]]; then
    echo "→ Building menu bar app locally…"
    if bash "$APP_DIR/menubar/build.sh" "$APP_DIR/menubar/dist/MacctlMenu.app"; then
      if install_app_to_applications "$APP_DIR/menubar/dist/MacctlMenu.app" "$MENU_DEST"; then
        dim "Menu bar built → $MENU_DEST"
      else
        dim "Menu bar built but not copied to /Applications (permission)"
      fi
    else
      dim "Menu bar build skipped (swiftc failed)"
    fi
  else
    dim "Menu bar skipped (no release zip / no swiftc)"
  fi
fi

green "✓ macctl CLI installed"
echo "  cli:     macctl"
echo "  menubar: open -a \"$MENU_DEST\"   # standalone app (bundled engine)"
echo "  update:  macctl update"
echo "  path:    $BIN_DIR/macctl"
dim "Note: MacctlMenu.app and the Terminal CLI are separate products."
if ! command -v macctl >/dev/null 2>&1; then
  dim "Open a new terminal, or: export PATH=\"$BIN_DIR:\$PATH\""
fi

"$BIN_DIR/macctl" doctor || true
