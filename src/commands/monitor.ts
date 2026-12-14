import { execFileSync } from 'child_process';
import chalk from 'chalk';
import { getPlatformInfo } from '../platform.js';
import { formatPercent, formatSize } from '../lib/size.js';
import { detectLocale } from '../lib/i18n.js';
import { getSystemMetrics, metricsSummaryLabels } from '../lib/metrics.js';

function topBy(sortKey: '%mem' | '%cpu', n = 10): string {
  try {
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

function pressureLabel(p: string, zh: boolean): string {
  const map: Record<string, [string, string]> = {
    normal: ['Normal', '正常'],
    warning: ['Warning', '警告'],
    urgent: ['Urgent', '紧迫'],
    critical: ['Critical', '严重'],
    unknown: ['Unknown', '未知'],
  };
  const pair = map[p] ?? map.unknown!;
  return zh ? pair[1]! : pair[0]!;
}

export function runMonitor(opts: { json?: boolean; accurate?: boolean } = {}): void {
  const p = getPlatformInfo();
  const metrics = getSystemMetrics({ accurateCpu: !!opts.accurate });
  const labels = metricsSummaryLabels(metrics);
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
    metrics,
    summary: labels,
    memory: {
      total: formatSize(metrics.memory.totalBytes),
      used: formatSize(metrics.memory.usedBytes),
      freeApprox: formatSize(metrics.memory.freeBytes),
      usedPercent: metrics.memory.usedPercent,
      pressure: metrics.memory.pressure,
      swapUsed: formatSize(metrics.memory.swapUsedBytes),
      swapTotal: formatSize(metrics.memory.swapTotalBytes),
    },
    cpu: metrics.cpu,
    gpu: metrics.gpu,
    volume: {
      free: formatSize(metrics.disk.freeBytes),
      total: formatSize(metrics.disk.totalBytes),
      usedPercent: metrics.disk.usedPercent,
    },
    thermal: metrics.thermal,
    loadAvg: metrics.loadAvg,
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
  if (load) console.log(load);

  console.log(chalk.cyan(zh ? '\n概览' : '\nOverview'));
  console.log(`  Disk  ${labels.diskFree} free  (${formatPercent(labels.diskUsedPercent)} used)`);
  console.log(`  CPU   ${formatPercent(labels.cpuPercent)}`);
  console.log(`  GPU   ${labels.gpuPercent == null ? 'n/a' : formatPercent(labels.gpuPercent)}`);
  console.log(`  RAM   ${formatPercent(labels.ramPercent)}  ${labels.ramUsed} / ${labels.ramTotal}`);

  console.log(chalk.cyan(zh ? '\n内存细节' : '\nMemory detail'));
  console.log(
    `  ${zh ? '压力' : 'pressure'}: ${pressureLabel(metrics.memory.pressure, zh)}  ·  ` +
    `swap ${formatSize(metrics.memory.swapUsedBytes)}/${formatSize(metrics.memory.swapTotalBytes)}`,
  );
  console.log(chalk.dim(
    `  app ${formatSize(metrics.memory.appBytes)} · wired ${formatSize(metrics.memory.wiredBytes)} · ` +
    `compressed ${formatSize(metrics.memory.compressedBytes)}`,
  ));

  console.log(chalk.cyan(zh ? '\n温度 / 热状态' : '\nThermal'));
  console.log(`  ${metrics.thermal.summary}`);

  console.log(chalk.cyan(zh ? '\n负载' : '\nLoad'));
  console.log(`  ${metrics.loadAvg.join('  ')}`);

  console.log(chalk.cyan(zh ? '\n磁盘' : '\nDisk'));
  console.log(df);
  console.log(chalk.cyan(zh ? '\nCPU 占用较高' : '\nTop CPU'));
  console.log(topCpu || chalk.dim('n/a'));
  console.log(chalk.cyan(zh ? '\n内存占用较高' : '\nTop memory'));
  console.log(topMem || chalk.dim('n/a'));
  console.log();
}
