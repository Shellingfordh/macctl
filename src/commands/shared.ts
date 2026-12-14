import chalk from 'chalk';
import type { CleanableItem } from '../types.js';
import { formatSize } from '../lib/size.js';
import { HOME } from '../lib/paths.js';
import { summarize } from '../scanners/index.js';
import { t } from '../lib/i18n.js';

export function shortPath(p: string): string {
  return p.startsWith(HOME) ? p.replace(HOME, '~') : p;
}

export function printScanTable(items: CleanableItem[], verbose = false): void {
  const rows = summarize(items);
  console.log();
  console.log(chalk.bold(t('scan.results')));
  console.log(chalk.dim('─'.repeat(64)));
  let total = 0;
  for (const row of rows) {
    total += row.size;
    const icon = row.risk === 'safe' ? chalk.green('●') : row.risk === 'moderate' ? chalk.yellow('●') : chalk.red('●');
    console.log(`  ${icon} ${row.name.padEnd(16)} ${formatSize(row.size).padStart(10)}  ${chalk.dim(t('scan.itemsGroup', { count: row.count, group: row.group }))}`);
  }
  console.log(chalk.dim('─'.repeat(64)));
  console.log(`  ${chalk.bold(formatSize(total).padStart(10))}  ${t('scan.estimate')}`);
  if (verbose) {
    console.log(chalk.cyan(`\n${t('scan.largest')}`));
    for (const item of items.slice(0, 15)) {
      console.log(`  ${formatSize(item.size).padStart(10)}  ${item.name}`);
      console.log(chalk.dim(`             ${shortPath(item.path)}`));
    }
  }
  console.log();
}
