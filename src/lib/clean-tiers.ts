import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import type { CategoryId } from '../types.js';

export type CleanTiersFile = {
  quick: CategoryId[];
  moderate: CategoryId[];
  risky: CategoryId[];
  riskyOrder: string[];
  /** Shown in Clean… but never pre-checked (user must opt in). */
  optIn: CategoryId[];
  homeCacheMlSkip: string[];
};

const FALLBACK: CleanTiersFile = {
  quick: [
    'trash', 'temp', 'browser', 'user-cache', 'home-cache', 'user-logs',
    'homebrew', 'launch-orphans', 'rebuildable', 'apps', 'purgeable',
  ],
  moderate: [
    'finder', 'dev', 'mail-backups', 'app-support-orphans', 'container-orphans',
    'group-container-orphans', 'root-orphans',
  ],
  risky: [
    'installer', 'leftovers', 'docker', 'large-files', 'ios-backups',
    'mail-attachments', 'document-versions', 'duplicates', 'ml-models',
  ],
  riskyOrder: [
    'duplicates', 'large-files', 'installer', 'ios-backups', 'ml-models',
    'leftovers', 'mail-attachments', 'document-versions',
  ],
  optIn: ['finder', 'root-orphans'],
  homeCacheMlSkip: [
    'huggingface', 'torch', 'mlx', 'llama.cpp', 'llama-cpp', 'gpt4all',
    'lm-studio', 'lmstudio', 'whisper', 'huggingface_hub', 'transformers', 'diffusers',
  ],
};

function moduleDirs(): string[] {
  const dirs: string[] = [];
  // esbuild CJS empties import.meta.url — prefer argv / __dirname when present
  if (process.argv[1]) dirs.push(dirname(process.argv[1]));
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = (globalThis as any).__dirname as string | undefined;
    if (d) dirs.push(d);
  } catch {
    // ignore
  }
  try {
    const u = import.meta.url;
    if (u) dirs.push(dirname(fileURLToPath(u)));
  } catch {
    // ignore
  }
  dirs.push(process.cwd());
  return [...new Set(dirs.filter(Boolean))];
}

function loadTiers(): CleanTiersFile {
  const candidates: string[] = [];
  for (const dir of moduleDirs()) {
    candidates.push(
      join(dir, 'clean-tiers.json'),
      join(dir, 'shared', 'clean-tiers.json'),
      join(dir, '../shared', 'clean-tiers.json'),
      join(dir, '../../shared', 'clean-tiers.json'),
    );
  }
  candidates.push(join(process.cwd(), 'shared/clean-tiers.json'));
  for (const p of candidates) {
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as CleanTiersFile;
    } catch {
      // try next
    }
  }
  return FALLBACK;
}

const tiers = loadTiers();

export const QUICK_CATEGORIES: CategoryId[] = tiers.quick;
export const MODERATE_CATEGORIES: CategoryId[] = tiers.moderate;
export const RISKY_CATEGORIES: CategoryId[] = tiers.risky;
export const RISKY_ORDER: string[] = tiers.riskyOrder;
export const OPT_IN_CATEGORIES: Set<CategoryId> = new Set(tiers.optIn ?? FALLBACK.optIn);
export const HOME_CACHE_ML_SKIP_FROM_TIERS: Set<string> = new Set(
  tiers.homeCacheMlSkip.map((s) => s.toLowerCase()),
);

/** Default checkbox state in Clean… — risky + optIn stay unchecked. */
export function isCleanDefaultSelected(id: CategoryId, risk: string): boolean {
  return risk !== 'risky' && !OPT_IN_CATEGORIES.has(id);
}

export function defaultCategories(includeRisky = false): CategoryId[] {
  return includeRisky
    ? [...QUICK_CATEGORIES, ...MODERATE_CATEGORIES, ...RISKY_CATEGORIES]
    : [...QUICK_CATEGORIES, ...MODERATE_CATEGORIES];
}
