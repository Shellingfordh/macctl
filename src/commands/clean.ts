import chalk from 'chalk';
import checkbox from '@inquirer/checkbox';
import confirm from '@inquirer/confirm';
import ora from 'ora';
import type { CategoryId, CleanableItem } from '../types.js';
import { defaultCategories, scanAll, summarize } from '../scanners/index.js';
import { removePath } from '../lib/fs.js';
import { formatSize } from '../lib/size.js';
import { appendHistory } from '../lib/history.js';
import { getPlatformInfo } from '../platform.js';
import { categoryName, t } from '../lib/i18n.js';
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
  const dryRun = !!opts.dryRun;
  const scanIds: CategoryId[] = opts.categories?.length
    ? opts.categories as CategoryId[]
    : opts.category
      ? [opts.category as CategoryId]
      : defaultCategories(!!opts.risky);

  const interactive = !opts.json && !!process.stdout.isTTY;
  const spinner = interactive
    ? ora({ text: t('scan.scanning'), discardStdin: false }).start()
    : null;
  if (!opts.json && !interactive) {
    console.error(chalk.dim(t('scan.scanning')));
  }

  let items: CleanableItem[];
  try {
    items = await scanAll({
      categories: scanIds,
      includeRisky: opts.risky,
      onProgress: (label) => {
        if (spinner) spinner.text = t('scan.scanningCat', { name: label });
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
      categories: summarize(actionable),
    }, null, 2));
    return;
  }

  const platform = getPlatformInfo();
  console.log(chalk.dim(t('scan.platform', {
    chip: platform.chipName,
    arch: platform.arch,
    version: platform.version,
  })));
  printScanTable(actionable, true);

  if (actionable.length === 0) {
    console.log(chalk.green(t('clean.nothing')));
    return;
  }

  // Group by category for selection (mac-cleaner-cli style)
  const byCat = new Map<CategoryId, CleanableItem[]>();
  for (const item of actionable) {
    const arr = byCat.get(item.category) ?? [];
    arr.push(item);
    byCat.set(item.category, arr);
  }

  let selectedIds: CategoryId[];
  // Like mac-cleaner-cli: --all / explicit categories skip checkbox; --yes only skips final confirm
  const skipCheckbox = opts.all || !!opts.category || !!opts.categories?.length;

  if (skipCheckbox) {
    selectedIds = [...byCat.keys()];
  } else if (!interactive) {
    console.log(chalk.yellow(t('clean.noneSelected')));
    console.log(chalk.dim('Use -a -y for non-interactive clean.\n'));
    return;
  } else {
    console.log(chalk.bold(t('clean.selectTitle')));
    const rows = [...byCat.entries()].map(([id, catItems]) => {
      const size = catItems.reduce((s, i) => s + i.size, 0);
      const risk = catItems[0]?.risk ?? 'moderate';
      const icon = risk === 'safe' ? chalk.green('●') : risk === 'moderate' ? chalk.yellow('●') : chalk.red('●');
      return {
        name: `${icon} ${categoryName(id).padEnd(18)} ${chalk.yellow(formatSize(size).padStart(10))} ${chalk.dim(t('clean.itemMeta', { count: catItems.length }))}`,
        value: id,
        checked: risk !== 'risky',
      };
    });

    selectedIds = await checkbox<CategoryId>({
      message: t('clean.selectMessage'),
      choices: rows,
      pageSize: Math.min(16, rows.length + 2),
    });
  }

  if (selectedIds.length === 0) {
    console.log(chalk.yellow(t('clean.noneSelected')));
    return;
  }

  const selected = actionable.filter((i) => selectedIds.includes(i.category));
  const totalBytes = selected.reduce((s, i) => s + i.size, 0);

  if (dryRun) {
    console.log(chalk.yellow(t('clean.dryRun')));
    await appendHistory({
      at: new Date().toISOString(),
      action: 'clean',
      dryRun: true,
      categories: selectedIds,
      freedBytes: totalBytes,
      items: selected.length,
      arch: platform.arch,
      chip: platform.chip,
    });
    return;
  }

  if (!opts.yes) {
    if (!interactive) {
      console.log(chalk.yellow(t('clean.cancelled')));
      return;
    }
    const ok = await confirm({
      message: t('clean.confirm', { count: selected.length, size: formatSize(totalBytes) }),
      default: true,
    });
    if (!ok) {
      console.log(chalk.yellow(t('clean.cancelled')));
      return;
    }
  }

  const delSpinner = interactive
    ? ora({ text: t('clean.deleting'), discardStdin: false }).start()
    : null;

  let freed = 0;
  let okCount = 0;
  const errors: string[] = [];
  for (const item of selected) {
    if (delSpinner) delSpinner.text = t('clean.deletingPath', { path: shortPath(item.path) });
    const err = await removePath(item.path, { emptyOnly: item.emptyOnly });
    if (err) {
      errors.push(`${shortPath(item.path)}: ${err}`);
    } else {
      freed += item.size;
      okCount += 1;
    }
  }
  delSpinner?.stop();

  console.log(chalk.green(`\n${t('clean.done', { count: okCount, size: formatSize(freed) })}`));
  if (errors.length) {
    console.log(chalk.red(t('clean.failed', { count: errors.length })));
    for (const e of errors.slice(0, 10)) console.log(chalk.dim(`  ${e}`));
  }
  console.log();

  await appendHistory({
    at: new Date().toISOString(),
    action: 'clean',
    dryRun: false,
    categories: selectedIds,
    freedBytes: freed,
    items: okCount,
    arch: platform.arch,
    chip: platform.chip,
  });
}
