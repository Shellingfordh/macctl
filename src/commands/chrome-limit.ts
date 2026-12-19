import { spawnSync } from 'child_process';
import chalk from 'chalk';

const PREF_DOMAIN = 'com.shellingfordh.macctl.menubar';
const ENABLED_KEY = 'macctl.chromeMemoryLimit.enabled';
const GB_KEY = 'macctl.chromeMemoryLimit.limitGB';
const RENDERER_KEY = 'macctl.chromeMemoryLimit.rendererLimit';
const GB_CHOICES = [2, 3, 4, 6, 8];
const RENDERER_CHOICES = [2, 3, 4, 6, 8];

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

function udSet(key: string, value: number | boolean) {
  if (typeof value === 'boolean') {
    spawnSync('defaults', ['write', PREF_DOMAIN, key, '-bool', value ? 'true' : 'false']);
  } else {
    spawnSync('defaults', ['write', PREF_DOMAIN, key, '-int', String(value)]);
  }
}

function v8HeapMB(gb: number, renderers: number): number {
  const share = Math.floor((gb * 1024 * 0.55) / Math.max(1, renderers));
  return Math.max(256, Math.min(1536, share));
}

function openLimitedChrome(gb: number, renderer: number) {
  if (spawnSync('pgrep', ['-x', 'Google Chrome']).status === 0) {
    spawnSync('killall', ['Google Chrome'], { stdio: 'ignore' });
    for (let i = 0; i < 20; i++) {
      if (spawnSync('pgrep', ['-x', 'Google Chrome']).status !== 0) break;
      spawnSync('sleep', ['0.25']);
    }
  }
  const args = [
    '-na', 'Google Chrome',
    '--args',
    `--renderer-process-limit=${renderer}`,
    `--js-flags=--max-old-space-size=${v8HeapMB(gb, renderer)}`,
  ];
  if (gb <= 3) args.push('--enable-low-end-device-mode');
  spawnSync('open', args, { stdio: 'inherit' });
}

export async function runChromeLimit(opts: {
  on?: boolean;
  off?: boolean;
  open?: boolean;
  status?: boolean;
  gb?: string;
  renderers?: string;
  limit?: string; // alias for --gb
}): Promise<void> {
  const gbRaw = opts.gb ?? opts.limit;
  const wantStatus =
    opts.status || (!opts.on && !opts.off && !opts.open && !gbRaw && !opts.renderers);

  if (gbRaw) {
    const n = parseInt(gbRaw, 10);
    if (!GB_CHOICES.includes(n)) {
      console.error(chalk.red(`gb must be one of: ${GB_CHOICES.join(', ')}`));
      process.exitCode = 1;
      return;
    }
    udSet(GB_KEY, n);
    console.log(chalk.green(`Chrome memory budget → ≤ ${n} GB`));
  }
  if (opts.renderers) {
    const n = parseInt(opts.renderers, 10);
    if (!RENDERER_CHOICES.includes(n)) {
      console.error(chalk.red(`renderers must be one of: ${RENDERER_CHOICES.join(', ')}`));
      process.exitCode = 1;
      return;
    }
    udSet(RENDERER_KEY, n);
    console.log(chalk.green(`Chrome renderer cap → ≤ ${n}`));
  }
  if (opts.on) {
    udSet(ENABLED_KEY, true);
    if (!udGetInt(GB_KEY, 0)) udSet(GB_KEY, 3);
    if (!udGetInt(RENDERER_KEY, 0)) udSet(RENDERER_KEY, 3);
    console.log(chalk.green('Chrome Memory Limit: ON'));
  }
  if (opts.off) {
    udSet(ENABLED_KEY, false);
    console.log(chalk.yellow('Chrome Memory Limit: OFF'));
  }
  if (opts.open) {
    if (!udGetBool(ENABLED_KEY, true)) {
      console.log(chalk.dim('Limit is off — opening normal Chrome'));
      spawnSync('open', ['-a', 'Google Chrome']);
      return;
    }
    openLimitedChrome(udGetInt(GB_KEY, 3), udGetInt(RENDERER_KEY, 3));
  }
  if (wantStatus) {
    const on = udGetBool(ENABLED_KEY, true);
    const gb = udGetInt(GB_KEY, 3);
    const rend = udGetInt(RENDERER_KEY, 3);
    console.log();
    console.log(chalk.bold('Chrome Memory Limit'));
    console.log(chalk.dim('─'.repeat(40)));
    console.log(`Enabled:   ${on ? chalk.green('yes') : chalk.yellow('no')}`);
    console.log(`Budget:    ≤ ${gb} GB  (choices: ${GB_CHOICES.join(', ')})`);
    console.log(`Renderers: ≤ ${rend}  (choices: ${RENDERER_CHOICES.join(', ')})`);
    console.log();
    console.log(chalk.dim('macctl chrome-limit --gb 3'));
    console.log(chalk.dim('macctl chrome-limit --renderers 2'));
    console.log(chalk.dim('macctl chrome-limit --open'));
    console.log(chalk.dim('MacctlMenu → Chrome 内存限制 → 内存上限 / 渲染进程'));
    console.log();
  }
}
