import chalk from 'chalk';
import ora from 'ora';
import type { CategoryId } from '../types.js';
import { CATEGORIES } from '../types.js';
import { defaultCategories, scanAll, summarize } from '../scanners/index.js';
import { formatSize } from '../lib/size.js';
import { printScanTable } from './shared.js';
import { getPlatformInfo } from '../platform.js';

export async function runScan(opts: {
  category?: string;
  risky?: boolean;
  json?: boolean;
  verbose?: boolean;
}): Promise<void> {
  const categories = opts.category
    ? [opts.category as CategoryId]
    : defaultCategories(!!opts.risky);

  for (const id of categories) {
    if (!(id in CATEGORIES)) {
      console.error(chalk.red(`未知分类: ${id}`));
      process.exitCode = 1;
      return;
    }
  }

  const platform = getPlatformInfo();
  const interactive = !opts.json && !!process.stdout.isTTY;
  const spinner = interactive
    ? ora({ text: '扫描中…', discardStdin: false }).start()
    : null;
  if (!opts.json && !interactive) {
    console.error(chalk.dim('扫描中…'));
  }

  let items;
  try {
    items = await scanAll({
      categories,
      includeRisky: opts.risky,
      onProgress: (label) => {
        if (spinner) spinner.text = `扫描中 · ${label}`;
      },
    });
  } finally {
    spinner?.stop();
  }

  if (opts.json) {
    console.log(JSON.stringify({
      platform: {
        arch: platform.arch,
        chip: platform.chip,
        version: platform.version,
      },
      totalBytes: items.reduce((s, i) => s + i.size, 0),
      totalItems: items.length,
      categories: summarize(items),
      items: items.map((i) => ({
        ...i,
        modifiedAt: i.modifiedAt?.toISOString(),
      })),
    }, null, 2));
    return;
  }

  console.log(chalk.dim(`平台: ${platform.chipName} · ${platform.arch} · macOS ${platform.version}`));
  printScanTable(items, opts.verbose);
  if (!opts.risky) {
    console.log(chalk.dim('提示: 加 --risky 可包含安装包、卸载残留、iOS 备份、大文件等'));
  }
  console.log(chalk.dim(`合计估算 ${formatSize(items.reduce((s, i) => s + i.size, 0))}（APFS 实际可释放空间可能更少）\n`));
}

export function listCategories(): void {
  console.log();
  console.log(chalk.bold('macctl 分类'));
  console.log(chalk.dim('─'.repeat(64)));
  const groups = new Map<string, typeof CATEGORIES[CategoryId][]>();
  for (const c of Object.values(CATEGORIES)) {
    const arr = groups.get(c.group) ?? [];
    arr.push(c);
    groups.set(c.group, arr);
  }
  for (const [group, cats] of groups) {
    console.log(chalk.cyan(`\n${group}`));
    for (const c of cats) {
      const icon = c.risk === 'safe' ? chalk.green('●') : c.risk === 'moderate' ? chalk.yellow('●') : chalk.red('●');
      console.log(`  ${icon} ${c.id.padEnd(18)} ${chalk.dim(c.description)}`);
    }
  }
  console.log(chalk.dim('\n安全: ● safe  ● moderate  ● risky（需 --risky）\n'));
}
