import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
} from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { spawnSync } from 'child_process';

export const ADBLOCK_SUPPORT = join(
  homedir(),
  'Library',
  'Application Support',
  'com.shellingfordh.macctl',
  'adblock',
);

const DNS_IMPORT = join(
  homedir(),
  'Library',
  'Application Support',
  'com.shellingfordh.macctl',
  'dns-import',
);

const AG_STANDARD_DB = join(
  homedir(),
  'Library/Group Containers/TC3Q7MAJXF.com.adguard.mac/Library/Application Support/com.adguard.mac.adguard/filters/agflm_standard.db',
);

export type AdblockMeta = {
  syncedAt: string;
  source: string;
  total: number;
  cosmetic: number;
  network: number;
  allow: number;
  other: number;
  notes: string[];
};

export type RuleBuckets = {
  all: string[];
  cosmetic: string[];
  network: string[];
  allow: string[];
  other: string[];
};

function ensureDirs() {
  mkdirSync(ADBLOCK_SUPPORT, { recursive: true });
}

export function readMeta(): AdblockMeta | null {
  const p = join(ADBLOCK_SUPPORT, 'meta.json');
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as AdblockMeta;
  } catch {
    return null;
  }
}

/** Split ABP-style text into buckets (cosmetic / network / allow). */
export function splitRules(text: string): RuleBuckets {
  const all: string[] = [];
  const cosmetic: string[] = [];
  const network: string[] = [];
  const allow: string[] = [];
  const other: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    if (s.startsWith('!')) {
      all.push(s);
      continue;
    }
    all.push(s);
    if (s.startsWith('@@')) {
      allow.push(s);
      continue;
    }
    if (s.includes('##') || s.includes('#@#') || s.includes('#?#') || s.includes('#$#') || s.includes('#%#')) {
      cosmetic.push(s);
      continue;
    }
    if (
      s.startsWith('||') ||
      s.startsWith('|http') ||
      s.startsWith('/') ||
      /^(0\.0\.0\.0|127\.0\.0\.1)\s+/i.test(s) ||
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s)
    ) {
      network.push(s);
      continue;
    }
    other.push(s);
  }
  return { all, cosmetic, network, allow, other };
}

