import { spawnSync } from 'child_process';
import chalk from 'chalk';
import { t } from '../lib/i18n.js';

const INSTALL_URL = 'https://raw.githubusercontent.com/Shellingfordh/macctl/main/install.sh';

/** Re-run the official installer (CLI + menubar from latest Release). */
export function runUpdate(): void {
  console.log(chalk.bold(`\n${t('update.title')}\n`));
  console.log(chalk.dim(INSTALL_URL));
  const r = spawnSync('/bin/bash', ['-c', `curl -fsSL '${INSTALL_URL}' | bash`], {
    stdio: 'inherit',
    env: process.env,
  });
  if (r.status !== 0) {
    console.error(chalk.red(t('update.fail')));
    process.exitCode = r.status ?? 1;
    return;
  }
  console.log(chalk.green(`\n${t('update.done')}\n`));
}
