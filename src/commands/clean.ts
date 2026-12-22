import chalk from 'chalk';
import checkbox from '@inquirer/checkbox';
import confirm from '@inquirer/confirm';
import ora from 'ora';
import type { CategoryId, CleanableItem } from '../types.js';
import { isCleanDefaultSelected } from '../lib/clean-tiers.js';
import { defaultCategories, scanAll, summarize } from '../scanners/index.js';
import { removePath } from '../lib/fs.js';
import { removeOllamaModel } from '../lib/ollama.js';
import { adminRemovePaths } from '../lib/admin-rm.js';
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

  // Choice values: category id, or `item:<path>` for per-model (Ollama) rows
  type ChoiceVal = string;
  let selectedVals: ChoiceVal[];
  // Like mac-cleaner-cli: --all / explicit categories skip checkbox; --yes only skips final confirm
  const skipCheckbox = opts.all || !!opts.category || !!opts.categories?.length;

  if (skipCheckbox) {
    // Explicit -c ml-models → keep item paths so caller can still dry-run the list;
    // -a / multi-cat still expands to every item in those categories.
    selectedVals = [];
    for (const [id, catItems] of byCat) {
      if (id === 'ml-models') {
        for (const i of catItems) selectedVals.push(`item:${i.path}`);
      } else {
        selectedVals.push(id);
      }
    }
  } else if (!interactive) {
    console.log(chalk.yellow(t('clean.noneSelected')));
    console.log(chalk.dim('Use -a -y for non-interactive clean.\n'));
    return;
  } else {
    console.log(chalk.bold(t('clean.selectTitle')));
    const rows: { name: string; value: ChoiceVal; checked: boolean }[] = [];
    for (const [id, catItems] of byCat) {
      if (id === 'ml-models') {
        // Per-target opt-in (Ollama / HF / LM Studio / …) — never pre-check
        for (const i of catItems) {
          const label = i.name.length > 36 ? `${i.name.slice(0, 34)}…` : i.name;
          rows.push({
            name: `${chalk.red('●')} ${label.padEnd(36)} ${chalk.yellow(formatSize(i.size).padStart(10))}`,
            value: `item:${i.path}`,
            checked: false,
          });
        }
        continue;
      }
      const size = catItems.reduce((s, i) => s + i.size, 0);
      const risk = catItems[0]?.risk ?? 'moderate';
      const icon = risk === 'safe' ? chalk.green('●') : risk === 'moderate' ? chalk.yellow('●') : chalk.red('●');
      rows.push({
        name: `${icon} ${categoryName(id).padEnd(18)} ${chalk.yellow(formatSize(size).padStart(10))} ${chalk.dim(t('clean.itemMeta', { count: catItems.length }))}`,
        value: id,
        checked: isCleanDefaultSelected(id, risk),
      });
    }

    selectedVals = await checkbox<ChoiceVal>({
      message: t('clean.selectMessage'),
      choices: rows,
      pageSize: Math.min(20, rows.length + 2),
    });
  }

  if (selectedVals.length === 0) {
    console.log(chalk.yellow(t('clean.noneSelected')));
    return;
  }

  const itemPaths = new Set(
    selectedVals.filter((v) => v.startsWith('item:')).map((v) => v.slice(5)),
  );
  const selectedCats = new Set(
    selectedVals.filter((v) => !v.startsWith('item:')) as CategoryId[],
  );
  const selected = actionable.filter(
    (i) => selectedCats.has(i.category) || itemPaths.has(i.path),
  );
  const selectedIds = [...new Set(selected.map((i) => i.category))];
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

  // Root orphans: one admin password for the whole batch
  const rootItems = selected.filter((i) => i.category === 'root-orphans');
  const otherItems = selected.filter((i) => i.category !== 'root-orphans');
  if (rootItems.length) {
    if (delSpinner) delSpinner.text = t('clean.deleting');
    const adminResults = adminRemovePaths(rootItems.map((i) => i.path));
    for (const item of rootItems) {
      const err = adminResults.get(item.path) ?? null;
      if (err) {
        errors.push(`${shortPath(item.path)}: ${err}`);
      } else {
        freed += item.size;
        okCount += 1;
      }
    }
  }

  for (const item of otherItems) {
    if (delSpinner) delSpinner.text = t('clean.deletingPath', { path: shortPath(item.path) });
    let err: string | null;
    if (item.path.startsWith('ollama:')) {
      err = await removeOllamaModel(item.path.slice('ollama:'.length));
    } else if (item.path === 'action:purgeable') {
      const { execFile } = await import('child_process');
      const { promisify } = await import('util');
      const execFileAsync = promisify(execFile);
      try {
        await execFileAsync('/usr/bin/tmutil', ['thinlocalsnapshots', '/', '10000000000', '4']);
        err = null;
      } catch (e) {
        err = e instanceof Error ? e.message : String(e);
      }
    } else {
      err = await removePath(item.path, { emptyOnly: item.emptyOnly });
    }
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
