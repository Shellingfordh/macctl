import { existsSync } from 'fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'fs/promises';
import { extname, join } from 'path';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import type { CategoryId, CleanableItem } from '../types.js';
import { CATEGORIES } from '../types.js';
import { named } from '../lib/collect.js';
import { exists, getSize, isProjectPath, mapPool } from '../lib/fs.js';
import { HOME, P, RESERVED_CACHE_NAMES, homebrewPrefixes } from '../lib/paths.js';
import { appSupportFolderHasApp, installedAppNames } from '../lib/app-match.js';
import { HOME_CACHE_ML_SKIP, mlTargetsAsCleanableItems } from '../lib/ml-stores.js';
import {
  defaultCategories as tiersDefault,
  MODERATE_CATEGORIES,
  QUICK_CATEGORIES,
  RISKY_CATEGORIES,
} from '../lib/clean-tiers.js';
import { categoryName, groupName } from '../lib/i18n.js';

export type ScanOptions = {
  categories?: CategoryId[];
  includeRisky?: boolean;
  minLargeBytes?: number;
  installerDays?: number;
  onProgress?: (label: string) => void;
};

export const QUICK = QUICK_CATEGORIES;
export const MODERATE = MODERATE_CATEGORIES;
export const RISKY = RISKY_CATEGORIES;

export function defaultCategories(includeRisky = false): CategoryId[] {
  return tiersDefault(includeRisky);
}

export async function scanAll(options: ScanOptions = {}): Promise<CleanableItem[]> {
  const ids = options.categories?.length ? options.categories : defaultCategories(options.includeRisky);
  const batches = await mapPool(ids, 4, async (id) => {
    options.onProgress?.(categoryName(id));
    return scanCategory(id, options);
  });
  return batches.flat().sort((a, b) => b.size - a.size);
}

