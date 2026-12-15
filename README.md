# macctl

**English** · [中文](README.zh-CN.md)

Two separate products for macOS (**Apple Silicon** and **Intel**):

| | **MacctlMenu.app** | **macctl CLI** |
|--|--|--|
| What | Menu bar UI — monitor + clean | Terminal tool for scripts / agents |
| Install | [Releases](https://github.com/Shellingfordh/macctl/releases) → `MacctlMenu-macos-universal.zip` | `install.sh` or `npm i -g` |
| Needs the other? | **No** — ships engine (`cli.cjs`); uses system Node or downloads one arch-matched Node **once** (~25MB) | **No** — optional; independent of the app |

```bash
# Terminal CLI (optional)
macctl              # scan → select → clean
macctl scan
macctl clean -a -y
```

---

## MacctlMenu.app (standalone)

1. Open https://github.com/Shellingfordh/macctl/releases  
2. Download `MacctlMenu-macos-universal.zip` (universal: Intel + Apple Silicon)  
3. Unzip to `~/Applications` and open  

The Release zip stays small (engine only — **not** dual-arch Node). On first clean/scan it uses system Node if present, otherwise downloads a portable Node for **your chip only** into Application Support. **You do not need the Terminal CLI.** Cleaning runs inside the app (no Terminal TCC loops). Optional Start at Login. UI follows system language; the app can self-update from Releases.

---

## macctl CLI (optional)

For Terminal, SSH, CI, or Agent workflows:

```bash
curl -fsSL https://raw.githubusercontent.com/Shellingfordh/macctl/main/install.sh | bash
```

```bash
macctl
macctl update
macctl doctor
```

Uninstall CLI only:

```bash
curl -fsSL https://raw.githubusercontent.com/Shellingfordh/macctl/main/uninstall.sh | bash
```

Developers: `npm i -g https://github.com/Shellingfordh/macctl/tarball/main`

---

## Why macctl

| Project | Focus |
|---------|--------|
| **Mole** | All-in-one cleaner + uninstall + agent skill |
| **mac-cleaner-cli** | Dev caches, Docker, JSON automation |
| **MacCleanCLI** | Python TUI |
| **TidyLeft** | Uninstall leftovers |
| **SparkClean / OpenClean** | GUI + disk maps (often macOS 14+) |

**macctl** unifies Intel / Apple Silicon paths (Homebrew dual prefix), default flow = scan → select categories → confirm. Locale follows `AppleLanguages` / `LANG` (`MACCTL_LANG=zh|en` to force).

---

## Platform

| | |
|--|--|
| OS | macOS 12+ (tested on 15 / 26 / 27) |
| Chip | Apple Silicon (arm64) and Intel (x64) |
| Menu bar | Universal `.app` with embedded Node for both arches |
| CLI runtime | Portable Node via `install.sh`, or system Node ≥ 20.12 |

```bash
macctl doctor
```

---

## CLI commands

```
macctl
├── (default)     scan → select → clean
├── scan          read-only scan
├── clean         same; -a all, -y skip confirm
├── analyze|disk  disk hotspots
├── status|monitor  CPU / RAM / disk / GPU
├── uninstall     apps + leftovers
├── system        DNS / Spotlight / Quick Look / purge
├── history       local audit log
├── categories    category list
├── agent         read-only agent plan JSON
├── menubar|gui   open MacctlMenu.app if present
├── update        refresh CLI (+ menu bar into ~/Applications)
└── doctor        arch / chip check
```

---

## Safety

- User folders only by default — never `/System`
- Risky categories need `--risky` or explicit selection in the app
- **Quick clean (safe)** — caches/trash/logs only, no confirm; result shows freed size
- **Clean…** — safe + risky (large/dupes/installers in **Downloads only** + iOS backups). One system Files & Folders grant; enable Full Disk Access once if macOS blocks it. Relaunch does not clear grants — replacing the .app might.

---

## License

MIT. Inspiration (capability merge, not code copy): [Mole](https://github.com/tw93/Mole), [mac-cleaner-cli](https://github.com/guhcostan/mac-cleaner-cli), [MacCleanCLI](https://github.com/QDenka/MacCleanCLI), [TidyLeft](https://github.com/seanay-sys/tidyleft), and related open cleaners.
