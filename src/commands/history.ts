import chalk from 'chalk';
import { clearHistory, historyPath, readHistory } from '../lib/history.js';
import { formatSize } from '../lib/size.js';

export async function runHistory(opts: { clear?: boolean; json?: boolean } = {}): Promise<void> {
  if (opts.clear) {
    await clearHistory();
    console.log(chalk.green('历史已清空。\n'));
    return;
  }
  const rows = await readHistory(40);
  if (opts.json) {
    console.log(JSON.stringify({ path: historyPath(), entries: rows }, null, 2));
    return;
  }
  console.log();
  console.log(chalk.bold('操作历史'));
  console.log(chalk.dim(historyPath()));
  console.log(chalk.dim('─'.repeat(64)));
  if (!rows.length) {
    console.log(chalk.dim('暂无记录。\n'));
    return;
  }
  for (const r of rows) {
    const freed = r.freedBytes != null ? formatSize(r.freedBytes) : '-';
    console.log(`  ${r.at}  ${r.action.padEnd(10)}  dryRun=${r.dryRun}  freed=${freed}  ${r.note ?? ''}`);
  }
  console.log();
}
