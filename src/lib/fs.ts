import { access, lstat, readdir, rm, stat } from 'fs/promises';
import { constants } from 'fs';
import { join, resolve } from 'path';
import { homedir } from 'os';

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

export async function getSize(path: string): Promise<number> {
  try {
    const s = await lstat(path);
    if (s.isSymbolicLink()) return 0;
    if (s.isFile()) return s.size;
    if (!s.isDirectory()) return 0;
    return getDirectorySize(path, 0, 4);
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
  for (const e of entries) {
    const full = join(dir, e.name);
    try {
      if (e.isSymbolicLink()) continue;
      if (e.isFile()) {
        const s = await stat(full);
        total += s.size;
      } else if (e.isDirectory()) {
        total += await getDirectorySize(full, depth + 1, maxDepth);
      }
    } catch {
      // skip
    }
  }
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