export async function scanCategory(id: CategoryId, options: ScanOptions = {}): Promise<CleanableItem[]> {
  switch (id) {
    case 'trash':
      return named([{ name: 'Trash', path: P.trash, category: id, risk: 'safe', rebuildable: true, emptyOnly: true }]);
    case 'temp':
      return scanTemp();
    case 'user-cache':
      return scanUserCache();
    case 'user-logs':
      return named([{ name: 'User Logs', path: P.logs, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true }]);
    case 'browser':
      return named([
        { name: 'Chrome Cache', path: P.chrome, category: id, risk: 'safe', rebuildable: true, note: 'no cookies/passwords' },
        { name: 'Safari Cache', path: P.safari, category: id, risk: 'safe', rebuildable: true },
        { name: 'Firefox Cache', path: P.firefox, category: id, risk: 'safe', rebuildable: true },
        { name: 'Arc Cache', path: P.arc, category: id, risk: 'safe', rebuildable: true },
        { name: 'Edge Cache', path: P.edge, category: id, risk: 'safe', rebuildable: true },
        { name: 'Edge Cache (alt)', path: P.edgeAlt, category: id, risk: 'safe', rebuildable: true },
        { name: 'Brave Cache', path: P.brave, category: id, risk: 'safe', rebuildable: true },
        { name: 'Chromium Cache', path: P.chromium, category: id, risk: 'safe', rebuildable: true },
        { name: 'Opera Cache', path: P.opera, category: id, risk: 'safe', rebuildable: true },
        { name: 'Vivaldi Cache', path: P.vivaldi, category: id, risk: 'safe', rebuildable: true },
        { name: 'Tor Browser Cache', path: P.tor, category: id, risk: 'safe', rebuildable: true },
      ]);
    case 'dev':
      return named([
        { name: 'npm cache', path: P.npm, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Yarn cache', path: P.yarn, category: id, risk: 'moderate', rebuildable: true },
        { name: 'pnpm store', path: P.pnpm, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Bun cache', path: P.bun, category: id, risk: 'moderate', rebuildable: true },
        { name: 'pip cache', path: P.pip, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Poetry cache', path: P.poetry, category: id, risk: 'moderate', rebuildable: true },
        { name: 'pipenv cache', path: P.pipenv, category: id, risk: 'moderate', rebuildable: true },
        { name: 'virtualenvs', path: P.virtualenvs, category: id, risk: 'moderate', rebuildable: true, note: 'pipenv virtualenvs' },
        { name: 'Cargo registry', path: P.cargo, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Cargo git', path: P.cargoGit, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Go build cache', path: P.goBuild, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Go modules', path: P.goMod, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Gradle caches', path: P.gradle, category: id, risk: 'moderate', rebuildable: true },
        { name: 'CocoaPods', path: P.cocoapods, category: id, risk: 'moderate', rebuildable: true },
        { name: 'NuGet packages', path: P.nuget, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Composer cache', path: P.composer, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Xcode DerivedData', path: P.xcodeDerived, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Xcode Archives', path: P.xcodeArchives, category: id, risk: 'moderate', rebuildable: false, note: 'may need keep' },
        { name: 'Xcode Simulator Caches', path: P.xcodeSimCache, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Xcode DeviceSupport', path: P.xcodeDevice, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Android cache', path: P.androidCache, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Android SDK downloads', path: P.androidSdkDl, category: id, risk: 'moderate', rebuildable: true },
        { name: 'JetBrains caches', path: P.jetbrainsCaches, category: id, risk: 'moderate', rebuildable: true },
        { name: 'JetBrains logs', path: P.jetbrainsLogs, category: id, risk: 'moderate', rebuildable: true },
      ]);
    case 'apps': {
      const known = await named([
        { name: 'Adobe Media Cache', path: P.adobeMedia, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Adobe Cache', path: P.adobeCache, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Adobe Photoshop Cache', path: P.adobePhotoshop, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Adobe Premiere Cache', path: P.adobePremiere, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Adobe After Effects Cache', path: P.adobeAfterEffects, category: id, risk: 'moderate', rebuildable: true },
        { name: 'WeChat Cache', path: P.wechatCache, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true, note: 'cache only; chat media kept' },
        { name: 'WeChat Logs', path: P.wechatLogs, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true },
        { name: 'QQ Cache', path: P.qqCache, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true },
        { name: 'WPS Cache', path: P.wpsCache, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true },
        { name: 'Office File Cache', path: P.officeFileCache, category: id, risk: 'moderate', rebuildable: true },
        { name: 'CrashReporter', path: P.crashReporter, category: id, risk: 'safe', rebuildable: true },
        { name: 'Steam appcache', path: P.steam, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Lark sdk_storage', path: P.larkSdkStorage, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true },
        { name: 'Lark aha', path: P.larkAha, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true },
        { name: 'Lark CodeCache', path: P.larkCodeCache, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true },
        { name: 'Lark sandbox_runtime', path: P.larkSandboxRuntime, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true },
        { name: 'Discord Cache', path: P.discord, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Spotify Cache', path: P.spotify, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Slack Cache', path: P.slack, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Zoom Cache', path: P.zoom, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Teams Cache', path: P.teams, category: id, risk: 'moderate', rebuildable: true },
        { name: 'WhatsApp Cache', path: P.whatsapp, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Obsidian Cache', path: P.obsidian, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Dropbox Cache', path: P.dropbox, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Google Drive Cache', path: P.gdrive, category: id, risk: 'moderate', rebuildable: true },
        { name: 'Telegram data', path: P.telegram, category: id, risk: 'moderate', rebuildable: false, emptyOnly: true, note: 'may include media cache' },
      ]);
      const support = await scanAppSupportCaches();
      const seen = new Set(known.map((i) => i.path));
      return [...known, ...support.filter((i) => !seen.has(i.path))];
    }
    case 'ml-models':
      return mlTargetsAsCleanableItems();
    case 'purgeable':
      return [{
        path: 'action:purgeable',
        size: 0,
        name: 'Free disk & memory',
        isDirectory: false,
        risk: 'safe',
        category: 'purgeable',
        rebuildable: true,
      }];
    case 'finder':
      return scanFinder();
    case 'installer':
      return scanInstallers(options.installerDays ?? 30);
    case 'leftovers':
      return scanLeftovers();
    case 'homebrew':
      return scanHomebrew();
    case 'docker':
      return scanDockerHint();
    case 'large-files':
      return scanLargeFiles(options.minLargeBytes ?? 500 * 1024 * 1024);
    case 'ios-backups':
      return scanIosBackups();
    case 'mail-attachments':
      return named([
        { name: 'Mail Downloads', path: P.mailDownloads, category: id, risk: 'risky', rebuildable: false, emptyOnly: true, note: '用户附件，勿当垃圾' },
        { name: 'Mail Downloads (legacy)', path: P.mailDownloadsLegacy, category: id, risk: 'risky', rebuildable: false, emptyOnly: true, note: '用户附件，勿当垃圾' },
      ]);
    case 'document-versions':
      return named([
        { name: 'Document Revisions', path: P.documentRevisions, category: id, risk: 'risky', rebuildable: false, emptyOnly: true },
        { name: 'Document Revisions (volume)', path: P.documentRevisionsVolume, category: id, risk: 'risky', rebuildable: false, emptyOnly: true, note: 'may need FDA / root' },
      ]);
    case 'duplicates':
      return scanDuplicates();
    case 'launch-orphans':
      return scanLaunchOrphans();
    case 'app-support-orphans':
      return scanAppSupportOrphans();
    case 'container-orphans':
      return scanContainerOrphans();
    case 'group-container-orphans':
      return scanGroupContainerOrphans();
    case 'root-orphans':
      return scanRootOrphans();
    case 'home-cache':
      return scanHomeCache();
    case 'mail-backups':
      return scanMailBackups();
    case 'rebuildable':
      return named([
        { name: 'Photos media analysis', path: P.mediaAnalysis, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true, note: 'regenerates when Photos opens' },
        { name: 'Apple Media artwork cache', path: P.ampArtwork, category: id, risk: 'moderate', rebuildable: true, emptyOnly: true },
      ]);
    default:
      return [];
  }
}

async function scanTemp(): Promise<CleanableItem[]> {
  // /tmp only; /var/folders is slow/noisy. Volume trashes from autocleanmac.
  const items = await named([
    { name: '/tmp', path: P.tmp, category: 'temp', risk: 'safe', rebuildable: true, emptyOnly: true },
  ]);
  try {
    const vols = await readdir('/Volumes');
    for (const vol of vols) {
      if (vol.startsWith('.')) continue;
      const trash = join('/Volumes', vol, '.Trashes');
      if (!(await exists(trash))) continue;
      const size = await getSize(trash);
      if (size < 1024 * 1024) continue;
      items.push({
        path: trash, size, name: `Volume Trash · ${vol}`, isDirectory: true,
        risk: 'safe', category: 'temp', rebuildable: true, emptyOnly: true,
      });
    }
  } catch {
    // no /Volumes access
  }
  return items;
}

/** App Support child Cache dirs from autocleanmac; shallow only. */
async function scanAppSupportCaches(): Promise<CleanableItem[]> {
  if (!(await exists(P.appSupport))) return [];
  const out: CleanableItem[] = [];
  try {
    for (const name of await readdir(P.appSupport)) {
      if (name.startsWith('.') || name === 'MobileSync' || name === 'CrashReporter') continue;
      const cache = join(P.appSupport, name, 'Cache');
      if (!(await exists(cache))) continue;
      const size = await getSize(cache);
      if (size < 1024 * 1024) continue;
      out.push({
        path: cache, size, name: `App Support Cache · ${name}`, isDirectory: true,
        risk: 'moderate', category: 'apps', rebuildable: true, emptyOnly: true,
      });
    }
  } catch {
    // skip
  }
  return out.sort((a, b) => b.size - a.size).slice(0, 25);
}

async function scanUserCache(): Promise<CleanableItem[]> {
  if (!(await exists(P.caches))) return [];
  const names = (await readdir(P.caches)).filter((n) => !RESERVED_CACHE_NAMES.has(n) && !n.startsWith('.'));
  const rows = await mapPool(names, 8, async (name) => {
    const path = join(P.caches, name);
    try {
      const [size, s] = await Promise.all([getSize(path), stat(path)]);
      if (size < 1024 * 1024) return null;
      return {
        path, size, name: `Cache · ${name}`, isDirectory: s.isDirectory(),
        risk: 'moderate' as const, category: 'user-cache' as const, rebuildable: true,
      };
    } catch {
      return null;
    }
  });
  return rows.filter((x): x is NonNullable<typeof x> => x !== null);
}

async function scanFinder(): Promise<CleanableItem[]> {
  const items = await named([
    { name: 'QuickLook thumbnails', path: P.quicklook, category: 'finder', risk: 'safe', rebuildable: true },
    { name: 'Font caches', path: P.fonts, category: 'finder', risk: 'safe', rebuildable: true },
  ]);
  for (const root of [HOME, P.downloads, P.desktop, P.documents]) {
    if (!(await exists(root))) continue;
    try {
      const entries = await readdir(root, { withFileTypes: true });
      for (const e of entries) {
        if (e.isFile() && e.name === '.DS_Store') {
          const path = join(root, e.name);
          const size = await getSize(path);
          if (size > 0) items.push({ path, size, name: `.DS_Store · ${root.replace(HOME, '~')}`, isDirectory: false, risk: 'safe', category: 'finder', rebuildable: true });
        }
      }
    } catch {
      // skip
    }
  }
  return items;
}

async function scanInstallers(days: number): Promise<CleanableItem[]> {
  if (!(await exists(P.downloads))) return [];
  const cutoff = Date.now() - days * 86400_000;
  const exts = new Set(['.dmg', '.pkg', '.zip', '.iso']);
  const out: CleanableItem[] = [];
  try {
    for (const name of await readdir(P.downloads)) {
      const path = join(P.downloads, name);
      const ext = extname(name).toLowerCase();
      if (!exts.has(ext)) continue;
      try {
        const s = await stat(path);
        if (!s.isFile() || s.mtimeMs > cutoff) continue;
        out.push({ path, size: s.size, name, isDirectory: false, risk: 'risky', category: 'installer', rebuildable: false, note: `超过 ${days} 天的安装包`, modifiedAt: s.mtime });
      } catch {
        // skip
      }
    }
  } catch {
    // skip
  }
  return out;
}

/** TidyLeft-inspired leftover detection via Bundle ID heuristics. */
async function scanLeftovers(): Promise<CleanableItem[]> {
  const installed = await installedBundleIds();
  const out: CleanableItem[] = [];

  // Preferences plists that look like app ids but app gone
  if (await exists(P.preferences)) {
    for (const name of await readdir(P.preferences)) {
      if (!name.endsWith('.plist')) continue;
      if (name.startsWith('com.apple.') || name.startsWith('.Global')) continue;
      const id = name.replace(/\.plist$/, '');
      if (!id.includes('.')) continue;
      if (installed.has(id)) continue;
      // only flag if no matching .app name fragment in Applications
      const path = join(P.preferences, name);
      try {
        const s = await stat(path);
        if (s.size < 64) continue;
        out.push({
          path, size: s.size, name: `Orphan preference · ${id}`, isDirectory: false,
          risk: 'risky', category: 'leftovers', rebuildable: false,
          note: '未找到对应已安装 App，请确认后再删',
        });
      } catch {
        // skip
      }
    }
  }

  // Saved Application State
  if (await exists(P.savedState)) {
    for (const name of await readdir(P.savedState)) {
      const id = name.replace(/\.savedState$/, '');
      if (installed.has(id) || id.startsWith('com.apple.')) continue;
      const path = join(P.savedState, name);
      const size = await getSize(path);
      if (size <= 0) continue;
      out.push({ path, size, name: `Saved state · ${id}`, isDirectory: true, risk: 'risky', category: 'leftovers', rebuildable: false });
    }
  }

  // Cap noise: keep top 40 by size
  return out.sort((a, b) => b.size - a.size).slice(0, 40);
}

async function installedBundleIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const root of [P.applications, P.userApplications]) {
    if (!(await exists(root))) continue;
    try {
      for (const name of await readdir(root)) {
        if (!name.endsWith('.app')) continue;
        const plist = join(root, name, 'Contents', 'Info.plist');
        if (!(await exists(plist))) continue;
        try {
          const xml = await readFile(plist, 'utf8');
          const m = xml.match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/);
          if (m?.[1]) ids.add(m[1]);
        } catch {
          // skip
        }
      }
    } catch {
      // skip
    }
  }
  return ids;
}

async function scanHomebrew(): Promise<CleanableItem[]> {
  const out: CleanableItem[] = [];
  for (const prefix of homebrewPrefixes()) {
    const cache = join(prefix, 'var', 'homebrew', 'cache' as string);
    // actual brew cache is often ~/Library/Caches/Homebrew
    void cache;
  }
  const userBrew = join(P.caches, 'Homebrew');
  if (await exists(userBrew)) {
    const size = await getSize(userBrew);
    if (size > 0) {
      out.push({
        path: userBrew, size, name: `Homebrew cache (${homebrewPrefixes().join(' + ') || 'detected'})`,
        isDirectory: true, risk: 'moderate', category: 'homebrew', rebuildable: true,
        note: '正式清理建议配合 brew cleanup；Intel=/usr/local，Apple Silicon=/opt/homebrew',
      });
    }
  }
  return out;
}

async function scanDockerHint(): Promise<CleanableItem[]> {
  const out: CleanableItem[] = [];
  try {
    const text = execFileSync('docker', ['system', 'df', '--format', '{{.Type}}\t{{.Size}}\t{{.Reclaimable}}'], {
      encoding: 'utf8', timeout: 8000,
    });
    out.push({
      path: '(docker system)',
      size: 0,
      name: 'Docker reclaimable (preview only)',
      isDirectory: false,
      risk: 'risky',
      category: 'docker',
      rebuildable: false,
      note: text.trim().slice(0, 500) + ' — Volume 永不自动删除',
    });
  } catch {
    // docker not installed / not running
  }
  return out;
}

async function scanLargeFiles(minBytes: number): Promise<CleanableItem[]> {
  const out: CleanableItem[] = [];
  for (const root of [P.downloads, P.desktop, P.documents, join(HOME, 'Movies')]) {
    if (!(await exists(root))) continue;
    try {
      for (const name of await readdir(root)) {
        const path = join(root, name);
        try {
          const s = await stat(path);
          if (!s.isFile() || s.size < minBytes) continue;
          out.push({ path, size: s.size, name, isDirectory: false, risk: 'risky', category: 'large-files', rebuildable: false, modifiedAt: s.mtime });
        } catch {
          // skip
        }
      }
    } catch {
      // skip
    }
  }
  return out.sort((a, b) => b.size - a.size).slice(0, 30);
}

async function scanIosBackups(): Promise<CleanableItem[]> {
  if (!(await exists(P.iosBackups))) return [];
  const out: CleanableItem[] = [];
  for (const name of await readdir(P.iosBackups)) {
    const path = join(P.iosBackups, name);
    const size = await getSize(path);
    if (size <= 0) continue;
    out.push({
      path, size, name: `iOS Backup · ${name.slice(0, 12)}…`, isDirectory: true,
      risk: 'risky', category: 'ios-backups', rebuildable: false, note: '用户数据，必须人工确认',
    });
  }
  return out;
}

async function walkUserFiles(root: string, maxDepth: number, depth = 0): Promise<{ path: string; name: string; size: number; mtime: Date }[]> {
  if (depth > maxDepth || !(await exists(root))) return [];
  const out: { path: string; name: string; size: number; mtime: Date }[] = [];
  let names: string[] = [];
  try {
    names = await readdir(root);
  } catch {
    return [];
  }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const path = join(root, name);
    try {
      const s = await stat(path);
      if (s.isDirectory()) {
        if (isProjectPath(path)) continue;
        if (depth < maxDepth) out.push(...await walkUserFiles(path, maxDepth, depth + 1));
        continue;
      }
      if (!s.isFile() || isProjectPath(path)) continue;
      const ext = extname(name).toLowerCase();
      const image = IMAGE_EXTS.has(ext);
      if (s.size < (image ? 8 * 1024 : 512 * 1024)) continue;
      out.push({ path, name, size: s.size, mtime: s.mtime });
    } catch {
      // skip unreadable
    }
  }
  return out;
}

const execFileAsync = promisify(execFile);
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif', '.tif', '.tiff', '.bmp']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.avi', '.webm', '.wmv', '.flv', '.mpg', '.mpeg', '.3gp']);
// Separate from the menubar index: ffmpeg thumbs are not the same bits as ImageIO/AVFoundation.
const DUP_INDEX = join(HOME, 'Library/Application Support/com.shellingfordh.macctl.menubar/dup-index-cli.json');

type DupRec = {
  size: number;
  mtime: number;
  hash: string;
  dhash?: string;
  duration?: number;
  width?: number;
  height?: number;
};

function similarKeys(name: string): string[] {
  const keys: string[] = [];
  const lower = name.toLowerCase();
  for (const m of lower.matchAll(/[a-z]{2,8}-?\d{2,5}/g)) {
    const code = m[0].replace(/-/g, '');
    if (code.length >= 5) keys.push(`code:${code}`);
  }
  const stem = lower
    .replace(/\.[^.]+$/, '')
    .replace(/[\(\[]\d+[\)\]]/g, ' ')
    .replace(/\b(copy|副本|拷贝|1080p|720p|480p|360p)\b/g, ' ')
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
  if (stem.length >= 10 && !/^(vid|img|download|untitled)/.test(stem)) keys.push(`stem:${stem}`);
  return keys;
}

async function partialHash(path: string, size: number): Promise<string> {
  const { createHash } = await import('crypto');
  const { open } = await import('fs/promises');
  const fh = await open(path, 'r');
  try {
    const hash = createHash('sha256');
    const head = Buffer.alloc(Math.min(1024 * 1024, size));
    await fh.read(head, 0, head.length, 0);
    hash.update(head);
    if (size > 4 * 1024 * 1024) {
      const mid = Buffer.alloc(Math.min(256 * 1024, size));
      await fh.read(mid, 0, mid.length, Math.max(0, Math.floor(size / 2) - 128 * 1024));
      hash.update(mid);
    }
    if (size > 2 * 1024 * 1024) {
      const tailLen = Math.min(1024 * 1024, size);
      const tail = Buffer.alloc(tailLen);
      await fh.read(tail, 0, tailLen, size - tailLen);
      hash.update(tail);
    }
    const sizeBuf = Buffer.alloc(8);
    sizeBuf.writeBigUInt64LE(BigInt(size));
    hash.update(sizeBuf);
    return hash.digest('hex');
  } finally {
    await fh.close();
  }
}

function hammingHex(a: string, b: string): number {
  try {
    let x = BigInt('0x' + a) ^ BigInt('0x' + b);
    let n = 0;
    while (x > 0n) {
      n += Number(x & 1n);
      x >>= 1n;
    }
    return n;
  } catch {
    return 64;
  }
}

function dhashFromGray(buf: Buffer): string | undefined {
  if (buf.length < 72) return undefined;
  let hash = 0n;
  let bit = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      if (buf[y * 9 + x]! > buf[y * 9 + x + 1]!) hash |= 1n << bit;
      bit += 1n;
    }
  }
  return hash.toString(16).padStart(16, '0');
}

