#!/usr/bin/env node
import { Command } from 'commander';
import chalk from 'chalk';
import { getPlatformInfo } from './platform.js';
import { runScan, listCategories } from './commands/scan.js';
import { runClean } from './commands/clean.js';
import { runAnalyze } from './commands/analyze.js';
import { runSystem } from './commands/system.js';
import { runMonitor } from './commands/monitor.js';
import { runUninstall } from './commands/uninstall.js';
import { runHistory } from './commands/history.js';
import { runAgentPlan } from './commands/agent.js';
import { runMenubar } from './commands/menubar.js';
import { runUpdate } from './commands/update.js';
import { runChromeLimit } from './commands/chrome-limit.js';
import { runDnsBlock } from './commands/dns-block.js';
import { runAdblock } from './commands/adblock.js';
import { t } from './lib/i18n.js';

const program = new Command();

program
  .name('macctl')
  .description(t('cli.description'))
  .version('0.3.36');

program
  .command('clean', { isDefault: true })
  .description(t('cmd.clean'))
  .option('-c, --category <id>', t('opt.category'))
  .option('--categories <ids>', t('opt.categories'), (v: string) => v.split(',').map((s) => s.trim()))
  .option('-a, --all', t('opt.all'))
  .option('-r, --risky', t('opt.risky'))
  .option('-y, --yes', t('opt.yes'))
  .option('-d, --dry-run', t('opt.dryRun'))
  .option('-v, --verbose', t('opt.verbose'))
  .option('--json', t('opt.json'))
  .action(async (opts) => {
    // --json without -a/-y/-c → read-only scan JSON (scripting)
    if (opts.json && !opts.yes && !opts.all && !opts.category && !opts.categories?.length) {
      await runScan({
        category: opts.category,
        risky: opts.risky,
        verbose: opts.verbose,
        json: true,
      });
      return;
    }
    await runClean(opts);
  });

program
  .command('scan')
  .description(t('cmd.scan'))
  .option('-c, --category <id>', t('opt.category'))
  .option('-r, --risky', t('opt.risky'))
  .option('-v, --verbose', t('opt.verbose'))
  .option('--json', t('opt.json'))
  .action(async (opts) => { await runScan(opts); });

program
  .command('analyze')
  .alias('disk')
  .description(t('cmd.analyze'))
  .option('--json', t('opt.json'))
  .action(async (opts) => { await runAnalyze(opts); });

program
  .command('status')
  .alias('monitor')
  .description(t('cmd.status'))
  .option('--json', t('opt.json'))
  .option('--accurate', 'slower CPU sample via top')
  .action((opts) => { runMonitor(opts); });

program
  .command('uninstall')
  .description(t('cmd.uninstall'))
  .option('--leftovers-only', 'leftovers only')
  .option('-y, --yes', t('opt.yes'))
  .option('-d, --dry-run', t('opt.dryRun'))
  .action(async (opts) => { await runUninstall(opts); });

program
  .command('system')
  .description(t('cmd.system'))
  .option('--dns', 'DNS')
  .option('--purgeable', 'purgeable')
  .option('--memory', 'purge')
  .option('--quicklook', 'Quick Look')
  .option('--spotlight', 'Spotlight')
  .option('--login-cache', 'login items cache')
  .option('--block-appsupport', 'scan ≥200MB App Support folders, write config (protected denylist), empty + uchg-lock eligible names')
  .option('--unblock-appsupport', 'clear uchg so blocked App Support dirs can refill')
  .option('-d, --dry-run', t('opt.dryRun'))
  .option('-y, --yes', t('opt.yes'))
  .action(async (opts) => {
    await runSystem({
      ...opts,
      blockAppsupport: opts.blockAppsupport,
      unblockAppsupport: opts.unblockAppsupport,
    });
  });

program
  .command('history')
  .description(t('cmd.history'))
  .option('--clear', 'clear')
  .option('--json', t('opt.json'))
  .action(async (opts) => { await runHistory(opts); });

program
  .command('categories')
  .description(t('cmd.categories'))
  .action(() => { listCategories(); });

program
  .command('agent')
  .description(t('cmd.agent'))
  .option('-r, --risky', t('opt.risky'))
  .action(async (opts) => { await runAgentPlan(opts); });

program
  .command('menubar')
  .alias('gui')
  .description(t('cmd.menubar'))
  .option('--build', t('opt.menubarBuild'))
  .action(async (opts) => { await runMenubar(opts); });

program
  .command('update')
  .description(t('cmd.update'))
  .action(() => { runUpdate(); });

program
  .command('chrome-limit')
  .description('Chrome Memory Limit (default ON · GB budget + renderer cap)')
  .option('--on', 'enable (default)')
  .option('--off', 'disable')
  .option('--open', 'launch Chrome with limits')
  .option('--status', 'show status')
  .option('--gb <n>', 'memory budget GB: 2|3|4|6|8')
  .option('--renderers <n>', 'cap renderers: 2|3|4|6|8')
  .option('--limit <n>', 'alias for --gb')
  .action(async (opts) => { await runChromeLimit(opts); });

program
  .command('dns-block')
  .description('DNS domain block via /etc/hosts (AdGuard lists + allowlist)')
  .option('--status', 'show status')
  .option('--sync', 'download/refresh filter lists')
  .option('--seed', 'import AdGuard export if present')
  .option('--on', 'merge lists and apply to /etc/hosts (admin once)')
  .option('--off', 'remove macctl section from /etc/hosts')
  .option('--json', t('opt.json'))
  .action(async (opts) => { await runDnsBlock(opts); });

program
  .command('adblock')
  .description('Sync / show ABP cosmetic+network rules (from AdGuard)')
  .option('--status', 'show status')
  .option('--sync', 'import AdGuard user rules into macctl store')
  .option('--json', t('opt.json'))
  .action(async (opts) => {
    await runAdblock({
      status: opts.status || (!opts.sync && !opts.json),
      sync: opts.sync,
      json: opts.json,
    });
  });

program
  .command('doctor')
  .description(t('cmd.doctor'))
  .action(() => {
    const p = getPlatformInfo();
    console.log();
    console.log(chalk.bold(t('doctor.title')));
    console.log(chalk.dim('─'.repeat(48)));
    console.log(`OS:       darwin ${p.version} (${p.build})`);
    console.log(`Arch:     ${p.arch}`);
    console.log(`Chip:     ${p.chipName} (${p.chip})`);
    console.log(`Node:     ${p.node}`);
    console.log(`${t('doctor.supported')}${p.supported ? chalk.green(' yes') : chalk.red(' no')}`);
    console.log();
    if (!p.supported) process.exitCode = 1;
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(chalk.red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
