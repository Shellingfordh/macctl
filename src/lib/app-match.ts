import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import { exists } from './fs.js';
import { P } from './paths.js';

/** Application Support folder names that must never be treated as uninstall orphans. */
export const PROTECTED_APP_SUPPORT = new Set([
  'MobileSync',
  'CallHistoryDB',
  'CallHistoryTransactions',
  'Knowledge',
  'AddressBook',
  'Apple',
  'iCloud',
  'CloudDocs',
  'SyncServices',
  'com.apple.sharedfilelist',
  'CrashReporter',
]);

/** Folder name (lower) → alternate app name tokens that count as “still installed”. */
export const APP_SUPPORT_ALIASES: Record<string, string[]> = {
  larkshell: ['lark', 'feishu', '飞书', 'larkshell', 'bytedance'],
  steam: ['steam'],
  discord: ['discord'],
  spotify: ['spotify'],
  telegram: ['telegram'],
  slack: ['slack'],
  zoom: ['zoom'],
  obs: ['obs'],
  obsidian: ['obsidian'],
  docker: ['docker'],
  'code': ['visual studio code', 'code', 'cursor'],
};

export async function installedAppNames(): Promise<Set<string>> {
  const names = new Set<string>();
  for (const root of [P.applications, P.userApplications]) {
    if (!(await exists(root))) continue;
    try {
      for (const name of await readdir(root)) {
        if (!name.endsWith('.app')) continue;
        const base = name.slice(0, -4).toLowerCase();
        names.add(base);
        const plist = join(root, name, 'Contents', 'Info.plist');
        if (!(await exists(plist))) continue;
        try {
          const xml = await readFile(plist, 'utf8');
          for (const key of ['CFBundleName', 'CFBundleDisplayName', 'CFBundleExecutable']) {
            const m = xml.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`));
            if (m?.[1]) names.add(m[1].toLowerCase());
          }
        } catch {
          // skip
        }
      }
    } catch {
      // skip
    }
  }
  return names;
}

/** True if an installed app likely owns this Application Support folder. */
export function appSupportFolderHasApp(folder: string, installed: Set<string>): boolean {
  const n = folder.toLowerCase();
  if (PROTECTED_APP_SUPPORT.has(folder) || n.startsWith('com.apple.')) return true;
  if (installed.has(n)) return true;
  const aliases = APP_SUPPORT_ALIASES[n];
  if (aliases?.some((a) => {
    if (installed.has(a)) return true;
    if (a.length < 4) return false;
    return [...installed].some((i) => i.length >= 4 && (i.includes(a) || a.includes(i)));
  })) {
    return true;
  }
  for (const a of installed) {
    if (a.length < 4) continue;
    if (n.includes(a) || a.includes(n)) return true;
  }
  return false;
}
