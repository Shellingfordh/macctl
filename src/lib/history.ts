import { appendFile, mkdir, readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import { HOME } from './paths.js';
import { exists } from './fs.js';

const DIR = join(HOME, '.macctl');
const FILE = join(DIR, 'history.jsonl');

export interface HistoryEntry {
  at: string;
  action: string;
  dryRun: boolean;
  categories?: string[];
  freedBytes?: number;
  items?: number;
  note?: string;
  arch?: string;
  chip?: string;
}

export async function appendHistory(entry: HistoryEntry): Promise<void> {
  await mkdir(DIR, { recursive: true });
  await appendFile(FILE, JSON.stringify(entry) + '\n', 'utf8');
}

export async function readHistory(limit = 50): Promise<HistoryEntry[]> {
  if (!(await exists(FILE))) return [];
  const text = await readFile(FILE, 'utf8');
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try { return JSON.parse(line) as HistoryEntry; } catch { return null; }
    })
    .filter((x): x is HistoryEntry => !!x)
    .slice(-limit)
    .reverse();
}

export async function clearHistory(): Promise<void> {
  await mkdir(DIR, { recursive: true });
  await writeFile(FILE, '', 'utf8');
}

export function historyPath(): string {
  return FILE;
}
