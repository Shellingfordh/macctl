import { execFileSync } from 'child_process';
import chalk from 'chalk';
import { getPlatformInfo } from '../platform.js';
import { formatSize } from '../lib/size.js';

export function runMonitor(opts: { json?: boolean } = {}): void {
  const p = getPlatformInfo();
  let load = '';
  let topCpu = '';
  try { load = execFileSync('/usr/bin/uptime', { encoding: 'utf8' }).trim(); } catch { /* */ }
  try {
    topCpu = execFileSync('/bin/ps', ['-amcwwwxo', 'pid,%cpu,rss,comm'], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .slice(0, 8)
      .join('\n');
  } catch { /* */ }

  let df = '';
  try { df = execFileSync('/bin/df', ['-h', '/'], { encoding: 'utf8' }).trim(); } catch { /* */ }

  const payload = {
    platform: p,
    load,
    disk: df,
    top: topCpu,
    memory: {
      total: formatSize(p.memoryTotalGb * 1024 ** 3),
      freeApprox: formatSize(p.memoryFreeGb * 1024 ** 3),
    },
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log();
  console.log(chalk.bold('macctl status'));
  console.log(chalk.dim('─'.repeat(48)));
  console.log(`${p.chipName} · ${p.arch} · macOS ${p.version}`);
  console.log(`内存约 ${p.memoryFreeGb}GB 可用 / ${p.memoryTotalGb}GB`);
  if (load) console.log(load);
  console.log(chalk.cyan('\n磁盘'));
  console.log(df);
  console.log(chalk.cyan('\nCPU 占用较高的进程'));
  console.log(topCpu);
  console.log();
}
