import chalk from 'chalk';
import {
  ADBLOCK_SUPPORT,
  readMeta,
  syncFromAdGuard,
} from '../lib/adblock-rules.js';

export async function runAdblock(opts: {
  status?: boolean;
  sync?: boolean;
  json?: boolean;
}) {
  if (opts.sync) {
    const r = syncFromAdGuard();
    if (opts.json) {
      console.log(JSON.stringify(r, null, 2));
      if (!r.ok) process.exitCode = 1;
      return;
    }
    if (!r.ok) {
      console.error(chalk.red(r.error || 'sync failed'));
      process.exitCode = 1;
      return;
    }
    const m = r.meta;
    console.log(chalk.green('AdBlock rules synced into macctl'));
    console.log(chalk.dim(`  dir:      ${ADBLOCK_SUPPORT}`));
    console.log(`  source:   ${m.source}`);
    console.log(`  total:    ${m.total}`);
    console.log(`  cosmetic: ${m.cosmetic}`);
    console.log(`  network:  ${m.network}`);
    console.log(`  allow:    ${m.allow}`);
    console.log(`  other:    ${m.other}`);
    for (const n of m.notes) console.log(chalk.dim(`  · ${n}`));
    console.log();
    console.log(chalk.dim('Element picker (框选拦截) needs a browser helper next — rules store is ready.'));
    return;
  }

  const m = readMeta();
  if (opts.json) {
    console.log(JSON.stringify({ supportDir: ADBLOCK_SUPPORT, meta: m }, null, 2));
    return;
  }
  console.log();
  console.log(chalk.bold('macctl adblock'));
  console.log(chalk.dim('─'.repeat(48)));
  console.log(`Dir: ${ADBLOCK_SUPPORT}`);
  if (!m) {
    console.log(chalk.yellow('Not synced yet. Run: macctl adblock --sync'));
  } else {
    console.log(`Synced:   ${m.syncedAt}`);
    console.log(`Source:   ${m.source}`);
    console.log(`Total:    ${m.total}`);
    console.log(`Cosmetic: ${m.cosmetic}`);
    console.log(`Network:  ${m.network}`);
    console.log(`Allow:    ${m.allow}`);
  }
  console.log();
}
