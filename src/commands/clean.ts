import chalk from 'chalk';
import confirm from '@inquirer/confirm';
import ora from 'ora';
import type { CategoryId } from '../types.js';
import { defaultCategories, scanAll } from '../scanners/index.js';
import { removePath } from '../lib/fs.js';
import { formatSize } from '../lib/size.js';
import { appendHistory } from '../lib/history.js';
import { printScanTable, shortPath } from './shared.js';

export async function runClean(opts: {
  category?: string;
  categories?: string[];
  all?: boolean;
  risky?: boolean;
  yes?: boolean;
  dryRun?: boolean;
  json?: boolean;
}): Promise<void> {
  // 默认直接清理；只有显式 --dry-run 才只预览
  const dryRun = !!opts.dryRun;
  const scanIds: CategoryId[] = opts.categories?.length
    ? opts.categories as CategoryId[]
    : opts.category
      ? [opts.category as CategoryId]
      : defaultCategories(!!opts.risky);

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
      categories: scanIds,
      includeRisky: opts.risky,
      onProgress: (label) => {
        if (spinner) spinner.text = `扫描中 · ${label}`;
      },
    });
  } finally {
    spinner?.stop();
  }

  const actionable = items.filter((i) => {
    if (i.risk === 'risky' && !opts.risky && !opts.category && !opts.categories?.length) return false;
    if (i.path === '(docker system)') return false;
    return true;
  });

  if (opts.json) {
    console.log(JSON.stringify({
      dryRun,
      totalBytes: actionable.reduce((s, i) => s + i.size, 0),
      items: actionable,
    }, null, 2));
    return;
  }

  printScanTable(actionable, true);

  if (actionable.length === 0) {
    console.log(chalk.green('没有可清理项。\n'));
    return;
  }

  if (dryRun) {
    console.log(chalk.yellow('仅预览，未删除。去掉 --dry-run 即开始清理。\n'));
    await appendHistory({
      at: new Date().toISOString(),
      action: 'clean',
      dryRun: true,
      categories: [...new Set(actionable.map((i) => i.category))],
      freedBytes: actionable.reduce((s, i) => s + i.size, 0),
      items: actionable.length,
      arch: getPlatformInfo().arch,
      chip: getPlatformInfo().chip,
    });
    return;
  }

  if (!opts.yes) {
    const ok = await confirm({
      message: `删除 ${actionable.length} 项（约 ${formatSize(actionable.reduce((s, i) => s + i.size, 0))}）？`,
      default: true,
    });
    if (!ok) {
      console.log(chalk.yellow('已取消。\n'));
      return;
    }
  }

  let freed = 0;
  let okCount = 0;
  const errors: string[] = [];
  for (const item of actionable) {
    const err = await removePath(item.path);
    if (err) {
      errors.push(`${shortPath(item.path)}: ${err}`);
    } else {
      freed += item.size;
      okCount += 1;
    }
  }

  console.log(chalk.green(`\n已删除 ${okCount} 项，估算释放 ${formatSize(freed)}`));
  if (errors.length) {
    console.log(chalk.red(`失败 ${errors.length} 项`));
    for (const e of errors.slice(0, 10)) console.log(chalk.dim(`  ${e}`));
  }
  console.log();

  await appendHistory({
    at: new Date().toISOString(),
    action: 'clean',
    dryRun: false,
    categories: [...new Set(actionable.map((i) => i.category))],
    freedBytes: freed,
    items: okCount,
    arch: getPlatformInfo().arch,
    chip: getPlatformInfo().chip,
  });
}
