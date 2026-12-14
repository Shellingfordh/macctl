import chalk from 'chalk';
import { defaultCategories, scanAll, summarize } from '../scanners/index.js';
import { getPlatformInfo } from '../platform.js';
import { t } from '../lib/i18n.js';

/**
 * Agent-facing plan: scan only, never delete.
 */
export async function runAgentPlan(opts: { risky?: boolean } = {}): Promise<void> {
  const platform = getPlatformInfo();
  const items = await scanAll({ includeRisky: !!opts.risky, categories: defaultCategories(!!opts.risky) });
  const plan = {
    tool: 'macctl',
    mode: 'plan',
    policy: {
      defaultAction: 'scan-select-confirm',
      requireApprovalFor: ['risky', 'leftovers', 'ios-backups', 'docker', 'uninstall'],
      neverAutoDelete: ['Docker volumes', 'Ollama models', 'iOS backups', 'Mail attachments'],
    },
    platform: {
      arch: platform.arch,
      chip: platform.chip,
      chipName: platform.chipName,
      version: platform.version,
      supported: platform.supported,
    },
    summary: summarize(items),
    totalBytes: items.reduce((s, i) => s + i.size, 0),
    totalItems: items.length,
    suggestedCommands: [
      'macctl scan --json',
      'macctl clean -a -y',
      opts.risky ? 'macctl clean -r -a -y' : 'macctl scan -r --json',
    ],
  };
  console.log(JSON.stringify(plan, null, 2));
  console.error(chalk.dim(t('agent.stderr')));
}
