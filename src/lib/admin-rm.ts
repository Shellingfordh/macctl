import { spawnSync } from 'child_process';
import { existsSync } from 'fs';

/**
 * Remove a path with macOS administrator privileges (GUI password prompt).
 * Never silent — always goes through osascript authorization.
 */
export function adminRemovePath(path: string): string | null {
  if (!path || path === '/' || path === '/Users' || path.includes('\0')) {
    return 'invalid path for admin remove';
  }
  if (!existsSync(path)) return null;
  // Escape for embedding inside single-quoted sh string inside AppleScript double quotes
  const shPath = path.replace(/'/g, `'\"'\"'`);
  const script = `do shell script "rm -rf '${shPath}'" with administrator privileges`;
  const r = spawnSync('osascript', ['-e', script], { encoding: 'utf8', timeout: 300_000 });
  if (r.status === 0) return null;
  return (r.stderr || r.stdout || 'admin remove failed').trim() || 'admin remove failed';
}
