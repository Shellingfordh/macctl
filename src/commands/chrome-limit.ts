import { existsSync, mkdirSync, cpSync } from 'fs';
import { homedir } from 'os';
import { join, dirname } from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import chalk from 'chalk';

const PREF_DOMAIN = 'com.shellingfordh.macctl.menubar';
const ENABLED_KEY = 'macctl.chromeMemoryLimit.enabled';
const LIMIT_KEY = 'macctl.chromeMemoryLimit.limitGB';
const RENDERER_KEY = 'macctl.chromeMemoryLimit.rendererLimit';
const RAM_DOMAIN = 'local.opera-ram-limiter';

function supportRoot(): string {
  return join(homedir(), 'Library/Application Support/com.shellingfordh.macctl.menubar/ram-limiter');
}

function supportExt(): string {
  return join(supportRoot(), 'extension');
}

function supportHelper(): string {
  return join(supportRoot(), 'RAM Limiter.app');
}

function udGetBool(key: string, fallback: boolean): boolean {
  const r = spawnSync('defaults', ['read', PREF_DOMAIN, key], { encoding: 'utf8' });
  if (r.status !== 0) return fallback;
  const v = (r.stdout || '').trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes') return true;
  if (v === '0' || v === 'false' || v === 'no') return false;
  return fallback;
}

function udGetInt(key: string, fallback: number): number {
  const r = spawnSync('defaults', ['read', PREF_DOMAIN, key], { encoding: 'utf8' });
  if (r.status !== 0) return fallback;
  const n = parseInt((r.stdout || '').trim(), 10);
  return Number.isFinite(n) ? n : fallback;
}

function udSet(key: string, value: string | number | boolean) {
  if (typeof value === 'boolean') {
    spawnSync('defaults', ['write', PREF_DOMAIN, key, '-bool', value ? 'true' : 'false']);
  } else if (typeof value === 'number') {
    spawnSync('defaults', ['write', PREF_DOMAIN, key, '-int', String(value)]);
  } else {
    spawnSync('defaults', ['write', PREF_DOMAIN, key, '-string', value]);
  }
}

function bundledExt(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '../../shared/ram-limiter-extension'),
    join(process.cwd(), 'shared/ram-limiter-extension'),
    join(homedir(), '.macctl/app/shared/ram-limiter-extension'),
  ];
  return candidates.find((p) => existsSync(join(p, 'manifest.json'))) ?? null;
}

function ensureExtension(): string | null {
  const dest = supportExt();
  const src = bundledExt();
  if (src) {
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(src, dest, { recursive: true });
  }
  return existsSync(join(dest, 'manifest.json')) ? dest : null;
}

function applyHelperPrefs(gb: number) {
  spawnSync('defaults', ['write', RAM_DOMAIN, 'selected', '-string', 'chrome']);
  spawnSync('defaults', ['write', RAM_DOMAIN, 'limitGB', '-int', String(gb)]);
  spawnSync('defaults', ['write', RAM_DOMAIN, 'chrome.limitGB', '-int', String(gb)]);
  spawnSync('defaults', ['write', RAM_DOMAIN, 'loginEnabled', '-bool', 'false']);
}

function removeExtras() {
  spawnSync('rm', ['-rf', join(homedir(), 'Applications/Google Chrome (Memory Limit).app')]);
  spawnSync('rm', ['-f', join(homedir(), '.local/bin/chrome-limited')]);
  spawnSync('defaults', ['write', RAM_DOMAIN, 'loginEnabled', '-bool', 'false']);
  spawnSync('osascript', [
    '-e',
    'tell application "System Events" to delete (every login item whose name is "RAM Limiter")',
  ], { stdio: 'ignore' });
}

