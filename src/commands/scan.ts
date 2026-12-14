import chalk from 'chalk';
import ora from 'ora';
import type { CategoryId } from '../types.js';
import { CATEGORIES } from '../types.js';
import { defaultCategories, scanAll, summarize } from '../scanners/index.js';
import { formatSize } from '../lib/size.js';
import { printScanTable } from './shared.js';
import { getPlatformInfo } from '../platform.js';
import { categoryDesc, categoryName, groupName, t } from '../lib/i18n.js';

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
      console.error(chalk.red(`Unknown category: ${id}`));
      process.exitCode = 1;
      return;
    }
  }

  const platform = getPlatformInfo();
  const interactive = !opts.json && !!process.stdout.isTTY;
  const spinner = interactive
    ? ora({ text: t('scan.scanning'), discardStdin: false }).start()
    : null;
  if (!opts.json && !interactive) {
    console.error(chalk.dim(t('scan.scanning')));
  }

  let items;
  try {
    items = await scanAll({
      categories,
      includeRisky: opts.risky,
      onProgress: (label) => {
        if (spinner) spinner.text = t('scan.scanningCat', { name: label });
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

  console.log(chalk.dim(t('scan.platform', {
    chip: platform.chipName,
    arch: platform.arch,
    version: platform.version,
  })));
  printScanTable(items, opts.verbose);
  if (!opts.risky) {
    console.log(chalk.dim(t('scan.tipRisky')));
  }
  console.log(chalk.dim(t('scan.apfsNote', {
    size: formatSize(items.reduce((s, i) => s + i.size, 0)),
  }) + '\n'));
}

export function listCategories(): void {
  console.log();
  console.log(chalk.bold(t('categories.title')));
  console.log(chalk.dim('─'.repeat(64)));
  const groups = new Map<string, CategoryId[]>();
  for (const c of Object.values(CATEGORIES)) {
    const g = groupName(c.group);
    const arr = groups.get(g) ?? [];
    arr.push(c.id);
    groups.set(g, arr);
  }
  for (const [group, ids] of groups) {
    console.log(chalk.cyan(`\n${group}`));
    for (const id of ids) {
      const c = CATEGORIES[id];
      const icon = c.risk === 'safe' ? chalk.green('●') : c.risk === 'moderate' ? chalk.yellow('●') : chalk.red('●');
      console.log(`  ${icon} ${id.padEnd(18)} ${chalk.dim(categoryDesc(id))}`);
    }
  }
  console.log(chalk.dim(`\n${t('categories.legend')}\n`));
}

export { categoryName };
