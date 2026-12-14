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
  .description('Universal macOS CLI for Intel & Apple Silicon — clean, analyze, uninstall leftovers, maintain, Agent-ready')
  .version('0.1.0');

program
  .command('scan')
  .description('扫描可清理项（默认只读）')
  .option('-c, --category <id>', '只扫一个分类')
  .option('-r, --risky', '包含高风险分类')
  .option('-v, --verbose', '列出最大条目')
  .option('--json', 'JSON 输出（Agent / 脚本）')
  .action(async (opts) => { await runScan(opts); });

program
  .command('clean')
  .description('清理（默认 dry-run；加 --yes 才真正删除）')
  .option('-c, --category <id>', '只清理一个分类')
  .option('--categories <ids>', '逗号分隔多个分类', (v: string) => v.split(',').map((s) => s.trim()))
  .option('-a, --all', '清理默认安全/中等分类')
  .option('-r, --risky', '允许高风险分类')
  .option('-y, --yes', '确认删除（关闭 dry-run）')
  .option('-d, --dry-run', '强制预演')
  .option('--json', 'JSON 预演结果')
  .action(async (opts) => { await runClean(opts); });

program
  .command('analyze')
  .alias('disk')
  .description('磁盘与平台分析（Intel / Apple Silicon 通用）')
  .option('--json', 'JSON 输出')
  .action(async (opts) => { await runAnalyze(opts); });

program
  .command('status')
  .alias('monitor')
  .description('CPU / 内存 / 磁盘快照')
  .option('--json', 'JSON 输出')
  .action((opts) => { runMonitor(opts); });

program
  .command('uninstall')
  .description('卸载应用并列出 Bundle ID 关联残留')
  .option('--leftovers-only', '只扫描已卸载应用残留')
  .option('-y, --yes', '确认删除')
  .option('-d, --dry-run', '预演')
  .action(async (opts) => { await runUninstall(opts); });

program
  .command('system')
  .description('系统维护：DNS / Spotlight / Quick Look / purge / 可清除空间')
  .option('--dns', '刷新 DNS')
  .option('--purgeable', '尝试释放 purgeable / 本地快照空间')
  .option('--memory', 'sudo purge 非活动内存')
  .option('--quicklook', '重置 Quick Look 缓存')
  .option('--spotlight', '重建 Spotlight 索引')
  .option('-d, --dry-run', '预演')
  .option('-y, --yes', '执行')
  .action(async (opts) => { await runSystem(opts); });

program
  .command('history')
  .description('查看本地操作历史')
  .option('--clear', '清空历史')
  .option('--json', 'JSON 输出')
  .action(async (opts) => { await runHistory(opts); });

program
  .command('categories')
  .description('列出全部分类')
  .action(() => { listCategories(); });

program
  .command('agent')
  .description('为 AI Agent 输出清理计划 JSON（永不直接删除）')
  .option('-r, --risky', '计划中包含高风险分类')
  .action(async (opts) => { await runAgentPlan(opts); });

program
  .command('doctor')
  .description('检查运行环境是否支持（Intel / Apple Silicon）')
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
    console.log(chalk.dim('\n同一套路径规则与命令在 Intel 和 Apple Silicon 上通用；'));
    console.log(chalk.dim('仅 Homebrew 前缀与芯片信息会按架构自动识别。\n'));
    if (!p.supported) process.exitCode = 1;
  });

// default: simple entry — show status + hint
program
  .action(() => {
    const p = getPlatformInfo();
    console.log();
    console.log(chalk.bold('macctl') + chalk.dim(`  v0.1.0  ·  ${p.chip === 'apple-silicon' ? 'Apple Silicon' : p.chip === 'intel' ? 'Intel' : p.arch}`));
    console.log(chalk.dim('─'.repeat(48)));
    console.log('  macctl scan              扫描可清理项');
    console.log('  macctl clean --dry-run   预演清理');
    console.log('  macctl analyze           磁盘分析');
    console.log('  macctl status            系统状态');
    console.log('  macctl uninstall         卸载 + 残留');
    console.log('  macctl system --dns      系统维护');
    console.log('  macctl agent             Agent 计划 JSON');
    console.log('  macctl doctor            架构兼容检查');
    console.log(chalk.dim('\n详情: macctl --help\n'));
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(chalk.red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