function writeBuckets(buckets: RuleBuckets, source: string, notes: string[]): AdblockMeta {
  ensureDirs();
  const header = [
    '! macctl adblock user rules',
    `! synced: ${new Date().toISOString()}`,
    `! source: ${source}`,
    '!',
  ].join('\n');
  writeFileSync(join(ADBLOCK_SUPPORT, 'user-rules.txt'), header + '\n' + buckets.all.join('\n') + '\n');
  writeFileSync(join(ADBLOCK_SUPPORT, 'cosmetic.txt'), buckets.cosmetic.join('\n') + (buckets.cosmetic.length ? '\n' : ''));
  writeFileSync(join(ADBLOCK_SUPPORT, 'network.txt'), buckets.network.join('\n') + (buckets.network.length ? '\n' : ''));
  writeFileSync(join(ADBLOCK_SUPPORT, 'allow.txt'), buckets.allow.join('\n') + (buckets.allow.length ? '\n' : ''));
  writeFileSync(join(ADBLOCK_SUPPORT, 'other.txt'), buckets.other.join('\n') + (buckets.other.length ? '\n' : ''));
  if (!existsSync(join(ADBLOCK_SUPPORT, 'custom-picked.txt'))) {
    writeFileSync(
      join(ADBLOCK_SUPPORT, 'custom-picked.txt'),
      '! Element-picker rules (written by macctl browser helper)\n',
    );
  }
  const meta: AdblockMeta = {
    syncedAt: new Date().toISOString(),
    source,
    total: buckets.all.filter((l) => !l.startsWith('!')).length,
    cosmetic: buckets.cosmetic.length,
    network: buckets.network.length,
    allow: buckets.allow.length,
    other: buckets.other.length,
    notes,
  };
  writeFileSync(join(ADBLOCK_SUPPORT, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  return meta;
}

function readAdGuardUserRulesFromDb(): string | null {
  if (!existsSync(AG_STANDARD_DB)) return null;
  // Prefer full backup if DB was slimmed
  const backup = join(DNS_IMPORT, 'standard-user-rules.txt');
  if (existsSync(backup) && readFileSync(backup, 'utf8').length > 10_000) {
    return readFileSync(backup, 'utf8');
  }
  const r = spawnSync(
    'sqlite3',
    [AG_STANDARD_DB, 'SELECT rules_text FROM rules_list WHERE filter_id=-2147483648;'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) return null;
  const text = (r.stdout || '').trim();
  return text.length > 0 ? text : null;
}

function readChromeAdGuardDnrExtras(): string[] {
  const p = join(
    homedir(),
    'Library/Application Support/Google/Chrome/Default/DNR Extension Rules/bgnkhhnnamicmpeenaelnjfhikgbkllg/rules.json',
  );
  if (!existsSync(p)) return [];
  try {
    const arr = JSON.parse(readFileSync(p, 'utf8')) as Array<{
      action?: { type?: string };
      condition?: { urlFilter?: string };
    }>;
    const out: string[] = [];
    for (const rule of arr) {
      const url = rule.condition?.urlFilter;
      if (!url || rule.action?.type !== 'block') continue;
      // Convert exact URL filter to ABP-ish
      out.push(`||${url.replace(/^https?:\/\//, '')}^$important`);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Sync AdGuard-for-Mac user rules (+ Chrome AdGuard DNR customs) into macctl adblock store.
 * Prefer the pre-slim backup under dns-import when present.
 */
export function syncFromAdGuard(): { meta: AdblockMeta; ok: boolean; error?: string } {
  ensureDirs();
  const notes: string[] = [];
  let text = '';
  let source = '';

  const backup = join(DNS_IMPORT, 'standard-user-rules.txt');
  if (existsSync(backup)) {
    text = readFileSync(backup, 'utf8');
    source = 'adguard-mac-user-rules-backup';
    notes.push(`imported backup ${backup}`);
    // Keep a durable copy beside adblock store
    copyFileSync(backup, join(ADBLOCK_SUPPORT, 'source-adguard-user-rules.txt'));
  } else {
    const live = readAdGuardUserRulesFromDb();
    if (live) {
      text = live;
      source = 'adguard-mac-filters-db';
      notes.push(`imported live DB ${AG_STANDARD_DB}`);
    }
  }

  if (!text.trim()) {
    return {
      ok: false,
      error: 'No AdGuard user rules found (backup or DB empty)',
      meta: {
        syncedAt: new Date().toISOString(),
        source: 'none',
        total: 0,
        cosmetic: 0,
        network: 0,
        allow: 0,
        other: 0,
        notes: ['missing rules'],
      },
    };
  }

  const dnr = readChromeAdGuardDnrExtras();
  if (dnr.length) {
    text += '\n! --- Chrome AdGuard DNR customs ---\n' + dnr.join('\n') + '\n';
    notes.push(`merged ${dnr.length} Chrome AdGuard DNR customs`);
  }

  // Also fold slim allowlist if backup was network-heavy
  const slim = join(DNS_IMPORT, 'standard-user-rules-slim.txt');
  if (existsSync(slim)) {
    notes.push('slim allowlist kept as reference (allow.txt includes @@ from full dump)');
  }

  const buckets = splitRules(text);
  const meta = writeBuckets(buckets, source, notes);
  return { ok: true, meta };
}

export function appendPickedRule(rule: string): void {
  ensureDirs();
  const p = join(ADBLOCK_SUPPORT, 'custom-picked.txt');
  const line = rule.trim();
  if (!line) return;
  const prev = existsSync(p) ? readFileSync(p, 'utf8') : '';
  if (prev.split(/\r?\n/).some((l) => l.trim() === line)) return;
  writeFileSync(p, prev.replace(/\s*$/, '') + '\n' + line + '\n');
  // Also append into user-rules working set
  const ur = join(ADBLOCK_SUPPORT, 'user-rules.txt');
  if (existsSync(ur)) {
    writeFileSync(ur, readFileSync(ur, 'utf8').replace(/\s*$/, '') + '\n' + line + '\n');
  }
}
