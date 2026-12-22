import { execFileSync } from 'child_process';
import type { CategoryId, Risk } from '../types.js';

/** BCP-47 primary subtag we ship UI for; others fall back to English. */
export type Locale = string;

type Dict = Record<string, string>;

const en: Dict = {
  'cli.description': 'macOS cleaner (Intel / Apple Silicon) — scan, select, then clean',
  'cmd.scan': 'Scan only (read-only)',
  'cmd.clean': 'Scan, select categories, then clean',
  'cmd.analyze': 'Disk analysis',
  'cmd.status': 'System status',
  'cmd.uninstall': 'Uninstall apps / find leftovers',
  'cmd.system': 'System maintenance',
  'cmd.history': 'Operation history',
  'cmd.categories': 'List categories',
  'cmd.agent': 'Agent plan JSON (read-only)',
  'cmd.doctor': 'Architecture check',
  'cmd.menubar': 'Menu bar app (scan / clean dropdown)',
  'cmd.update': 'Update CLI + menu bar from GitHub Releases',
  'cmd.dnsBlock': 'DNS domain block (hosts)',
  'update.title': 'Updating macctl from GitHub…',
  'update.done': 'Update finished. Menu bar relaunches itself when a newer build is available.',
  'update.fail': 'Update failed.',
  'opt.menubarBuild': 'Rebuild MacctlMenu.app',
  'opt.category': 'Limit to one category',
  'opt.categories': 'Comma-separated categories',
  'opt.all': 'Select all scanned categories (no checkbox)',
  'opt.risky': 'Include risky categories',
  'opt.verbose': 'List largest items',
  'opt.json': 'JSON output',
  'opt.yes': 'Skip confirmation',
  'opt.dryRun': 'Preview only, do not delete',
  'scan.scanning': 'Scanning…',
  'scan.scanningCat': 'Scanning · {name}',
  'scan.platform': 'Platform: {chip} · {arch} · macOS {version}',
  'scan.results': 'Scan results',
  'scan.itemsGroup': '{count} items · {group}',
  'scan.estimate': 'Estimated reclaimable (logical size)',
  'scan.largest': 'Largest items',
  'scan.tipRisky': 'Tip: add --risky to include installers, leftovers, iOS backups, large files, etc.',
  'scan.apfsNote': 'Total estimate {size} (APFS reclaimable space may be less)',
  'scan.empty': 'Nothing to clean.\n',
  'clean.selectTitle': 'Select categories to clean (space toggle, enter confirm):',
  'clean.selectMessage': 'Categories',
  'clean.itemMeta': '({count} items)',
  'clean.noneSelected': 'No categories selected. Nothing cleaned.\n',
  'clean.confirm': 'Delete {count} items (~{size})?',
  'clean.cancelled': 'Cancelled.\n',
  'clean.dryRun': 'Dry-run only. Drop --dry-run to delete after selection.\n',
  'clean.deleting': 'Deleting…',
  'clean.deletingPath': 'Deleting · {path}',
  'clean.done': 'Deleted {count} items, freed ~{size}',
  'clean.failed': 'Failed {count} items',
  'clean.nothing': 'Nothing to clean.\n',
  'risk.safe': 'safe',
  'risk.moderate': 'moderate',
  'risk.risky': 'risky',
  'categories.title': 'macctl categories',
  'categories.legend': 'Risk: ● safe  ● moderate  ● risky (needs --risky)',
  'doctor.title': 'macctl doctor',
  'doctor.supported': 'Supported:',
  'agent.stderr': '(stderr) Agents must not delete; show the plan and wait for approval before clean -y',
  'group.systemJunk': 'System junk',
  'group.browser': 'Browser',
  'group.dev': 'Development',
  'group.apps': 'Apps',
  'group.storage': 'Storage',
  'group.backup': 'Backups',
  'group.maintain': 'Maintenance',
  'cat.trash': 'Trash',
  'cat.temp': 'Temp files',
  'cat.user-cache': 'User caches',
  'cat.user-logs': 'User logs',
  'cat.browser': 'Browser caches',
  'cat.dev': 'Dev caches',
  'cat.apps': 'App caches',
  'cat.finder': 'Finder junk',
  'cat.installer': 'Old installers',
  'cat.leftovers': 'Uninstall leftovers',
  'cat.homebrew': 'Homebrew',
  'cat.docker': 'Docker reclaimable',
  'cat.large-files': 'Large files',
  'cat.ios-backups': 'iOS backups',
  'cat.mail-attachments': 'Mail attachments',
  'cat.document-versions': 'Document versions',
  'cat.duplicates': 'Duplicates',
  'cat.launch-orphans': 'Orphan launch agents',
  'cat.app-support-orphans': 'Uninstalled app data',
  'cat.container-orphans': 'Orphan app containers',
  'cat.group-container-orphans': 'Orphan group containers',
  'cat.root-orphans': 'Root-owned leftovers',
  'cat.home-cache': 'Home ~/.cache',
  'cat.mail-backups': 'Mail backups',
  'cat.rebuildable': 'Rebuildable system data',
  'cat.ml-models': 'Local LLM models',
  'cat.purgeable': 'Free disk & memory',
  'desc.trash': '~/.Trash',
  'desc.temp': '/tmp and user temp',
  'desc.user-cache': '~/Library/Caches (excluding browser/dev)',
  'desc.user-logs': '~/Library/Logs',
  'desc.browser': 'Safari/Chrome/Firefox/Edge/Brave/Arc/Tor caches (no cookies/passwords)',
  'desc.dev': 'npm/yarn/pnpm/bun, pip/pipenv/poetry, Cargo, Go, Xcode, Android, JetBrains…',
  'desc.apps': 'WeChat/QQ/WPS/Office/Adobe/Steam/Teams/Discord/Spotify…',
  'desc.finder': 'QuickLook, font caches, .DS_Store',
  'desc.installer': 'Older DMG/PKG/ZIP in Downloads',
  'desc.leftovers': 'Orphan Preferences + Saved Application State after uninstall',
  'desc.homebrew': 'brew download cache (Intel + Apple Silicon prefixes)',
  'desc.docker': 'Preview only; never touch Volumes',
  'desc.large-files': 'Large files under user folders',
  'desc.ios-backups': 'MobileSync local backups (user data)',
  'desc.mail-attachments': 'Mail Downloads (container + legacy)',
  'desc.document-versions': 'Document version stores (user + volume if readable)',
  'desc.duplicates': 'Exact copies and similar titles in Downloads/Movies/Documents',
  'desc.launch-orphans': 'LaunchAgents pointing at missing apps',
  'desc.app-support-orphans': 'Application Support folders with no matching installed app',
  'desc.container-orphans': 'Library/Containers sandboxes with no matching installed app',
  'desc.group-container-orphans': 'Group Containers with no matching installed app',
  'desc.root-orphans': 'Leftovers owned by root/other uid (administrator delete)',
  'desc.home-cache': '~/.cache (codex-runtimes, uv, pip helpers, …)',
  'desc.mail-backups': '~/Library/Mail.backup* migration leftovers',
  'desc.rebuildable': 'Photos analysis / media artwork caches that rebuild',
  'desc.ml-models': 'Local LLM weights (Ollama/HF/LM Studio/…; opt-in per item)',
};

