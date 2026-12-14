import { spawn } from 'child_process';
import chalk from 'chalk';
import { join } from 'path';
import { getPlatformInfo, archNotes } from '../platform.js';
import { HOME, P, homebrewPrefixes } from '../lib/paths.js';
import { exists, getSize } from '../lib/fs.js';
import { formatSize } from '../lib/size.js';

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => code === 0 ? resolve(out.trim()) : reject(new Error(err || `exit ${code}`)));
    p.on('error', reject);
  });
}

const HOTSPOTS = [
  { name: 'User Caches', path: P.caches },
  { name: 'User Logs', path: P.logs },
  { name: 'Trash', path: P.trash },
  { name: 'Downloads', path: P.downloads },
  { name: 'Application Support', path: P.appSupport },
  { name: 'Xcode DerivedData', path: P.xcodeDerived },
  { name: 'Xcode Archives', path: P.xcodeArchives },
  { name: 'CoreSimulator', path: join(HOME, 'Library', 'Developer', 'CoreSimulator') },
  { name: 'iOS Backups', path: P.iosBackups },
  { name: 'npm cache', path: P.npm },
  { name: 'pnpm store', path: P.pnpm },
  { name: 'Homebrew cache', path: join(P.caches, 'Homebrew') },
  { name: 'JetBrains caches', path: P.jetbrainsCaches },
];

export async function runAnalyze(opts: { json?: boolean } = {}): Promise<void> {
  const platform = getPlatformInfo();
  let df = '';
  try { df = await run('/bin/df', ['-h', '/']); } catch (e) { df = String(e); }

  const rows: Array<{ name: string; path: string; size: number }> = [];
  for (const spot of HOTSPOTS) {
    if (!(await exists(spot.path))) continue;
    const size = await getSize(spot.path);
    if (size > 0) rows.push({ ...spot, size });
  }
  rows.sort((a, b) => b.size - a.size);

  const payload = {
    platform: {
      chip: platform.chip,
      chipName: platform.chipName,
      arch: platform.arch,
      version: platform.version,
      build: platform.build,
      memoryTotalGb: platform.memoryTotalGb,
      memoryFreeGb: platform.memoryFreeGb,
      homebrewPrefixes: homebrewPrefixes(),
      notes: archNotes(platform),
    },
    volume: df,
    hotspots: rows.map((r) => ({ ...r, sizeHuman: formatSize(r.size) })),
    totalHotspotBytes: rows.reduce((s, r) => s + r.size, 0),
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log();
  console.log(chalk.bold('macctl analyze'));
  console.log(chalk.dim('─'.repeat(64)));
  console.log(chalk.cyan('平台'));
  console.log(`  芯片: ${platform.chipName}`);
  console.log(`  架构: ${platform.arch} (${platform.chip})`);
  console.log(`  系统: macOS ${platform.version} (${platform.build})`);
  console.log(`  内存: ${platform.memoryFreeGb} / ${platform.memoryTotalGb} GB 可用`);
  console.log(`  Homebrew: ${homebrewPrefixes().join(', ') || '未检测到'}`);
  for (const n of archNotes(platform)) console.log(chalk.dim(`  · ${n}`));

  console.log(chalk.cyan('\n磁盘'));
  console.log(df);

  console.log(chalk.cyan('\n热点目录'));
  for (const r of rows.slice(0, 15)) {
    console.log(`  ${formatSize(r.size).padStart(10)}  ${r.name}`);
    console.log(chalk.dim(`             ${r.path.replace(HOME, '~')}`));
  }
  console.log(chalk.dim('─'.repeat(64)));
  console.log(`  ${chalk.bold(formatSize(payload.totalHotspotBytes).padStart(10))}  已跟踪热点合计`);
  console.log(chalk.dim('\n说明: 以上为逻辑大小估算；APFS 克隆/稀疏文件会导致“可释放”小于显示值。\n'));
}
