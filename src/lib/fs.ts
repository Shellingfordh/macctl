import { access, lstat, readdir, rm, stat } from 'fs/promises';
import { constants } from 'fs';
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

export function isProtected(path: string): boolean {
  const r = resolve(path);
  if (r === '/' || r === HOME) return true;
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

export async function removePath(path: string): Promise<string | null> {
  if (isProtected(path)) return 'PROTECTED_PATH';
  try {
    await rm(path, { recursive: true, force: true });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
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