const zh: Dict = {
  'cli.description': 'macOS 清理工具（Intel / Apple Silicon）— 先扫描，勾选后再清理',
  'cmd.scan': '仅扫描（只读）',
  'cmd.clean': '扫描 → 勾选分类 → 确认清理',
  'cmd.analyze': '磁盘分析',
  'cmd.status': '系统状态',
  'cmd.uninstall': '卸载应用 / 查残留',
  'cmd.system': '系统维护',
  'cmd.history': '操作历史',
  'cmd.categories': '分类列表',
  'cmd.agent': 'Agent 计划 JSON（只读）',
  'cmd.doctor': '架构检查',
  'cmd.menubar': '菜单栏（下拉扫描 / 清理）',
  'cmd.update': '从 GitHub Release 更新 CLI 与菜单栏',
  'cmd.dnsBlock': 'DNS 域名拦截（hosts）',
  'update.title': '正在从 GitHub 更新 macctl…',
  'update.done': '更新完成。有新菜单栏版本时会自行替换并重启。',
  'update.fail': '更新失败。',
  'opt.menubarBuild': '重新编译 MacctlMenu.app',
  'opt.category': '只处理一个分类',
  'opt.categories': '逗号分隔多个分类',
  'opt.all': '全选已扫到的分类（跳过勾选）',
  'opt.risky': '包含高风险分类',
  'opt.verbose': '列出最大条目',
  'opt.json': 'JSON 输出',
  'opt.yes': '跳过确认',
  'opt.dryRun': '只预览不删除',
  'scan.scanning': '扫描中…',
  'scan.scanningCat': '扫描中 · {name}',
  'scan.platform': '平台: {chip} · {arch} · macOS {version}',
  'scan.results': '扫描结果',
  'scan.itemsGroup': '{count} 项 · {group}',
  'scan.estimate': '可清理估算（逻辑大小）',
  'scan.largest': '最大条目',
  'scan.tipRisky': '提示: 加 --risky 可包含安装包、卸载残留、iOS 备份、大文件等',
  'scan.apfsNote': '合计估算 {size}（APFS 实际可释放空间可能更少）',
  'scan.empty': '没有可清理项。\n',
  'clean.selectTitle': '勾选要清理的分类（空格切换，回车确认）：',
  'clean.selectMessage': '分类',
  'clean.itemMeta': '（{count} 项）',
  'clean.noneSelected': '未选择分类，未清理。\n',
  'clean.confirm': '删除 {count} 项（约 {size}）？',
  'clean.cancelled': '已取消。\n',
  'clean.dryRun': '仅预览。去掉 --dry-run 并勾选后才会删除。\n',
  'clean.deleting': '正在删除…',
  'clean.deletingPath': '正在删除 · {path}',
  'clean.done': '已删除 {count} 项，估算释放 {size}',
  'clean.failed': '失败 {count} 项',
  'clean.nothing': '没有可清理项。\n',
  'risk.safe': '安全',
  'risk.moderate': '中等',
  'risk.risky': '高风险',
  'categories.title': 'macctl 分类',
  'categories.legend': '风险: ● 安全  ● 中等  ● 高风险（需 --risky）',
  'doctor.title': 'macctl doctor',
  'doctor.supported': '受支持:',
  'agent.stderr': '（stderr）Agent 请勿直接删除；将计划展示给用户确认后再执行 clean -y',
  'group.systemJunk': '系统垃圾',
  'group.browser': '浏览器',
  'group.dev': '开发环境',
  'group.apps': '应用',
  'group.storage': '存储',
  'group.backup': '备份',
  'group.maintain': '系统维护',
  'cat.trash': '废纸篓',
  'cat.temp': '临时文件',
  'cat.user-cache': '用户缓存',
  'cat.user-logs': '用户日志',
  'cat.browser': '浏览器缓存',
  'cat.dev': '开发缓存',
  'cat.apps': '应用缓存',
  'cat.finder': 'Finder 垃圾',
  'cat.installer': '安装包残留',
  'cat.leftovers': '卸载残留',
  'cat.homebrew': 'Homebrew',
  'cat.docker': 'Docker 可回收项',
  'cat.large-files': '大文件',
  'cat.ios-backups': 'iOS 备份',
  'cat.mail-attachments': '邮件附件',
  'cat.document-versions': '文档版本',
  'cat.duplicates': '重复文件',
  'cat.launch-orphans': '孤儿启动项',
  'cat.app-support-orphans': '已卸载应用数据',
  'cat.container-orphans': '残留应用容器',
  'cat.group-container-orphans': '残留 Group Containers',
  'cat.root-orphans': 'Root 属主残留',
  'cat.home-cache': '用户 ~/.cache',
  'cat.mail-backups': '邮件备份残留',
  'cat.rebuildable': '可重建系统数据',
  'cat.ml-models': '本地 LLM 模型',
  'cat.purgeable': '释放磁盘与内存',
  'desc.trash': '~/.Trash',
  'desc.temp': '/tmp 与用户临时目录',
  'desc.user-cache': '~/Library/Caches（排除浏览器与开发缓存）',
  'desc.user-logs': '~/Library/Logs',
  'desc.browser': 'Safari/Chrome/Firefox/Edge/Brave/Arc/Tor 等缓存（不含 Cookie/密码）',
  'desc.dev': 'npm/yarn/pnpm/bun、pip/pipenv/poetry、Cargo、Go、Xcode、Android、JetBrains…',
  'desc.apps': '微信/QQ/WPS/Office/Adobe/Steam/Teams/Discord/Spotify…',
  'desc.finder': 'QuickLook、字体缓存、.DS_Store',
  'desc.installer': 'Downloads 中较旧的 DMG/PKG/ZIP',
  'desc.leftovers': '已卸载应用留下的 Preferences 与 Saved Application State',
  'desc.homebrew': 'brew 下载缓存（Intel 与 Apple Silicon 双前缀）',
  'desc.docker': '仅预览，不触碰 Volume',
  'desc.large-files': '用户目录下超过阈值的大文件预览',
  'desc.ios-backups': 'MobileSync 本地备份（用户数据）',
  'desc.mail-attachments': 'Mail Downloads（容器 + 旧路径）',
  'desc.document-versions': '文档版本库（用户目录 + 可读的卷级路径）',
  'desc.duplicates': 'Downloads/影片/文档中的相同副本与相似片名（需人工确认）',
  'desc.launch-orphans': '指向不存在 App 的 LaunchAgents',
  'desc.app-support-orphans': 'Application Support 下已无对应已安装 App 的目录',
  'desc.container-orphans': 'Library/Containers 中无对应已安装 App 的沙盒',
  'desc.group-container-orphans': 'Group Containers 中无对应已安装 App 的目录',
  'desc.root-orphans': '属主为 root/其他用户的残留（需管理员删除）',
  'desc.home-cache': '~/.cache（codex-runtimes、uv 等）',
  'desc.mail-backups': '~/Library/Mail.backup* 迁移备份残留',
  'desc.rebuildable': '照片分析 / 媒体封面等可重建缓存',
  'desc.ml-models': '本地 LLM 权重（按项勾选；不进 Quick）',
};

