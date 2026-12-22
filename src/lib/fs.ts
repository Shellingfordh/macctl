import { access, lstat, readdir, rm, stat } from 'fs/promises';
import { constants, existsSync, statSync } from 'fs';
import { execFile } from 'child_process';
import { join, resolve } from 'path';
import { homedir } from 'os';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const HOME = homedir();
const PROTECTED = [
  '/System', '/usr', '/bin', '/sbin', '/etc', '/var', '/private/var/db',
  '/Library/Apple', '/Applications/Utilities',
];

export async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export function isProjectPath(path: string): boolean {
  const r = resolve(path);
  const roots = [join(HOME, 'Projects'), join(HOME, 'projects'), join(HOME, 'Developer')];
  if (roots.some((root) => r === root || r.startsWith(root + '/'))) return true;
  let dir = r;
  try {
    if (!statSync(dir).isDirectory()) dir = resolve(dir, '..');
  } catch {
    dir = resolve(dir, '..');
  }
  const markers = ['.git', 'package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml', 'Package.swift'];
  // Home itself is ignored even if it contains package.json.
  while (dir.startsWith(HOME + '/') && dir !== HOME && dir !== '/') {
    if (markers.some((m) => existsSync(join(dir, m)))) return true;
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  return false;
}

export function isProtected(path: string): boolean {
  const r = resolve(path);
  if (r === '/' || r === HOME) return true;
  if (isProjectPath(r)) return true;
  return PROTECTED.some((p) => r === p || r.startsWith(p + '/'));
}

/** Fast directory size via `du -sk` (APFS-friendly); file uses lstat. */
export async function getSize(path: string): Promise<number> {
  try {
    const s = await lstat(path);
    if (s.isSymbolicLink()) return 0;
    if (s.isFile()) return s.size;
    if (!s.isDirectory()) return 0;
    try {
      const { stdout } = await execFileAsync('/usr/bin/du', ['-sk', path], {
        timeout: 6000,
        maxBuffer: 256 * 1024,
      });
      const kb = parseInt(String(stdout).trim().split(/\s+/)[0] ?? '', 10);
      return Number.isFinite(kb) ? kb * 1024 : 0;
    } catch {
      return getDirectorySize(path, 0, 2);
    }
  } catch {
    return 0;
  }
}

async function getDirectorySize(dir: string, depth: number, maxDepth: number): Promise<number> {
  if (depth > maxDepth) return 0;
  let total = 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  const tasks: Promise<number>[] = [];
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isFile()) {
      tasks.push(stat(full).then((s) => s.size).catch(() => 0));
    } else if (e.isDirectory()) {
      tasks.push(getDirectorySize(full, depth + 1, maxDepth));
    }
  }
  const parts = await Promise.all(tasks);
  for (const n of parts) total += n;
  return total;
}

/** Well-known dirs that must stay; only wipe their contents. */
function shouldEmptyOnly(path: string): boolean {
  const r = resolve(path);
  const keep = new Set([
    resolve(join(HOME, 'Library', 'Logs')),
    resolve(join(HOME, 'Library', 'Caches')),
    resolve(join(HOME, '.Trash')),
    '/tmp',
    '/private/tmp',
  ]);
  return keep.has(r);
}

/** Delete children inside dir; leave the directory itself. */
export async function emptyDirectory(dir: string): Promise<string | null> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  let removed = 0;
  let lastErr: string | null = null;
  for (const name of entries) {
    const full = join(dir, name);
    try {
      await rm(full, { recursive: true, force: true });
      removed += 1;
    } catch (e) {
      // In-use log files / SIP-ish locks are common; skip and continue
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }
  if (removed > 0 || entries.length === 0) return null;
  return lastErr ?? 'EMPTY_FAILED';
}

export async function removePath(path: string, opts?: { emptyOnly?: boolean }): Promise<string | null> {
  if (isProtected(path)) return 'PROTECTED_PATH';
  const emptyOnly = opts?.emptyOnly || shouldEmptyOnly(path);
  if (emptyOnly) {
    try {
      const s = await lstat(path);
      if (s.isDirectory() && !s.isSymbolicLink()) {
        return emptyDirectory(path);
      }
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }
  try {
    await rm(path, { recursive: true, force: true });
    return null;
  } catch (e) {
    // Fallback: if rmdir of a container failed, try emptying instead
    const msg = e instanceof Error ? e.message : String(e);
    if (/EACCES|EPERM|ENOTEMPTY|EBUSY/i.test(msg)) {
      try {
        const s = await lstat(path);
        if (s.isDirectory()) return emptyDirectory(path);
      } catch {
        // fall through
      }
    }
    return msg;
  }
}

export async function listChildren(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).map((n) => join(dir, n));
  } catch {
    return [];
  }
}

/** Run async tasks with a concurrency cap. */
export async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}
