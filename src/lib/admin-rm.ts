import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, writeFileSync, chmodSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

/**
 * Remove paths with macOS administrator privileges (GUI password prompt).
 * One osascript auth covers the whole batch — never one prompt per path.
 */
export function adminRemovePaths(paths: string[]): Map<string, string | null> {
  const results = new Map<string, string | null>();
  const planned: string[] = [];
  for (const path of paths) {
    if (!path || path === '/' || path === '/Users' || path === '/Library' || path.includes('\0')) {
      results.set(path, 'invalid path for admin remove');
      continue;
    }
    if (!existsSync(path)) {
      results.set(path, null);
      continue;
    }
    planned.push(path);
  }
  if (planned.length === 0) return results;

  const support = join(homedir(), 'Library', 'Application Support', 'com.shellingfordh.macctl');
  mkdirSync(support, { recursive: true });
  const scriptPath = join(support, 'admin-rm-batch.sh');
  const lines = ['#!/bin/bash', 'set +e'];
  for (const path of planned) {
    const q = path.replace(/'/g, `'\\''`);
    lines.push(`rm -rf -- '${q}'`);
  }
  lines.push('exit 0');
  writeFileSync(scriptPath, lines.join('\n') + '\n', { encoding: 'utf8' });
  chmodSync(scriptPath, 0o755);

  const escaped = scriptPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const script = `do shell script "/bin/bash " & quoted form of "${escaped}" with administrator privileges`;
  const r = spawnSync('osascript', ['-e', script], { encoding: 'utf8', timeout: 300_000 });
  if (r.status !== 0) {
    const msg = (r.stderr || r.stdout || 'admin remove failed').trim() || 'admin remove failed';
    for (const path of planned) results.set(path, msg);
    return results;
  }
  for (const path of planned) {
    results.set(path, existsSync(path) ? 'still exists after admin remove' : null);
  }
  return results;
}

/** @deprecated Prefer adminRemovePaths for one password prompt. */
export function adminRemovePath(path: string): string | null {
  return adminRemovePaths([path]).get(path) ?? null;
}