/** Thin overlays on English for common system languages. */
function overlay(base: Dict, extra: Dict): Dict {
  return { ...base, ...extra };
}

const ja = overlay(en, {
  'cli.description': 'macOS クリーナー（Intel / Apple Silicon）— スキャンして選択して削除',
  'cmd.scan': 'スキャンのみ（読み取り）',
  'cmd.clean': 'スキャン → 選択 → クリーン',
  'cmd.menubar': 'メニューバー',
  'scan.scanning': 'スキャン中…',
  'scan.results': 'スキャン結果',
  'scan.estimate': '回収見込み（論理サイズ）',
  'clean.selectTitle': '削除するカテゴリを選択（スペースで切替、Enter で確定）：',
  'clean.selectMessage': 'カテゴリ',
  'clean.confirm': '{count} 項目を削除しますか（約 {size}）？',
  'clean.cancelled': 'キャンセルしました。\n',
  'clean.done': '{count} 項目を削除、約 {size} 解放',
  'clean.nothing': '清掃対象なし。\n',
  'doctor.title': 'macctl doctor',
});

const ko = overlay(en, {
  'cli.description': 'macOS 정리 도구 (Intel / Apple Silicon) — 스캔 후 선택하여 삭제',
  'cmd.scan': '스캔만 (읽기 전용)',
  'cmd.clean': '스캔 → 선택 → 정리',
  'cmd.menubar': '메뉴 막대',
  'scan.scanning': '스캔 중…',
  'scan.results': '스캔 결과',
  'scan.estimate': '확보 예상 (논리 크기)',
  'clean.selectTitle': '정리할 분류 선택 (스페이스 토글, Enter 확인):',
  'clean.selectMessage': '분류',
  'clean.confirm': '{count}개 항목을 삭제할까요 (약 {size})?',
  'clean.cancelled': '취소됨.\n',
  'clean.done': '{count}개 삭제, 약 {size} 확보',
  'clean.nothing': '정리할 항목 없음.\n',
});

