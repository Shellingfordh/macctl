import { mkdir, readFile, rm, writeFile, readdir, stat } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { HOME } from './paths.js';

const CONFIG_DIR = join(HOME, '.config', 'macctl');
export const APPSUPPORT_BLOCK_FILE = join(CONFIG_DIR, 'appsupport-block.txt');
const APP_SUPPORT = join(HOME, 'Library', 'Application Support');

/** Top-level App Support folders ≥ this size are candidates. */
export const SIZE_THRESHOLD_BYTES = 200 * 1024 * 1024;

/** Never pin these even if oversized (browsers / IDEs / Apple / macctl). */
const PROTECTED_EXACT = new Set(
  [
    'Google',
    'Chromium',
    'BraveSoftware',
    'Arc',
    'Microsoft Edge',
    'Cursor',
    'Code',
    'Code - Insiders',
    'Antigravity IDE',
    'AddressBook',
    'iCloud',
    'Knowledge',
    'CallHistoryDB',
    'Firefox',
    'Safari',
    'com.apple.ProtectedCloudStorage',
    'com.apple.wallpaper',
    'com.apple.siri.inference',
    'com.apple.iTunesCloud',
    'com.apple.ap.promotedcontentd',
    'com.apple.sbd',
  ].map((s) => s.toLowerCase()),
);

function isProtected(name: string): boolean {
  const n = name.toLowerCase();
  if (PROTECTED_EXACT.has(n)) return true;
  if (n.startsWith('com.apple.')) return true;
  if (n.startsWith('com.shellingfordh.')) return true;
  if (n.startsWith('claude')) return true;
  if (n.includes('chrome')) return true;
  if (n === 'google' || n.startsWith('google ')) return true;
  return false;
}

export type ScannedFolder = { name: string; bytes: number; protected: boolean };

function formatMB(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))}MB`;
}

/** Approximate folder size via `du -sk` (fast enough for top-level scan). */
function folderBytes(path: string): number {
  const r = spawnSync('/usr/bin/du', ['-sk', path], { encoding: 'utf8' });
  if (r.status !== 0) return 0;
  const kb = parseInt((r.stdout || '').trim().split(/\s+/)[0] || '0', 10);
  return Number.isFinite(kb) ? kb * 1024 : 0;
}

/** Scan Application Support top-level dirs ≥ threshold. */
export async function scanHeavyAppSupport(): Promise<ScannedFolder[]> {
  if (!existsSync(APP_SUPPORT)) return [];
  const names = await readdir(APP_SUPPORT);
  const out: ScannedFolder[] = [];
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const path = join(APP_SUPPORT, name);
    try {
      const st = await stat(path);
      if (!st.isDirectory()) continue;
    } catch {
      continue;
    }
    const bytes = folderBytes(path);
    if (bytes < SIZE_THRESHOLD_BYTES) continue;
    out.push({ name, bytes, protected: isProtected(name) });
  }
  out.sort((a, b) => b.bytes - a.bytes);
  return out;
}

/**
 * Re-scan oversized folders and rewrite appsupport-block.txt.
 * Active (uncommented) lines = eligible to pin; protected appear as `# skip (protected):`.
 * Preserves user-added active names that still exist on disk even if under threshold.
 */
export async function refreshAppSupportBlockConfig(): Promise<{
  active: string[];
  protected: ScannedFolder[];
  file: string;
}> {
  await mkdir(CONFIG_DIR, { recursive: true });
  const scanned = await scanHeavyAppSupport();
  const previousActive = await loadAppSupportBlockList({ refresh: false });

  const activeSet = new Set<string>();
  for (const s of scanned) {
    if (!s.protected) activeSet.add(s.name);
  }
  // Keep user extras that still exist
  for (const name of previousActive) {
    if (isProtected(name)) continue;
    const path = join(APP_SUPPORT, name);
    if (existsSync(path)) activeSet.add(name);
  }

  const active = [...activeSet].sort((a, b) => a.localeCompare(b));
  const protectedRows = scanned.filter((s) => s.protected);
  const sizeByName = new Map(scanned.map((s) => [s.name, s.bytes]));

  const lines: string[] = [
    '# macctl App Support pin list — auto-refreshed from oversized folders (≥200MB).',
    `# Updated: ${new Date().toISOString()}`,
    '# Active lines (no #) are emptied + uchg-locked on pin.',
    '# Protected oversized folders are listed below as comments and are never pinned.',
    '',
  ];
  if (active.length === 0) {
    lines.push('# (no eligible heavy folders to pin)');
  } else {
    lines.push('# --- pin targets ---');
    for (const name of active) {
      const b = sizeByName.get(name);
      lines.push(b != null ? `${name}  # ${formatMB(b)}` : name);
    }
  }
  lines.push('');
  if (protectedRows.length) {
    lines.push('# --- skip (protected) ---');
    for (const s of protectedRows) {
      lines.push(`# skip (protected): ${s.name} · ${formatMB(s.bytes)}`);
    }
  }
  lines.push('');
  await writeFile(APPSUPPORT_BLOCK_FILE, lines.join('\n'), 'utf8');
  return { active, protected: protectedRows, file: APPSUPPORT_BLOCK_FILE };
}

