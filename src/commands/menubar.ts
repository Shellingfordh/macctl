import { spawn, spawnSync } from 'child_process';
import { existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { homedir } from 'os';
import chalk from 'chalk';
import { detectLocale } from '../lib/i18n.js';

function candidates(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  // dist/index.mjs → repo root or ~/.macctl/app
  // dist/index.mjs → package root is parent of dist/
  const roots = [
    join(here, '..'),
    join(homedir(), '.macctl', 'app'),
    process.cwd(),
  ];
  return roots.map((r) => join(r, 'menubar', 'dist', 'MacctlMenu.app'));
}

function findApp(): string | null {
  for (const p of candidates()) {
    if (existsSync(join(p, 'Contents', 'MacOS', 'MacctlMenu'))) return p;
  }
  return null;
}

function buildApp(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const roots = [join(here, '..'), join(homedir(), '.macctl', 'app')];
  for (const root of roots) {
    const script = join(root, 'menubar', 'build.sh');
    if (!existsSync(script)) continue;
    const r = spawnSync('/bin/bash', [script], { stdio: 'inherit' });
    if (r.status === 0) {
      const app = join(root, 'menubar', 'dist', 'MacctlMenu.app');
      if (existsSync(app)) return app;
    }
  }
  return null;
}

export async function runMenubar(opts: { build?: boolean } = {}): Promise<void> {
  const zh = detectLocale() === 'zh';
  let app = findApp();
  if (!app || opts.build) {
    console.log(chalk.dim(zh ? '编译菜单栏 App…' : 'Building menu bar app…'));
    app = buildApp() ?? findApp();
  }
  if (!app) {
    console.error(chalk.red(zh
      ? '未找到 MacctlMenu.app。请安装 Swift 命令行工具后执行: macctl menubar --build'
      : 'MacctlMenu.app not found. Install Swift CLT, then: macctl menubar --build'));
    process.exitCode = 1;
    return;
  }

  // Detach so CLI can exit
  const child = spawn('/usr/bin/open', ['-a', app], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  console.log(chalk.green(zh
    ? `已启动菜单栏：${app}`
    : `Menu bar started: ${app}`));
  console.log(chalk.dim(zh
    ? '看屏幕右上角磁盘图标；点开可扫描 / 清理。'
    : 'Look for the drive icon in the menu bar.'));
}