const fr = overlay(en, {
  'cli.description': 'Nettoyeur macOS (Intel / Apple Silicon) — analyser, choisir, nettoyer',
  'cmd.scan': 'Analyser seulement (lecture seule)',
  'cmd.clean': 'Analyser → choisir → nettoyer',
  'cmd.menubar': 'Barre de menu',
  'scan.scanning': 'Analyse…',
  'scan.results': 'Résultats',
  'scan.estimate': 'Espace récupérable estimé (taille logique)',
  'clean.selectTitle': 'Choisir les catégories (espace pour basculer, entrée pour confirmer) :',
  'clean.selectMessage': 'Catégories',
  'clean.confirm': 'Supprimer {count} éléments (~{size}) ?',
  'clean.cancelled': 'Annulé.\n',
  'clean.done': '{count} éléments supprimés, ~{size} libérés',
  'clean.nothing': 'Rien à nettoyer.\n',
});

const de = overlay(en, {
  'cli.description': 'macOS-Reiniger (Intel / Apple Silicon) — scannen, auswählen, löschen',
  'cmd.scan': 'Nur scannen (nur lesen)',
  'cmd.clean': 'Scannen → auswählen → reinigen',
  'cmd.menubar': 'Menüleiste',
  'scan.scanning': 'Scanne…',
  'scan.results': 'Scan-Ergebnisse',
  'scan.estimate': 'Schätzbar freigebbar (logische Größe)',
  'clean.selectTitle': 'Kategorien wählen (Leertaste umschalten, Enter bestätigen):',
  'clean.selectMessage': 'Kategorien',
  'clean.confirm': '{count} Einträge löschen (~{size})?',
  'clean.cancelled': 'Abgebrochen.\n',
  'clean.done': '{count} gelöscht, ~{size} freigegeben',
  'clean.nothing': 'Nichts zu reinigen.\n',
});

