import chalk from 'chalk';
import ora from 'ora';
import {
  applyHosts,
  buildMergedHosts,
  hostsSectionActive,
  readState,
  refreshRemoteSources,
  seedFromAdGuardImport,
  DNS_SUPPORT,
} from '../lib/dns-block.js';

export async function runDnsBlock(opts: {
  status?: boolean;
  sync?: boolean;
  on?: boolean;
  off?: boolean;
  seed?: boolean;
  json?: boolean;
}) {
  if (opts.seed || opts.sync || opts.on) {
    const seeded = seedFromAdGuardImport();
    if (!opts.json) {
      console.log(
        chalk.dim(
          `seed AdGuard import: block files +${seeded.block} lines, allow +${seeded.allow}`,
        ),
      );
    }
  }

  if (opts.sync || opts.on) {
    const spin = opts.json ? null : ora({ text: 'Downloading DNS filter lists…', discardStdin: false }).start();
    const { ok, failed } = await refreshRemoteSources();
    spin?.stop();
    if (!opts.json) {
      for (const s of ok) console.log(chalk.green(`  ✓ ${s}`));
      for (const s of failed) console.log(chalk.yellow(`  ! ${s}`));
    }
  }

  if (opts.status || (!opts.on && !opts.off && !opts.sync && !opts.seed)) {
    const st = readState();
    const active = hostsSectionActive();
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            ...st,
            hostsActive: active,
            supportDir: DNS_SUPPORT,
          },
          null,
          2,
        ),
      );
      return;
    }
    console.log();
    console.log(chalk.bold('macctl DNS block'));
    console.log(chalk.dim('─'.repeat(48)));
    console.log(`Enabled:  ${st.enabled || active ? chalk.green('yes') : chalk.dim('no')}`);
    console.log(`Hosts:    ${active ? chalk.green('section present') : chalk.dim('not applied')}`);
    console.log(`Domains:  ${st.domainCount || '—'}`);
    console.log(`Updated:  ${st.updatedAt || '—'}`);
    console.log(`Dir:      ${DNS_SUPPORT}`);
    console.log();
    console.log(chalk.dim('Sources:'));
    for (const s of st.sources) {
      console.log(`  ${s.enabled ? '●' : '○'} ${s.name}`);
    }
    console.log();
    return;
  }

  if (opts.off) {
    const err = applyHosts(false);
    if (err) {
      console.error(chalk.red(err));
      process.exitCode = 1;
      return;
    }
    console.log(chalk.green('DNS block removed from /etc/hosts'));
    return;
  }

  if (opts.on || opts.sync) {
    const { domains } = buildMergedHosts();
    if (!opts.json) console.log(chalk.dim(`Merged ${domains.length} domains → ${DNS_SUPPORT}/merged-hosts.txt`));
    if (opts.on) {
      const err = applyHosts(true);
      if (err) {
        console.error(chalk.red(err));
        process.exitCode = 1;
        return;
      }
      console.log(chalk.green(`DNS block ON — ${domains.length} domains in /etc/hosts (one admin prompt)`));
    } else {
      console.log(chalk.green('Lists refreshed (not applied). Use: macctl dns-block --on'));
    }
  }
}
