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

const program = new Command();

program
  .name('macctl')
  .description('macOS 清理工具（Intel / Apple Silicon）— 直接 macctl 即扫描')
  .version('0.1.0')
  .option('-c, --category <id>', '只处理一个分类')
  .option('-r, --risky', '包含高风险分类')
  .option('-v, --verbose', '列出最大条目')
  .option('--json', 'JSON 输出')
  .action(async (opts) => {
    // 启动即扫描
    await runScan({
      category: opts.category,
      risky: opts.risky,
      verbose: opts.verbose,
      json: opts.json,
    });
  });

program
  .command('scan')
  .description('扫描可清理项')
  .option('-c, --category <id>', '只扫一个分类')
  .option('-r, --risky', '包含高风险分类')
  .option('-v, --verbose', '列出最大条目')
  .option('--json', 'JSON 输出')
  .action(async (opts) => { await runScan(opts); });

program
  .command('clean')
  .description('直接清理（确认后删除；加 --yes 跳过确认）')
  .option('-c, --category <id>', '只清理一个分类')
  .option('--categories <ids>', '逗号分隔多个分类', (v: string) => v.split(',').map((s) => s.trim()))
  .option('-a, --all', '清理默认安全/中等分类')
  .option('-r, --risky', '允许高风险分类')
  .option('-y, --yes', '跳过确认，直接删')
  .option('-d, --dry-run', '只预览不删除')
  .option('--json', 'JSON 输出')
  .action(async (opts) => { await runClean(opts); });

program
  .command('analyze')
  .alias('disk')
  .description('磁盘分析')
  .option('--json', 'JSON 输出')
  .action(async (opts) => { await runAnalyze(opts); });

program
  .command('status')
  .alias('monitor')
  .description('系统状态')
  .option('--json', 'JSON 输出')
  .action((opts) => { runMonitor(opts); });

program
  .command('uninstall')
  .description('卸载应用 / 查残留')
  .option('--leftovers-only', '只扫卸载残留')
  .option('-y, --yes', '跳过确认')
  .option('-d, --dry-run', '只预览')
  .action(async (opts) => { await runUninstall(opts); });

program
  .command('system')
  .description('系统维护')
  .option('--dns', '刷新 DNS')
  .option('--purgeable', '释放可清除空间')
  .option('--memory', 'purge 内存')
  .option('--quicklook', '重置 Quick Look')
  .option('--spotlight', '重建 Spotlight')
  .option('-d, --dry-run', '只预览')
  .option('-y, --yes', '执行')
  .action(async (opts) => { await runSystem(opts); });

program
  .command('history')
  .description('操作历史')
  .option('--clear', '清空')
  .option('--json', 'JSON 输出')
  .action(async (opts) => { await runHistory(opts); });

program
  .command('categories')
  .description('分类列表')
  .action(() => { listCategories(); });

program
  .command('agent')
  .description('Agent 计划 JSON（只读）')
  .option('-r, --risky', '含高风险')
  .action(async (opts) => { await runAgentPlan(opts); });

program
  .command('doctor')
  .description('架构检查')
  .action(() => {
    const p = getPlatformInfo();
    console.log();
    console.log(chalk.bold('macctl doctor'));
    console.log(chalk.dim('─'.repeat(48)));
    console.log(`OS:       darwin ${p.version} (${p.build})`);
    console.log(`Arch:     ${p.arch}`);
    console.log(`Chip:     ${p.chipName} (${p.chip})`);
    console.log(`Node:     ${p.node}`);
    console.log(`Supported:${p.supported ? chalk.green(' yes') : chalk.red(' no')}`);
    console.log();
    if (!p.supported) process.exitCode = 1;
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(chalk.red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
