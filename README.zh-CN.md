# macctl

[English](README.md) · **中文**

面向 macOS 的**两套独立产品**（**Apple Silicon** 与 **Intel** 通用）：

| | **MacctlMenu.app**（菜单栏） | **macctl CLI**（终端） |
|--|--|--|
| 用途 | 点菜单监测 / 清理 | 脚本、SSH、Agent |
| 安装 | [Releases](https://github.com/Shellingfordh/macctl/releases) → `MacctlMenu-macos-universal.zip` | `install.sh` 或 `npm i -g` |
| 是否依赖对方 | **否** — 自带清理引擎；有系统 Node 就用，否则**按本机芯片下一次**便携 Node（约 25MB） | **否** — 与菜单栏互不绑定 |

```bash
# 终端 CLI（可选）
macctl              # 扫描 → 勾选 → 清理
macctl scan
macctl clean -a -y
```

---

## MacctlMenu.app（独立 App）

1. 打开 https://github.com/Shellingfordh/macctl/releases  
2. 下载 `MacctlMenu-macos-universal.zip`（Intel + Apple Silicon 通用）  
3. 解压到 `~/Applications`，双击打开  

Release 包保持轻量（只带清理引擎，**不**塞双架构 Node）。首次清理/扫描：有系统 Node 就用，否则只下载**当前芯片**的便携 Node 到 Application Support。**不必**再装终端 CLI。清理在 App 内完成，不弹 Terminal 授权。可选登录启动；可自更新。

---

## macctl CLI（可选）

给终端 / 自动化 / Agent 用：

```bash
curl -fsSL https://raw.githubusercontent.com/Shellingfordh/macctl/main/install.sh | bash
```

```bash
macctl
macctl update
macctl doctor
```

只卸 CLI：

```bash
curl -fsSL https://raw.githubusercontent.com/Shellingfordh/macctl/main/uninstall.sh | bash
```

开发者也可：`npm i -g https://github.com/Shellingfordh/macctl/tarball/main`

---

## 为什么做 macctl

| 项目 | 定位 |
|------|------|
| **Mole** | 综合管家 + Agent Skill |
| **mac-cleaner-cli** | 开发缓存、Docker、JSON |
| **MacCleanCLI** | Python TUI |
| **TidyLeft** | 卸载残留 |
| **SparkClean / OpenClean** | 图形化磁盘图（常要 macOS 14+） |

**macctl** 统一 Intel / M 路径（Homebrew 双前缀），默认流程：扫描 → 勾选分类 → 确认。语言跟随系统（`MACCTL_LANG=zh|en` 可强制）。

---

## 平台

| | |
|--|--|
| 系统 | macOS 12+（在 15 / 26 / 27 测过） |
| 芯片 | Apple Silicon（arm64）与 Intel（x64） |
| 菜单栏 | 通用 `.app`，内嵌双架构 Node |
| CLI 运行时 | `install.sh` 便携 Node，或系统 Node ≥ 20.12 |

```bash
macctl doctor
```

---

## CLI 命令

```
macctl
├── （默认）      扫描 → 勾选 → 清理
├── scan          只读扫描
├── clean         同默认；-a 全选，-y 跳过确认
├── analyze|disk  磁盘热点
├── status|monitor  CPU / 内存 / 磁盘 / GPU
├── uninstall     应用 + 残留
├── system        DNS / Spotlight / Quick Look / purge
├── history       本地审计
├── categories    分类列表
├── agent         Agent 只读计划 JSON
├── menubar|gui   若已有 App 则打开
├── update        更新 CLI（并可刷新 ~/Applications 菜单栏）
└── doctor        架构检查
```

---

## 安全

- 默认只动用户目录，不动 `/System`
- 高风险分类需 `--risky` 或在 App 里显式勾选
- **快速清理（安全）** — 仅缓存/废纸篓/日志等，不确认；结果会显示释放空间
- **清理…** — 安全项 + 风险项（大文件/重复/安装包只扫 **下载** + iOS 备份）。系统「文件与文件夹」只问一次；被拦时引导开一次「完全磁盘访问」。**重启不会清授权**；换装 .app 才可能要再开。

---

## 许可

MIT。能力参考（非代码搬运）：[Mole](https://github.com/tw93/Mole)、[mac-cleaner-cli](https://github.com/guhcostan/mac-cleaner-cli)、[MacCleanCLI](https://github.com/QDenka/MacCleanCLI)、[TidyLeft](https://github.com/seanay-sys/tidyleft) 等。
