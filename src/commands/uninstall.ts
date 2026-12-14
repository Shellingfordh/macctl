import { readdir, readFile, stat } from 'fs/promises';
import { basename, join } from 'path';
import chalk from 'chalk';
import confirm from '@inquirer/confirm';
import checkbox from '@inquirer/checkbox';
import { P } from '../lib/paths.js';
import { exists, getSize, removePath } from '../lib/fs.js';
import { formatSize } from '../lib/size.js';
import { appendHistory } from '../lib/history.js';
import { getPlatformInfo } from '../platform.js';
import { shortPath } from './shared.js';

interface AppHit {
  appPath: string;
  name: string;
  bundleId?: string;
  related: Array<{ path: string; size: number; kind: string }>;
}

async function readBundleId(appPath: string): Promise<string | undefined> {
  try {
    const xml = await readFile(join(appPath, 'Contents', 'Info.plist'), 'utf8');
    return xml.match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/)?.[1];
  } catch {
    return undefined;
  }
}

async function findRelated(bundleId: string | undefined, appName: string) {
  const related: AppHit['related'] = [];
  if (!bundleId) return related;
  const candidates = [
    { path: join(P.preferences, `${bundleId}.plist`), kind: 'Preferences' },
    { path: join(P.caches, bundleId), kind: 'Caches' },
    { path: join(P.logs, bundleId), kind: 'Logs' },
    { path: join(P.appSupport, bundleId), kind: 'Application Support' },
    { path: join(P.containers, bundleId), kind: 'Containers' },
    { path: join(P.savedState, `${bundleId}.savedState`), kind: 'Saved State' },
    { path: join(P.launchAgents, `${bundleId}.plist`), kind: 'LaunchAgent' },
  ];
  // also fuzzy by app name without .app
  const short = appName.replace(/\.app$/i, '');
  candidates.push(
    { path: join(P.appSupport, short), kind: 'Application Support' },
    { path: join(P.caches, short), kind: 'Caches' },
  );

  for (const c of candidates) {
    if (!(await exists(c.path))) continue;
    const size = await getSize(c.path);
    if (size <= 0 && !(await exists(c.path))) continue;
    related.push({ path: c.path, size, kind: c.kind });
  }
  return related;
}

export async function runUninstall(opts: { yes?: boolean; dryRun?: boolean; leftoversOnly?: boolean } = {}): Promise<void> {
  const dryRun = opts.dryRun ?? !opts.yes;
  const apps: AppHit[] = [];

  for (const root of [P.applications, P.userApplications]) {
    if (!(await exists(root))) continue;
    for (const name of await readdir(root)) {
      if (!name.endsWith('.app')) continue;
      const appPath = join(root, name);
      try {
        const s = await stat(appPath);
        if (!s.isDirectory()) continue;
      } catch { continue; }
      const bundleId = await readBundleId(appPath);
      const related = await findRelated(bundleId, name);
      apps.push({ appPath, name, bundleId, related });
    }
  }

  if (opts.leftoversOnly) {
    // reuse leftovers scanner via dynamic import
    const { scanCategory } = await import('../scanners/index.js');
    const items = await scanCategory('leftovers');
    console.log(chalk.bold('\n疑似卸载残留'));
    console.log(chalk.dim('─'.repeat(64)));
    for (const i of items.slice(0, 30)) {
      console.log(`  ${formatSize(i.size).padStart(10)}  ${i.name}`);
      console.log(chalk.dim(`             ${shortPath(i.path)}`));
    }
    console.log(chalk.dim(`\n共 ${items.length} 项。删除请用: macctl clean -c leftovers --risky --dry-run\n`));
    return;
  }

  if (!apps.length) {
    console.log(chalk.yellow('未找到可列出的应用。\n'));
    return;
  }

  const selected = await checkbox({
    message: '选择要卸载的应用（空格选择，回车确认）',
    choices: apps
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => ({
        name: `${a.name}  ${chalk.dim(a.bundleId ?? '')}  关联 ${a.related.length} 项 / ${formatSize(a.related.reduce((s, r) => s + r.size, 0))}`,
        value: a.appPath,
      })),
    pageSize: 15,
  });

  if (!selected.length) {
    console.log(chalk.yellow('未选择应用。\n'));
    return;
  }

  const targets = apps.filter((a) => selected.includes(a.appPath));
  for (const app of targets) {
    console.log(chalk.cyan(`\n${app.name}`));
    console.log(`  App: ${shortPath(app.appPath)}`);
    for (const r of app.related) {
      console.log(`  ${r.kind.padEnd(20)} ${formatSize(r.size).padStart(8)}  ${shortPath(r.path)}`);
    }
  }

  if (dryRun) {
    console.log(chalk.yellow('\nDry-run：未删除。加 --yes 执行。\n'));
    return;
  }

  if (!opts.yes) {
    const ok = await confirm({ message: `确认卸载 ${targets.length} 个应用及其关联文件？`, default: false });
    if (!ok) return;
  }

  let freed = 0;
  for (const app of targets) {
    for (const path of [app.appPath, ...app.related.map((r) => r.path)]) {
      const size = await getSize(path);
      const err = await removePath(path);
      if (!err) freed += size;
      else console.log(chalk.red(`  ✗ ${shortPath(path)}: ${err}`));
    }
  }

  console.log(chalk.green(`\n卸载完成，估算释放 ${formatSize(freed)}\n`));
  await appendHistory({
    at: new Date().toISOString(),
    action: 'uninstall',
    dryRun: false,
    freedBytes: freed,
    items: targets.length,
    note: targets.map((t) => t.name).join(', '),
    arch: getPlatformInfo().arch,
    chip: getPlatformInfo().chip,
  });
  void basename;
}
