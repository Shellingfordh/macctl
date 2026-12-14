import { execFileSync } from 'child_process';
import chalk from 'chalk';
import { getPlatformInfo } from '../platform.js';
import { formatSize } from '../lib/size.js';
import { detectLocale } from '../lib/i18n.js';

function topBy(sortKey: '%mem' | '%cpu', n = 10): string {
  try {
    // autocleanmac-style top consumers (portable BSD ps on macOS)
    const flag = sortKey === '%mem' ? '-m' : '-r';
    return execFileSync('/bin/ps', [`${flag}cwwwxo`, 'pid,%cpu,rss,comm'], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .slice(0, n + 1)
      .join('\n');
  } catch {
    return '';
  }
}

export function runMonitor(opts: { json?: boolean } = {}): void {
  const p = getPlatformInfo();
  let load = '';
  try { load = execFileSync('/usr/bin/uptime', { encoding: 'utf8' }).trim(); } catch { /* */ }

  const topCpu = topBy('%cpu');
  const topMem = topBy('%mem');

  let df = '';
  try { df = execFileSync('/bin/df', ['-h', '/'], { encoding: 'utf8' }).trim(); } catch { /* */ }

  const payload = {
    platform: p,
    load,
    disk: df,
    topCpu,
    topMem,
    memory: {
      total: formatSize(p.memoryTotalGb * 1024 ** 3),
      freeApprox: formatSize(p.memoryFreeGb * 1024 ** 3),
    },
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  const zh = detectLocale() === 'zh';
  console.log();
  console.log(chalk.bold('macctl status'));
  console.log(chalk.dim('─'.repeat(48)));
  console.log(`${p.chipName} · ${p.arch} · macOS ${p.version}`);
  console.log(zh
    ? `内存约 ${p.memoryFreeGb}GB 可用 / ${p.memoryTotalGb}GB`
    : `Memory ~${p.memoryFreeGb}GB free / ${p.memoryTotalGb}GB`);
  if (load) console.log(load);
  console.log(chalk.cyan(zh ? '\n磁盘' : '\nDisk'));
  console.log(df);
  console.log(chalk.cyan(zh ? '\nCPU 占用较高' : '\nTop CPU'));
  console.log(topCpu || chalk.dim('n/a'));
  console.log(chalk.cyan(zh ? '\n内存占用较高' : '\nTop memory'));
  console.log(topMem || chalk.dim('n/a'));
  console.log();
}
