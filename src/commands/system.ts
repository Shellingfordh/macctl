import { spawn } from 'child_process';
import chalk from 'chalk';
import { appendHistory } from '../lib/history.js';
import { getPlatformInfo } from '../platform.js';

function run(cmd: string, args: string[], sudo = false): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const bin = sudo ? '/usr/bin/sudo' : cmd;
    const argv = sudo ? [cmd, ...args] : args;
    const p = spawn(bin, argv, { timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ ok: code === 0, out: out.trim() }));
    p.on('error', (e) => resolve({ ok: false, out: e.message }));
  });
}

export async function runSystem(opts: {
  dns?: boolean;
  purgeable?: boolean;
  memory?: boolean;
  quicklook?: boolean;
  spotlight?: boolean;
  dryRun?: boolean;
  yes?: boolean;
}): Promise<void> {
  const tasks: Array<{ name: string; run: () => Promise<{ ok: boolean; out: string }> }> = [];

  if (opts.dns) {
    tasks.push({
      name: 'Flush DNS',
      run: async () => {
        const a = await run('/usr/bin/dscacheutil', ['-flushcache'], true);
        const b = await run('/usr/bin/killall', ['-HUP', 'mDNSResponder'], true);
        return { ok: a.ok || b.ok, out: [a.out, b.out].filter(Boolean).join('\n') || 'DNS cache flush requested' };
      },
    });
  }
  if (opts.purgeable) {
    tasks.push({
      name: 'Free purgeable space',
      run: async () => run('/usr/bin/tmutil', ['thinlocalsnapshots', '/', '10000000000', '4'], true),
    });
  }
  if (opts.memory) {
    tasks.push({
      name: 'Purge inactive memory',
      run: async () => run('/usr/sbin/purge', [], true),
    });
  }
  if (opts.quicklook) {
    tasks.push({
      name: 'Reset Quick Look',
      run: async () => run('/usr/bin/qlmanage', ['-r', 'cache']),
    });
  }
  if (opts.spotlight) {
    tasks.push({
      name: 'Rebuild Spotlight index',
      run: async () => {
        await run('/usr/bin/mdutil', ['-E', '/'], true);
        return { ok: true, out: 'Spotlight reindex requested for /' };
      },
    });
  }

  if (!tasks.length) {
    console.log(chalk.yellow('\n未指定维护任务。可用: --dns --purgeable --memory --quicklook --spotlight\n'));
    return;
  }

  console.log();
  console.log(chalk.bold('系统维护'));
  console.log(chalk.dim('─'.repeat(48)));

  for (const t of tasks) {
    if (opts.dryRun) {
      console.log(chalk.yellow(`○ ${t.name} (dry-run)`));
      continue;
    }
    const r = await t.run();
    console.log(r.ok ? chalk.green(`✓ ${t.name}`) : chalk.red(`✗ ${t.name}`));
    if (r.out) console.log(chalk.dim(`  ${r.out.split('\n')[0]}`));
  }
  console.log();

  await appendHistory({
    at: new Date().toISOString(),
    action: 'system',
    dryRun: !!opts.dryRun,
    note: tasks.map((t) => t.name).join(', '),
    arch: getPlatformInfo().arch,
    chip: getPlatformInfo().chip,
  });
}
