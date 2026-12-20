import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { HOME } from './paths.js';

const CONFIG_DIR = join(HOME, '.config', 'macctl');
export const APPSUPPORT_BLOCK_FILE = join(CONFIG_DIR, 'appsupport-block.txt');
const APP_SUPPORT = join(HOME, 'Library', 'Application Support');

const TEMPLATE = `# Application Support folder names to empty + uchg-lock (one name per line).
# No built-in defaults — only names listed here are pinned.
# Examples (uncomment to enable):
# LarkShell
# Steam
`;

/** Ensure config exists (comment-only template). Never invents LarkShell/Steam. */
export async function ensureAppSupportBlockConfig(): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true });
  if (!existsSync(APPSUPPORT_BLOCK_FILE)) {
    await writeFile(APPSUPPORT_BLOCK_FILE, TEMPLATE, 'utf8');
  }
}

/** Names from ~/.config/macctl/appsupport-block.txt only (no hardcoded defaults). */
export async function loadAppSupportBlockList(): Promise<string[]> {
  await ensureAppSupportBlockConfig();
  const set = new Set<string>();
  try {
    const text = await readFile(APPSUPPORT_BLOCK_FILE, 'utf8');
    for (const line of text.split('\n')) {
      const name = line.trim();
      if (!name || name.startsWith('#')) continue;
      if (name.includes('/') || name.includes('..') || name.startsWith('.')) continue;
      set.add(name);
    }
  } catch {
    // empty
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

export async function saveAppSupportBlockList(names: string[]): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true });
  const body = [
    '# Application Support folder names to empty + uchg-lock (one name per line).',
    '# No built-in defaults — edit this file to choose what to pin.',
    ...names.filter((n) => n && !n.startsWith('#')),
    '',
  ].join('\n');
  await writeFile(APPSUPPORT_BLOCK_FILE, body, 'utf8');
}

function chflags(path: string, flag: 'uchg' | 'nouchg'): { ok: boolean; out: string } {
  const r = spawnSync('/usr/bin/chflags', [flag, path], { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stderr || r.stdout || '').trim() };
}

/**
 * Empty each blocked Application Support folder and set uchg so the app cannot refill it.
 * List comes only from appsupport-block.txt (or an explicit `names` argument).
 */
export async function pinAppSupportBlocks(names?: string[]): Promise<{ name: string; ok: boolean; detail: string }[]> {
  const list = names?.length ? names : await loadAppSupportBlockList();
  if (list.length === 0) {
    return [{ name: '(none)', ok: true, detail: `empty list — edit ${APPSUPPORT_BLOCK_FILE}` }];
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
  const list = names?.length ? names : await loadAppSupportBlockList();
  if (list.length === 0) {
    return [{ name: '(none)', ok: true, detail: `empty list — edit ${APPSUPPORT_BLOCK_FILE}` }];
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
