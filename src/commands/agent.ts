import chalk from 'chalk';
import { defaultCategories, scanAll, summarize } from '../scanners/index.js';
import { getPlatformInfo } from '../platform.js';

/**
 * Agent-facing plan: scan only, never delete.
 * Cursor / Codex / Claude 应先拿 JSON 计划，再经用户审批后调用 clean --yes。
 */
export async function runAgentPlan(opts: { risky?: boolean } = {}): Promise<void> {
  const platform = getPlatformInfo();
  const items = await scanAll({ includeRisky: !!opts.risky, categories: defaultCategories(!!opts.risky) });
  const plan = {
    tool: 'macctl',
    mode: 'plan',
    policy: {
      defaultAction: 'dry-run',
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
      'macctl clean --dry-run',
      'macctl clean --all --yes',
      opts.risky ? 'macctl clean --all --risky --dry-run' : 'macctl scan --risky --json',
    ],
  };
  console.log(JSON.stringify(plan, null, 2));
  console.error(chalk.dim('（stderr）Agent 请勿直接删除；将计划展示给用户确认后再执行 clean --yes'));
}