const es = overlay(en, {
  'cli.description': 'Limpiador macOS (Intel / Apple Silicon) — escanear, elegir, limpiar',
  'cmd.scan': 'Solo escanear (solo lectura)',
  'cmd.clean': 'Escanear → elegir → limpiar',
  'cmd.menubar': 'Barra de menú',
  'scan.scanning': 'Escaneando…',
  'scan.results': 'Resultados',
  'scan.estimate': 'Recuperable estimado (tamaño lógico)',
  'clean.selectTitle': 'Elegir categorías (espacio para cambiar, enter para confirmar):',
  'clean.selectMessage': 'Categorías',
  'clean.confirm': '¿Eliminar {count} elementos (~{size})?',
  'clean.cancelled': 'Cancelado.\n',
  'clean.done': 'Eliminados {count}, liberados ~{size}',
  'clean.nothing': 'Nada que limpiar.\n',
});

const catalogs: Record<string, Dict> = { en, zh, ja, ko, fr, de, es };

const GROUP_KEY: Record<string, string> = {
  '系统垃圾': 'group.systemJunk',
  '浏览器': 'group.browser',
  '开发环境': 'group.dev',
  '应用': 'group.apps',
  '存储': 'group.storage',
  '备份': 'group.backup',
  '系统维护': 'group.maintain',
  'System junk': 'group.systemJunk',
  Browser: 'group.browser',
  Development: 'group.dev',
  Apps: 'group.apps',
  Storage: 'group.storage',
  Backups: 'group.backup',
  Maintenance: 'group.maintain',
};

let cached: Locale | null = null;

function safeDefaults(domain: string, key: string): string {
  try {
    return execFileSync('/usr/bin/defaults', ['read', '-g', key], {
      encoding: 'utf8',
      timeout: 2000,
    }).trim();
  } catch {
    void domain;
    return '';
  }
}

function primaryLang(raw: string): string | null {
  const s = raw.toLowerCase().replace(/_/g, '-').trim();
  if (!s || s === 'c' || s.startsWith('c.')) return null;
  if (s.startsWith('zh')) return 'zh';
  const m = s.match(/^([a-z]{2,3})/);
  return m?.[1] ?? null;
}

/** Prefer macOS UI language, then LANG; override with MACCTL_LANG=<code>. */
export function detectLocale(): Locale {
  if (cached) return cached;
  const override = (process.env.MACCTL_LANG || process.env.macctl_lang || '').trim().toLowerCase();
  if (override) {
    const p = primaryLang(override);
    if (p) return (cached = catalogs[p] ? p : (p.startsWith('zh') ? 'zh' : p));
  }

  const appleLangs = safeDefaults('NSGlobalDomain', 'AppleLanguages');
  const m = appleLangs.match(/"([a-z]{2,3}(?:-[A-Za-z0-9]+)?)"/i);
  if (m?.[1]) {
    const p = primaryLang(m[1]);
    if (p) return (cached = catalogs[p] ? p : 'en');
  }

  const appleLocale = safeDefaults('NSGlobalDomain', 'AppleLocale');
  {
    const p = primaryLang(appleLocale);
    if (p) return (cached = catalogs[p] ? p : 'en');
  }

  for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG'] as const) {
    const p = primaryLang(process.env[key] || '');
    if (p) return (cached = catalogs[p] ? p : 'en');
  }
  return (cached = 'en');
}

export function t(key: string, vars?: Record<string, string | number>): string {
  const locale = detectLocale();
  let s = catalogs[locale]?.[key] ?? catalogs.en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      s = s.replaceAll(`{${k}}`, String(v));
    }
  }
  return s;
}

export function categoryName(id: CategoryId): string {
  return t(`cat.${id}`);
}

export function categoryDesc(id: CategoryId): string {
  return t(`desc.${id}`);
}

export function groupName(group: string): string {
  const key = GROUP_KEY[group];
  return key ? t(key) : group;
}

export function riskLabel(risk: Risk): string {
  return t(`risk.${risk}`);
}

export function setLocaleForTest(locale: Locale | null): void {
  cached = locale;
}
