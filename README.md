# macctl

**Universal macOS CLI** — 同时支持 **Apple Silicon（M 系列）** 与 **Intel**。

一套命令完成：系统垃圾扫描 / 安全清理、开发环境缓存、应用卸载与残留、磁盘分析、系统维护，以及给 Cursor / Codex / Claude 用的 **Agent 只读计划接口**。

> 设计参考（能力整合，非代码搬运）：[Mole](https://github.com/tw93/Mole)、[guhcostan/mac-cleaner-cli](https://github.com/guhcostan/mac-cleaner-cli)、[QDenka/MacCleanCLI](https://github.com/QDenka/MacCleanCLI)、[TidyLeft](https://github.com/seanay-sys/tidyleft)、[SparkClean](https://github.com/georgekhananaev/spark-clean)、[OpenClean](https://github.com/leoAnimesh/OpenClean)、[abansod/mac-cleaner](https://github.com/abansod/mac-cleaner)。

```bash
macctl              # 扫描 → 勾选分类 → 确认清理
macctl scan         # 只扫描
macctl clean -a -y  # 全选并跳过确认（脚本用）
macctl menubar      # 菜单栏：点图标下拉扫描 / 清理
```

---

## 为什么做 macctl

开源生态里名字容易混淆：

| 项目 | 定位 |
|------|------|
| **Mole** | 综合管家（清理 + 卸载 + 分析 + 维护 + Agent Skill） |
| **mac-cleaner-cli** | 开发者向：项目产物、Docker、JSON 自动化 |
| **MacCleanCLI** | Python TUI，功能广但测试覆盖有限 |
| **TidyLeft** | 卸载残留专项（Bundle ID / Team ID） |
| **SparkClean / OpenClean** | 图形化 + 磁盘地图（常要求 macOS 14+） |

**macctl** 把这些能力收成一条 Intel / M 芯片通用的 CLI：路径规则不绑定架构，Homebrew 双前缀自动识别；默认流程与 mac-cleaner-cli 一致——**先扫描、勾选分类、再确认删除**。界面语言跟随系统（`AppleLanguages` / `LANG`，可用 `MACCTL_LANG=zh|en` 强制）。

---

## 安装（两件东西，别混）

| 组件 | 是什么 | 怎么装 |
|------|--------|--------|
| **macctl CLI** | 真正扫描 / 清理的命令行（自带或固定便携 Node） | **必装**：下面的 `install.sh` |
| **MacctlMenu.app** | 菜单栏 UI，只调用本机已装的 CLI | Release zip / `install.sh` 自动装到 `~/Applications` |

菜单栏 **不是** 独立完整 App：不内置 Node。只下 zip、不装 CLI，点 Clean 会失败（Intel 上常见 `env: node: No such file or directory`，因为 GUI 进程 PATH 很短）。

### 1）装 CLI（Intel / Apple Silicon 同一条）

**不需要**本机已有 Node；脚本按芯片拉对应便携 Node，并写入 `~/.macctl/bin/macctl`（绝对路径启动，菜单栏也能用）：

```bash
curl -fsSL https://raw.githubusercontent.com/Shellingfordh/macctl/main/install.sh | bash
```

```bash
macctl          # 终端里用 CLI
macctl update   # 以后更新 CLI + 菜单栏
macctl doctor   # 看芯片 / 架构是否正常
```

卸载：

```bash
curl -fsSL https://raw.githubusercontent.com/Shellingfordh/macctl/main/uninstall.sh | bash
```

### 2）菜单栏 App

- `install.sh` 会尽量从 [GitHub Releases](https://github.com/Shellingfordh/macctl/releases) 装 `MacctlMenu.app` → `~/Applications`
- 或手动下 `MacctlMenu-macos-universal.zip`，解压到 `~/Applications` 后打开
- **务必先完成上面的 CLI 安装**，再开菜单栏
- 清理在 App 内完成，**不会**为了 clean 去开 Terminal，也就**不会**反复弹 Terminal 隐私授权
- 登录时启动：菜单里勾选（系统「登录项」，一般不用输密码）
- 界面语言跟随系统；启动后会静默检查 Release 自更新

开发者也可 `npm i -g …`，但菜单栏更推荐 **install.sh**：npm 全局脚本是 `env node`，在菜单栏环境下容易找不到 Node。

---

## 平台兼容

| | |
|--|--|
| 系统 | macOS 12+（在 macOS 15/26/27 开发测试） |
| 芯片 | **Apple Silicon（arm64）** 与 **Intel（x64）** |
| 运行时 | 安装脚本自带便携 Node；或系统 Node ≥ 20.12 |
| Homebrew | `/opt/homebrew`（Apple Silicon）与 `/usr/local`（Intel）均可 |

```bash
macctl doctor
```

会打印芯片、架构、系统版本，以及当前是否受支持。

---

## 命令一览

```
macctl
├── （无子命令）  扫描 → 勾选 → 确认清理
├── scan          仅扫描（只读）
├── clean         同默认流程；-a 全选，-y 跳过确认
├── analyze|disk  磁盘 + 平台热点
├── status|monitor CPU / 内存 / 磁盘快照
├── uninstall     卸载 App + Bundle ID 关联文件
├── system        DNS / Spotlight / Quick Look / purge
├── history       本地操作审计
├── categories    分类列表
├── agent         Agent 计划 JSON（永不删除）
├── menubar|gui   打开菜单栏 App（依赖已安装的 CLI）
├── update        从 GitHub 更新 CLI + 菜单栏
└── doctor        Intel / Apple Silicon 兼容检查
```


### 1. 默认流程（扫描 → 勾选 → 确认）

```bash
macctl                  # 交互清理
macctl -r               # 含高风险分类
macctl scan             # 只看不删
macctl scan --json      # 脚本 / Agent
```

### 2. 清理

```bash
macctl clean            # 扫描后勾选分类，再确认删除
macctl clean -a -y      # 全选 + 跳过确认（脚本）
macctl clean -c browser
macctl clean -r         # 含高风险分类
macctl clean --dry-run  # 勾选后只预览
```

**规则：**

- 默认先扫描，再勾选分类，最后确认才删  
- `-a` / `-c` / `-y` 可跳过勾选；仅 `-y` 时仍会勾选界面除非配 `-a`  
- `risky` 分类必须显式 `-r`  
- Docker Volume / iOS 备份 / 邮件附件不会静默删  
- 语言：跟随系统；`MACCTL_LANG=zh` 或 `en` 可强制  

### 3. 磁盘分析

```bash
macctl analyze
macctl analyze --json
```

输出：芯片与架构、内存、`df`、常见热点目录体积（Caches、Xcode、Downloads、Homebrew…）。

### 4. 卸载与残留

```bash
macctl uninstall                 # 交互选择 App，预览关联文件
macctl uninstall --leftovers-only
macctl clean -c leftovers -r     # 清卸载残留（需 -r）
```

关联扫描参考 TidyLeft 思路：用 `CFBundleIdentifier` 匹配 Preferences / Caches / Containers / LaunchAgents / Saved State。

### 5. 系统维护

```bash
macctl system --dns --dry-run
macctl system --quicklook
macctl system --spotlight      # 需管理员权限
macctl system --memory         # sudo purge；不保证长期「加速」
macctl system --purgeable
macctl system --login-cache    # 清理登录项缓存 plist
```

说明：macOS 自有内存压缩；`purge` 只是维护手段，不是魔法加速器。

### 6. 状态与历史

```bash
macctl status
macctl history
macctl history --json
```

历史写在 `~/.macctl/history.jsonl`。

### 7. Agent 接口

```bash
macctl agent
macctl agent --risky
```

输出机器可读计划 JSON：平台信息、分类汇总、建议命令、**禁止自动删除清单**。  
Agent 应先展示计划，用户确认后再执行 `macctl clean -y`。

---

## 清理分类

| ID | 说明 | 风险 |
|----|------|------|
| `trash` | 废纸篓 | safe |
| `temp` | 临时文件 | safe |
| `finder` | QuickLook / 字体缓存 / `.DS_Store` | safe |
| `browser` | Chrome/Safari/Firefox/Edge/Brave/Arc/Tor… **仅缓存** | safe |
| `user-cache` | 其他 `~/Library/Caches` | moderate |
| `user-logs` | 用户日志 | moderate |
| `dev` | npm/yarn/pnpm/bun、pip/pipenv/poetry、Cargo、Go、Xcode、Android、JetBrains… | moderate |
| `apps` | 微信/QQ/WPS/Office/Adobe/Steam/Teams/Discord/Spotify… | moderate |
| `homebrew` | brew 缓存（双前缀感知） | moderate |
| `launch-orphans` | 指向不存在程序的 LaunchAgents | moderate |
| `installer` | 旧 DMG/PKG/ZIP | risky |
| `leftovers` | 卸载残留 | risky |
| `large-files` | 大文件预览 | risky |
| `duplicates` | 同名同大小候选（未做内容哈希） | risky |
| `ios-backups` | iPhone/iPad 本地备份 | risky |
| `mail-attachments` | 邮件附件 | risky |
| `docker` | `docker system df` 提示（不删 Volume） | risky |

```bash
macctl categories
```

---

## 能力对照（我们实现了什么）

对照选型清单的 13 个模块：

| 模块 | macctl |
|------|--------|
| 系统垃圾 / 浏览器缓存 / 日志 | ✅ |
| 开发环境缓存（多栈） | ✅ |
| 应用卸载 + Bundle ID 残留 | ✅ |
| 磁盘热点分析 | ✅ |
| 重复文件（轻量） | ✅ 文件名+大小 |
| Docker 提示 | ✅ 只读提示，Volume 保护 |
| DNS / Quick Look / Spotlight / purge | ✅ |
| 启动项孤儿检测 | ✅ |
| iOS 备份列出 | ✅ 强制人工确认 |
| Time Machine 可清除空间 | ◐ 通过 `tmutil thinlocalsnapshots` |
| 状态监控 | ✅ 内存压力/占用 + 温度/热状态（参考 [Stats](https://github.com/exelban/stats) MIT 思路，独立实现） |
| Dry-run / 风险分级 / 历史审计 | ✅ |
| Agent JSON 计划 | ✅ |
| 菜单栏下拉清理 | ✅ `macctl menubar`（原生 AppKit，非 Electron） |
| APFS 可视化地图 | ❌ 刻意不做 |
| Ollama 模型管理 | ❌ 避免误删用户数据 |

---

## 安全原则

1. **先扫描、勾选、再确认删除**（`-a -y` 可脚本化；`--dry-run` 可选）  
2. **风险分级**：safe / moderate / risky  
3. **系统路径保护**：拒绝删 `/System`、`/usr`、家目录根等  
4. **符号链接不当作普通目录递归清空**  
5. **浏览器**：只碰 Cache，不碰 Cookie / Keychain / 扩展配置  
6. **Docker Volume、iOS 备份、邮件附件**：永不静默删除  
7. **操作写 history**，方便审计  

APFS 下「逻辑大小 ≠ 可释放空间」。analyze / scan 的数字是估算，不是承诺。

---

## 配置

当前版本优先零配置使用。可选：

- 历史：`~/.macctl/history.jsonl`
- 若本机仍有 `~/.maccleanerrc`（旧工具），互不影响

---

## 开发

```bash
git clone https://github.com/Shellingfordh/macctl.git
cd macctl
npm install && npm run build
npm link
macctl doctor
```

目录结构：

```
src/
  index.ts           # CLI 入口（简单启动）
  platform.ts        # Intel / Apple Silicon 检测
  types.ts           # 分类与风险
  scanners/          # 扫描实现
  commands/          # scan/clean/analyze/...
  lib/               # fs / paths / history / size
```

---

## 许可

MIT © 2026

---

## 致谢与参考

- [tw93/Mole](https://github.com/tw93/Mole) — 命令架构与 Agent 工作流  
- [guhcostan/mac-cleaner-cli](https://github.com/guhcostan/mac-cleaner-cli) — 开发者清理与 JSON 自动化  
- [QDenka/MacCleanCLI](https://github.com/QDenka/MacCleanCLI) — 分类覆盖面  
- [seanay-sys/tidyleft](https://github.com/seanay-sys/tidyleft) — Bundle ID 残留思路  
- [georgekhananaev/spark-clean](https://github.com/georgekhananaev/spark-clean) — 风险分级与存储分析启发  
- [leoAnimesh/OpenClean](https://github.com/leoAnimesh/OpenClean) — 可解释清理与恢复启发  
- [mac-cleanup/mac-cleanup-py](https://github.com/mac-cleanup/mac-cleanup-py) — 模块化缓存路径  
- [Shellingfordh/autocleanmac](https://github.com/Shellingfordh/autocleanmac) — 微信/QQ/WPS/Office/Tor、外置盘废纸篓、登录项缓存等路径（已去重整合；不搬危险的全盘 `rm` / 聊天媒体 md5 乱删）  
- [exelban/stats](https://github.com/exelban/stats) — 菜单栏内存/压力/热状态展示思路（MIT；macctl 用 `vm_stat` / `sysctl` / `ioreg` / `pmset` 独立实现，不拷贝 Stats 源码）  

macctl 是独立实现，不包含上述项目的 GPL / 专有代码拷贝。