async function grayThumb(path: string, seek?: number): Promise<string | undefined> {
  const bin = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find((p) => existsSync(p));
  if (!bin) return undefined;
  const args = ['-v', 'error'];
  if (seek && seek > 0) args.push('-ss', seek.toFixed(2));
  args.push('-i', path, '-frames:v', '1', '-vf', 'scale=9:8,format=gray', '-f', 'rawvideo', 'pipe:1');
  try {
    const { stdout } = await execFileAsync(bin, args, { timeout: 8000, maxBuffer: 4096, encoding: 'buffer' });
    return dhashFromGray(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
  } catch {
    return undefined;
  }
}

async function probeVideo(path: string): Promise<{ duration?: number; width?: number; height?: number }> {
  const bin = ['/opt/homebrew/bin/ffprobe', '/usr/local/bin/ffprobe'].find((p) => existsSync(p));
  if (!bin) return {};
  try {
    const { stdout } = await execFileAsync(bin, [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height:format=duration',
      '-of', 'json', path,
    ], { timeout: 8000, maxBuffer: 64 * 1024 });
    const obj = JSON.parse(String(stdout)) as {
      streams?: { width?: number; height?: number }[];
      format?: { duration?: string };
    };
    const stream = obj.streams?.[0];
    const duration = obj.format?.duration ? Number(obj.format.duration) : undefined;
    return {
      duration: duration && Number.isFinite(duration) ? duration : undefined,
      width: stream?.width,
      height: stream?.height,
    };
  } catch {
    return {};
  }
}

async function loadDupIndex(): Promise<Record<string, DupRec>> {
  try {
    const obj = JSON.parse(await readFile(DUP_INDEX, 'utf8')) as { files?: Record<string, DupRec> };
    return obj.files ?? {};
  } catch {
    return {};
  }
}

async function saveDupIndex(index: Record<string, DupRec>, live: Set<string>): Promise<void> {
  const files: Record<string, DupRec> = {};
  for (const [path, rec] of Object.entries(index)) {
    if (live.has(path)) files[path] = rec;
  }
  await mkdir(join(HOME, 'Library/Application Support/com.shellingfordh.macctl.menubar'), { recursive: true });

  await writeFile(DUP_INDEX, JSON.stringify({ v: 1, files }));
}

async function scanDuplicates(): Promise<CleanableItem[]> {
  const roots = [P.downloads, P.desktop, P.documents, join(HOME, 'Movies'), join(HOME, 'Pictures')];
  const files: { path: string; name: string; size: number; mtime: Date }[] = [];
  for (const root of roots) {
    if (root) files.push(...await walkUserFiles(root, 6));
  }
  const index = await loadDupIndex();
  // Fingerprints skip re-reading unchanged files. Matching below still compares every
  // current file, including new ones, against fingerprints stored on earlier scans.
  await mapPool(files, 1, async (f) => {
    const prev = index[f.path];
    if (prev && prev.size === f.size && Math.abs(prev.mtime - f.mtime.getTime() / 1000) < 1 && prev.hash) return;
    const ext = extname(f.name).toLowerCase();
    const rec: DupRec = {
      size: f.size,
      mtime: f.mtime.getTime() / 1000,
      hash: await partialHash(f.path, f.size).catch(() => `unreadable:${f.path}`),
    };
    if (IMAGE_EXTS.has(ext)) rec.dhash = await grayThumb(f.path);
    if (VIDEO_EXTS.has(ext)) {
      const probed = await probeVideo(f.path);
      rec.duration = probed.duration;
      rec.width = probed.width;
      rec.height = probed.height;
      const seek = probed.duration && probed.duration > 1 ? probed.duration * 0.35 : 0.1;
      rec.dhash = await grayThumb(f.path, seek);
    }
    index[f.path] = rec;
  });
  await saveDupIndex(index, new Set(files.map((f) => f.path)));

  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let cur = x;
    while (parent.get(cur) && parent.get(cur) !== cur) cur = parent.get(cur)!;
    return cur;
  };
  const add = (x: string) => { if (!parent.has(x)) parent.set(x, x); };
  const union = (a: string, b: string) => {
    add(a); add(b);
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (const f of files) add(f.path);

  const byExact = new Map<string, string[]>();
  for (const f of files) {
    const rec = index[f.path];
    if (!rec?.hash || rec.hash.startsWith('unreadable:')) continue;
    const key = `${f.size}|${rec.hash}`;
    const arr = byExact.get(key) ?? [];
    arr.push(f.path);
    byExact.set(key, arr);
  }
  for (const paths of byExact.values()) {
    if (paths.length < 2) continue;
    for (const p of paths.slice(1)) union(paths[0]!, p);
  }

  const images = files.filter((f) => IMAGE_EXTS.has(extname(f.name).toLowerCase()));
  const imageBuckets = new Map<string, string[]>();
  for (const img of images) {
    const hex = index[img.path]?.dhash;
    if (!hex) continue;
    let hash = 0n;
    try { hash = BigInt('0x' + hex); } catch { continue; }
    for (let band = 0; band < 9; band++) {
      const mask = band === 8 ? 0xffn : 0x7fn;
      const key = `${band}:${(hash >> BigInt(band * 7)) & mask}`;
      const arr = imageBuckets.get(key) ?? [];
      arr.push(img.path);
      imageBuckets.set(key, arr);
    }
  }
  const imageIndex = new Map(images.map((f, i) => [f.path, i]));
  const seenImages = new Set<number>();
  for (const paths of imageBuckets.values()) {
    const uniq = [...new Set(paths)];
    for (let i = 0; i < uniq.length; i++) {
      const a = uniq[i]!;
      const ha = index[a]?.dhash;
      const ia = imageIndex.get(a);
      if (!ha || ia === undefined) continue;
      for (let j = i + 1; j < uniq.length; j++) {
        const b = uniq[j]!;
        const ib = imageIndex.get(b);
        if (ib === undefined) continue;
        const lo = Math.min(ia, ib), hi = Math.max(ia, ib);
        const pair = lo * 1_000_000 + hi;
        if (seenImages.has(pair)) continue;
        seenImages.add(pair);
        const hb = index[b]?.dhash;
        if (hb && hammingHex(ha, hb) <= 8) union(a, b);
      }
    }
  }

  const videoBuckets = new Map<string, string[]>();
  for (const f of files) {
    if (!VIDEO_EXTS.has(extname(f.name).toLowerCase())) continue;
    const rec = index[f.path];
    if (!rec?.duration || rec.duration <= 0.4) continue;
    const key = `${Math.round(rec.duration)}|${rec.width ?? 0}x${rec.height ?? 0}`;
    const near = `${Math.round(rec.duration) - 1}|${rec.width ?? 0}x${rec.height ?? 0}`;
    for (const bucket of [key, near]) {
      const arr = videoBuckets.get(bucket) ?? [];
      arr.push(f.path);
      videoBuckets.set(bucket, arr);
    }
  }
  const seenVideos = new Set<string>();
  const byVideo = new Map(files.map((f) => [f.path, f]));
  for (const paths of videoBuckets.values()) {
    const uniq = [...new Set(paths)];
    for (let i = 0; i < uniq.length; i++) {
      const a = uniq[i]!;
      const ra = index[a];
      if (!ra?.duration) continue;
      for (let j = i + 1; j < uniq.length; j++) {
        const b = uniq[j]!;
        const pair = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (!seenVideos.add(pair)) continue;
        const rb = index[b];
        if (!rb?.duration) continue;
        const slack = Math.max(1, 0.02 * Math.max(ra.duration, rb.duration));
        if (Math.abs(ra.duration - rb.duration) > slack) continue;
        if (ra.width && rb.width && (ra.width !== rb.width || ra.height !== rb.height)) continue;
        if (ra.dhash && rb.dhash) {
          if (hammingHex(ra.dhash, rb.dhash) <= 10) union(a, b);
        } else if (Math.abs(ra.duration - rb.duration) <= 0.4) {
          const fa = byVideo.get(a), fb = byVideo.get(b);
          const big = Math.max(fa?.size ?? 0, fb?.size ?? 0);
          const small = Math.min(fa?.size ?? 0, fb?.size ?? 0);
          if (big > 0 && small / big >= 0.92) union(a, b);
        }
      }
    }
  }

  const byPath = new Map(files.map((f) => [f.path, f]));
  const groups = new Map<string, string[]>();
  for (const f of files) {
    const root = find(f.path);
    const arr = groups.get(root) ?? [];
    arr.push(f.path);
    groups.set(root, arr);
  }

  const out: CleanableItem[] = [];
  const clusters = [...groups.values()]
    .map((paths) => [...new Set(paths)])
    .filter((paths) => paths.length > 1)
    .sort((a, b) => b.reduce((s, p) => s + (byPath.get(p)?.size ?? 0), 0) - a.reduce((s, p) => s + (byPath.get(p)?.size ?? 0), 0))
    .slice(0, 120);

  for (const paths of clusters) {
    const members = paths.map((p) => byPath.get(p)!).filter(Boolean);
    const maxSize = Math.max(...members.map((m) => m.size));
    const substantial = members.filter((m) => m.size * 2 >= maxSize);
    const pool = substantial.length ? substantial : members;
    const keep = [...pool].sort((a, b) => a.mtime.getTime() - b.mtime.getTime())[0]!;
    for (const dup of members) {
      if (dup.path === keep.path) continue;
      out.push({
        path: dup.path, size: dup.size, name: `可能重复 · ${dup.name}`, isDirectory: false,
        risk: 'risky', category: 'duplicates', rebuildable: false,
        note: `与 ${keep.name} 同组 · 保留 ${keep.name}`,
        modifiedAt: dup.mtime,
      });
    }
  }
  return out.sort((a, b) => b.size - a.size);
}

async function scanLaunchOrphans(): Promise<CleanableItem[]> {
  if (!(await exists(P.launchAgents))) return [];
  const out: CleanableItem[] = [];
  for (const name of await readdir(P.launchAgents)) {
    if (!name.endsWith('.plist')) continue;
    const path = join(P.launchAgents, name);
    try {
      const xml = await readFile(path, 'utf8');
      const prog = xml.match(/<key>ProgramArguments<\/key>[\s\S]*?<string>([^<]+)<\/string>/)
        || xml.match(/<key>Program<\/key>\s*<string>([^<]+)<\/string>/);
      const target = prog?.[1];
      if (!target) continue;
      if (await exists(target)) continue;
      const s = await stat(path);
      out.push({
        path, size: s.size, name: `Orphan LaunchAgent · ${name}`, isDirectory: false,
        risk: 'moderate', category: 'launch-orphans', rebuildable: false,
        note: `指向不存在的程序: ${target}`,
      });
    } catch {
      // skip
    }
  }
  return out;
}

/** Application Support folders with no matching installed .app — moderate, safe to remove. */
function isForeignOwner(uid: number | undefined): boolean {
  const me = typeof process.getuid === 'function' ? process.getuid() : undefined;
  if (me === undefined || uid === undefined) return false;
  return uid !== me;
}

async function scanAppSupportOrphans(): Promise<CleanableItem[]> {
  if (!(await exists(P.appSupport))) return [];
  const installed = await installedAppNames();
  const out: CleanableItem[] = [];
  try {
    for (const name of await readdir(P.appSupport)) {
      if (name.startsWith('.')) continue;
      if (appSupportFolderHasApp(name, installed)) continue;
      const path = join(P.appSupport, name);
      try {
        const s = await stat(path);
        if (!s.isDirectory()) continue;
        // Root/other-owned → root-orphans (admin delete)
        if (isForeignOwner(s.uid)) continue;
      } catch {
        continue;
      }
      const size = await getSize(path);
      if (size < 1024 * 1024) continue;
      out.push({
        path,
        size,
        name: `Uninstalled · ${name}`,
        isDirectory: true,
        risk: 'moderate',
        category: 'app-support-orphans',
        rebuildable: false,
        note: '对应 App 已不在 /Applications',
      });
    }
  } catch {
    return [];
  }
  return out.sort((a, b) => b.size - a.size).slice(0, 40);
}

/** Root/other-uid leftovers under Application Support / Containers (need admin). */
async function scanRootOrphans(): Promise<CleanableItem[]> {
  const installed = await installedAppNames();
  const bundles = await installedBundleIds();
  const out: CleanableItem[] = [];
  const me = typeof process.getuid === 'function' ? process.getuid() : -1;

  const consider = async (
    path: string,
    name: string,
    kind: string,
  ) => {
    try {
      const s = await stat(path);
      if (!s.isDirectory()) return;
      if (!isForeignOwner(s.uid)) return;
      const size = await getSize(path);
      if (size < 64 * 1024) return;
      out.push({
        path,
        size,
        name: `Root leftover · ${name}`,
        isDirectory: true,
        risk: 'moderate',
        category: 'root-orphans',
        rebuildable: false,
        note: `${kind}; uid=${s.uid} (you=${me}) — needs administrator`,
      });
    } catch {
      // skip
    }
  };

  if (await exists(P.appSupport)) {
    try {
      for (const name of await readdir(P.appSupport)) {
        if (name.startsWith('.')) continue;
        if (appSupportFolderHasApp(name, installed)) continue;
        await consider(join(P.appSupport, name), name, 'Application Support');
      }
    } catch {
      // skip
    }
  }
  if (await exists(P.containers)) {
    try {
      for (const name of await readdir(P.containers)) {
        if (name.startsWith('.') || name.startsWith('com.apple.')) continue;
        if (bundles.has(name)) continue;
        if ([...bundles].some((id) => name === id || name.startsWith(id + '.'))) continue;
        await consider(join(P.containers, name), name, 'Containers');
      }
    } catch {
      // skip
    }
  }
  return out.sort((a, b) => b.size - a.size).slice(0, 40);
}

/** ~/Library/Containers without a matching installed bundle id (skip most com.apple.*). */
async function scanContainerOrphans(): Promise<CleanableItem[]> {
  if (!(await exists(P.containers))) return [];
  const bundles = await installedBundleIds();
  const out: CleanableItem[] = [];
  try {
    for (const name of await readdir(P.containers)) {
      if (name.startsWith('.')) continue;
      // Apple system containers handled by `rebuildable` or left alone
      if (name.startsWith('com.apple.')) continue;
      if (bundles.has(name)) continue;
      // Prefix match: com.foo.bar.helper when com.foo.bar installed
      const hasParent = [...bundles].some((id) => name === id || name.startsWith(id + '.'));
      if (hasParent) continue;
      const path = join(P.containers, name);
      try {
        const s = await stat(path);
        if (!s.isDirectory()) continue;
        if (typeof s.uid === 'number' && s.uid !== process.getuid?.()) continue;
      } catch {
        continue;
      }
      const size = await getSize(path);
      if (size < 5 * 1024 * 1024) continue;
      out.push({
        path,
        size,
        name: `Orphan container · ${name}`,
        isDirectory: true,
        risk: 'moderate',
        category: 'container-orphans',
        rebuildable: false,
        note: '无对应已安装 App 的 sandbox',
      });
    }
  } catch {
    return [];
  }
  return out.sort((a, b) => b.size - a.size).slice(0, 40);
}

/** Group Containers without matching installed app (skip group.com.apple.*). */
async function scanGroupContainerOrphans(): Promise<CleanableItem[]> {
  if (!(await exists(P.groupContainers))) return [];
  const bundles = await installedBundleIds();
  const installed = await installedAppNames();
  const out: CleanableItem[] = [];
  try {
    for (const name of await readdir(P.groupContainers)) {
      if (name.startsWith('.')) continue;
      if (name.startsWith('group.com.apple.') || name.startsWith('com.apple.')) continue;
      // TeamID.bundle or group.bundle — try match trailing bundle-ish token
      const tail = name.includes('.') ? name.split('.').slice(-2).join('.') : name;
      if (bundles.has(name) || bundles.has(tail)) continue;
      if ([...bundles].some((id) => name.endsWith(id) || name.includes(id))) continue;
      // Heuristic name match against installed apps (e.g. Telegram)
      const lower = name.toLowerCase();
      if ([...installed].some((a) => a.length >= 4 && lower.includes(a))) continue;
      const path = join(P.groupContainers, name);
      try {
        const s = await stat(path);
        if (!s.isDirectory()) continue;
        if (isForeignOwner(s.uid)) continue;
      } catch {
        continue;
      }
      const size = await getSize(path);
      if (size < 5 * 1024 * 1024) continue;
      out.push({
        path,
        size,
        name: `Orphan group · ${name}`,
        isDirectory: true,
        risk: 'moderate',
        category: 'group-container-orphans',
        rebuildable: false,
        note: 'Group Containers 无对应已安装 App',
      });
    }
  } catch {
    return [];
  }
  return out.sort((a, b) => b.size - a.size).slice(0, 40);
}

/** ~/.cache/* — pip/uv/codex-runtimes/etc. (not Library/Caches). */
async function scanHomeCache(): Promise<CleanableItem[]> {
  if (!(await exists(P.homeCache))) return [];
  const out: CleanableItem[] = [];
  try {
    for (const name of await readdir(P.homeCache)) {
      if (name.startsWith('.')) continue;
      // LLM weights live under ml-models (opt-in), not Quick home-cache
      if (HOME_CACHE_ML_SKIP.has(name.toLowerCase())) continue;
      const path = join(P.homeCache, name);
      try {
        const s = await stat(path);
        if (!s.isDirectory() && !s.isFile()) continue;
      } catch {
        continue;
      }
      const size = await getSize(path);
      if (size < 1024 * 1024) continue;
      out.push({
        path,
        size,
        name: `~/.cache/${name}`,
        isDirectory: true,
        risk: 'moderate',
        category: 'home-cache',
        rebuildable: true,
        emptyOnly: false,
      });
    }
  } catch {
    return [];
  }
  return out.sort((a, b) => b.size - a.size).slice(0, 30);
}

/** ~/Library/Mail.backup* and similar Mail migration leftovers. */
async function scanMailBackups(): Promise<CleanableItem[]> {
  if (!(await exists(P.library))) return [];
  const out: CleanableItem[] = [];
  try {
    for (const name of await readdir(P.library)) {
      if (!/^Mail\.backup/i.test(name) && name !== 'Mail Downloads') continue;
      if (name === 'Mail Downloads') continue; // handled by mail-attachments
      const path = join(P.library, name);
      const size = await getSize(path);
      if (size < 1024 * 1024) continue;
      out.push({
        path,
        size,
        name: `Mail backup · ${name}`,
        isDirectory: true,
        risk: 'moderate',
        category: 'mail-backups',
        rebuildable: false,
        note: 'Mail 迁移/备份残留；确认 Mail 正常后可删',
      });
    }
  } catch {
    return [];
  }
  return out;
}

export function summarize(items: CleanableItem[]) {
  const byCat = new Map<CategoryId, { count: number; size: number }>();
  for (const item of items) {
    const cur = byCat.get(item.category) ?? { count: 0, size: 0 };
    cur.count += 1;
    cur.size += item.size;
    byCat.set(item.category, cur);
  }
  return [...byCat.entries()].map(([id, v]) => ({
    id,
    name: categoryName(id),
    group: groupName(CATEGORIES[id].group),
    risk: CATEGORIES[id].risk,
    ...v,
  })).sort((a, b) => b.size - a.size);
}
