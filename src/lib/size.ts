/** Max fraction digits for human sizes / percents in UI. */
export const METRICS_DECIMALS = 1;

export function roundMetric(n: number, decimals = METRICS_DECIMALS): number {
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** Math.max(0, decimals);
  return Math.round(n * f) / f;
}

export function formatSize(bytes: number, decimals = METRICS_DECIMALS): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  if (i === 0) return `${Math.round(n)} ${units[i]}`;
  return `${roundMetric(n, decimals)} ${units[i]}`;
}

export function formatPercent(n: number, decimals = METRICS_DECIMALS): string {
  return `${roundMetric(n, decimals)}%`;
}