function openLimitedChrome(renderer: number, ext: string) {
  const helper = supportHelper();
  if (existsSync(helper)) {
    spawnSync('open', [helper], { stdio: 'ignore' });
  }
  if (spawnSync('pgrep', ['-x', 'Google Chrome']).status === 0) {
    spawnSync('osascript', ['-e', 'tell application "Google Chrome" to quit'], { stdio: 'ignore' });
    for (let i = 0; i < 30; i++) {
      if (spawnSync('pgrep', ['-x', 'Google Chrome']).status !== 0) break;
      spawnSync('sleep', ['0.4']);
    }
  }
  spawnSync('open', [
    '-na', 'Google Chrome',
    '--args',
    `--renderer-process-limit=${renderer}`,
    `--load-extension=${ext}`,
  ], { stdio: 'inherit' });
}

export async function runChromeLimit(opts: {
  on?: boolean;
  off?: boolean;
  open?: boolean;
  status?: boolean;
  limit?: string;
}): Promise<void> {
  const wantStatus = opts.status || (!opts.on && !opts.off && !opts.open && !opts.limit);
  removeExtras();

  if (opts.limit) {
    const n = parseInt(opts.limit, 10);
    if (!Number.isFinite(n) || n < 2 || n > 12) {
      console.error(chalk.red('limit must be 2–12 (GB)'));
      process.exitCode = 1;
      return;
    }
    udSet(LIMIT_KEY, n);
    applyHelperPrefs(n);
    console.log(chalk.green(`Chrome memory limit → ${n} GB`));
  }
  if (opts.on) {
    udSet(ENABLED_KEY, true);
    udSet(LIMIT_KEY, udGetInt(LIMIT_KEY, 3));
    udSet(RENDERER_KEY, udGetInt(RENDERER_KEY, 3));
    ensureExtension();
    applyHelperPrefs(udGetInt(LIMIT_KEY, 3));
    const helper = supportHelper();
    if (existsSync(helper)) spawnSync('open', [helper], { stdio: 'ignore' });
    console.log(chalk.green('Chrome Memory Limit: ON (managed by MacctlMenu, no separate login item)'));
  }
  if (opts.off) {
    udSet(ENABLED_KEY, false);
    spawnSync('killall', ['RAMLimiter'], { stdio: 'ignore' });
    console.log(chalk.yellow('Chrome Memory Limit: OFF'));
  }
  if (opts.open) {
    if (!udGetBool(ENABLED_KEY, true)) {
      console.log(chalk.dim('Limit is off — opening normal Chrome'));
      spawnSync('open', ['-a', 'Google Chrome']);
      return;
    }
    const ext = ensureExtension();
    if (!ext) {
      console.error(chalk.red('Extension missing — open MacctlMenu once to install'));
      process.exitCode = 1;
      return;
    }
    applyHelperPrefs(udGetInt(LIMIT_KEY, 3));
    openLimitedChrome(udGetInt(RENDERER_KEY, 3), ext);
  }
  if (wantStatus) {
    const on = udGetBool(ENABLED_KEY, true);
    const gb = udGetInt(LIMIT_KEY, 3);
    const rend = udGetInt(RENDERER_KEY, 3);
    const ext = ensureExtension();
    const helperOk = existsSync(supportHelper());
    console.log();
    console.log(chalk.bold('Chrome Memory Limit'));
    console.log(chalk.dim('─'.repeat(40)));
    console.log(`Enabled:   ${on ? chalk.green('yes (default)') : chalk.yellow('no')}`);
    console.log(`Limit:     ${gb} GB`);
    console.log(`Renderers: ≤ ${rend}`);
    console.log(`Extension: ${ext ? chalk.green('ok') : chalk.red('missing')}`);
    console.log(`Helper:    ${helperOk ? chalk.green(supportHelper()) : chalk.red('missing (MacctlMenu will fetch)')}`);
    console.log(`Login item: ${chalk.dim('disabled — MacctlMenu owns startup')}`);
    console.log();
    console.log(chalk.dim('macctl chrome-limit --open'));
    console.log(chalk.dim('MacctlMenu → Chrome Memory Limit (watchdog relaunches Dock Chrome with flags)'));
    console.log();
  }
}