/** Active pin names from config (non-comment lines). */
export async function loadAppSupportBlockList(opts?: { refresh?: boolean }): Promise<string[]> {
  if (opts?.refresh) {
    const r = await refreshAppSupportBlockConfig();
    return r.active;
  }
  if (!existsSync(APPSUPPORT_BLOCK_FILE)) {
    const r = await refreshAppSupportBlockConfig();
    return r.active;
  }
  const set = new Set<string>();
  try {
    const text = await readFile(APPSUPPORT_BLOCK_FILE, 'utf8');
    for (const line of text.split('\n')) {
      let name = line.trim();
      if (!name || name.startsWith('#')) continue;
      // strip trailing inline comment
      const hash = name.indexOf('#');
      if (hash >= 0) name = name.slice(0, hash).trim();
      if (!name || name.includes('/') || name.includes('..') || name.startsWith('.')) continue;
      if (isProtected(name)) continue;
      set.add(name);
    }
  } catch {
    // empty
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

function chflags(path: string, flag: 'uchg' | 'nouchg'): { ok: boolean; out: string } {
  const r = spawnSync('/usr/bin/chflags', [flag, path], { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stderr || r.stdout || '').trim() };
}

/** Refresh config then pin active names. */
export async function pinAppSupportBlocks(names?: string[]): Promise<{ name: string; ok: boolean; detail: string }[]> {
  const list = names?.length ? names.filter((n) => !isProtected(n)) : (await refreshAppSupportBlockConfig()).active;
  if (list.length === 0) {
    return [
      {
        name: '(none)',
        ok: false,
        detail: `no eligible heavy folders (≥200MB outside protected list) — see ${APPSUPPORT_BLOCK_FILE}`,
      },
    ];
  }
  const out: { name: string; ok: boolean; detail: string }[] = [];
  for (const name of list) {
    if (name.includes('/') || name.includes('..') || name.startsWith('.')) {
      out.push({ name, ok: false, detail: 'invalid name' });
      continue;
    }
    const path = join(APP_SUPPORT, name);
    try {
      if (existsSync(path)) {
        chflags(path, 'nouchg');
        await rm(path, { recursive: true, force: true });
      }
      await mkdir(path, { recursive: true });
      const lock = chflags(path, 'uchg');
      out.push({
        name,
        ok: lock.ok,
        detail: lock.ok ? `pinned empty + uchg → ${path}` : `mkdir ok, uchg failed: ${lock.out}`,
      });
    } catch (e) {
      out.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

export async function unpinAppSupportBlocks(names?: string[]): Promise<{ name: string; ok: boolean; detail: string }[]> {
  const list = names?.length ? names : await loadAppSupportBlockList({ refresh: false });
  if (list.length === 0) {
    // Still try refresh so file is current, then unpin whatever is active
    const refreshed = await refreshAppSupportBlockConfig();
    if (refreshed.active.length === 0) {
      return [{ name: '(none)', ok: false, detail: `no active pin targets — see ${APPSUPPORT_BLOCK_FILE}` }];
    }
    return unpinAppSupportBlocks(refreshed.active);
  }
  const out: { name: string; ok: boolean; detail: string }[] = [];
  for (const name of list) {
    const path = join(APP_SUPPORT, name);
    if (!existsSync(path)) {
      out.push({ name, ok: true, detail: 'absent' });
      continue;
    }
    const r = chflags(path, 'nouchg');
    out.push({ name, ok: r.ok, detail: r.ok ? `uchg cleared → ${path}` : r.out || 'chflags failed' });
  }
  return out;
}
