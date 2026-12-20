import { spawnSync } from 'child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  readdirSync,
} from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { createHash } from 'crypto';

export const DNS_SUPPORT = join(
  homedir(),
  'Library',
  'Application Support',
  'com.shellingfordh.macctl',
  'dns-block',
);

const IMPORT_DIR = join(
  homedir(),
  'Library',
  'Application Support',
  'com.shellingfordh.macctl',
  'dns-import',
);

const HOSTS_BEGIN = '# BEGIN macctl-dns-block';
const HOSTS_END = '# END macctl-dns-block';

/** Default remote lists (AdGuard DNS + CHN anti-AD). */
export const DEFAULT_SOURCES: { id: string; name: string; url: string; enabled: boolean }[] = [
  {
    id: 'adguard-dns-1',
    name: 'AdGuard DNS filter',
    url: 'https://filters.adtidy.org/dns/filter_1.txt',
    enabled: true,
  },
  {
    id: 'anti-ad-chn',
    name: 'CHN: anti-AD',
    url: 'https://filters.adtidy.org/dns/filter_21.txt',
    enabled: true,
  },
];

export type DnsState = {
  enabled: boolean;
  domainCount: number;
  updatedAt: string | null;
  sources: typeof DEFAULT_SOURCES;
};

function ensureDirs() {
  mkdirSync(join(DNS_SUPPORT, 'cache'), { recursive: true });
  mkdirSync(DNS_SUPPORT, { recursive: true });
  const allow = join(DNS_SUPPORT, 'allow.txt');
  const custom = join(DNS_SUPPORT, 'custom-block.txt');
  if (!existsSync(allow)) writeFileSync(allow, '# macctl DNS allowlist (one domain per line)\n');
  if (!existsSync(custom)) writeFileSync(custom, '# macctl DNS custom block (one domain per line)\n');
  const srcPath = join(DNS_SUPPORT, 'sources.json');
  if (!existsSync(srcPath)) {
    writeFileSync(srcPath, JSON.stringify(DEFAULT_SOURCES, null, 2) + '\n');
  }
}

export function readState(): DnsState {
  ensureDirs();
  const path = join(DNS_SUPPORT, 'state.json');
  let enabled = false;
  let domainCount = 0;
  let updatedAt: string | null = null;
  if (existsSync(path)) {
    try {
      const j = JSON.parse(readFileSync(path, 'utf8')) as Partial<DnsState>;
      enabled = !!j.enabled;
      domainCount = Number(j.domainCount) || 0;
      updatedAt = j.updatedAt ?? null;
    } catch {
      /* ignore */
    }
  }
  let sources = DEFAULT_SOURCES;
  try {
    sources = JSON.parse(readFileSync(join(DNS_SUPPORT, 'sources.json'), 'utf8'));
  } catch {
    /* ignore */
  }
  return { enabled, domainCount, updatedAt, sources };
}

function writeState(partial: Partial<DnsState>) {
  const cur = readState();
  const next = { ...cur, ...partial };
  writeFileSync(
    join(DNS_SUPPORT, 'state.json'),
    JSON.stringify(
      {
        enabled: next.enabled,
        domainCount: next.domainCount,
        updatedAt: next.updatedAt,
      },
      null,
      2,
    ) + '\n',
  );
}

/** Import domains previously exported from AdGuard (if present). */
export function seedFromAdGuardImport(): { block: number; allow: number } {
  ensureDirs();
  let block = 0;
  let allow = 0;
  const blockSrc = join(IMPORT_DIR, 'domains-from-dns-filter-1.txt');
  const userBlock = join(IMPORT_DIR, 'domains-from-user-rules.txt');
  const userAllow = join(IMPORT_DIR, 'allow-from-user-rules.txt');
  const filterAllow = join(IMPORT_DIR, 'allow-from-dns-filter-1.txt');

  const cacheAg = join(DNS_SUPPORT, 'cache', 'import-adguard-dns.txt');
  const cacheUser = join(DNS_SUPPORT, 'cache', 'import-user-block.txt');
  if (existsSync(blockSrc) && !existsSync(cacheAg)) {
    copyFileSync(blockSrc, cacheAg);
    block += countLines(cacheAg);
  }
  if (existsSync(userBlock) && !existsSync(cacheUser)) {
    copyFileSync(userBlock, cacheUser);
    block += countLines(cacheUser);
  }

  const allowPath = join(DNS_SUPPORT, 'allow.txt');
  const existing = new Set(parseDomainFile(allowPath));
  for (const f of [userAllow, filterAllow]) {
    if (!existsSync(f)) continue;
    for (const d of parseDomainFile(f)) {
      if (!existing.has(d)) {
        existing.add(d);
        allow += 1;
      }
    }
  }
  if (allow > 0) {
    writeFileSync(
      allowPath,
      '# macctl DNS allowlist (one domain per line)\n' + [...existing].sort().join('\n') + '\n',
    );
  }
  return { block, allow };
}

function countLines(path: string): number {
  return readFileSync(path, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).length;
}

export function parseDomainFile(path: string): string[] {
  if (!existsSync(path)) return [];
  return parseDomainsFromText(readFileSync(path, 'utf8'));
}

export function parseDomainsFromText(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    let s = line.trim();
    if (!s || s.startsWith('!') || s.startsWith('#')) continue;
    if (s.startsWith('@@')) continue;
    if (s.includes('##') || s.includes('#@#') || s.includes('#?#')) continue;

    let m = s.match(/^(?:0\.0\.0\.0|127\.0\.0\.1)\s+(\S+)/i);
    if (m) {
      addDomain(out, m[1]);
      continue;
    }
    m = s.match(/^\|\|([a-z0-9.-]+)\^/i);
    if (m) {
      addDomain(out, m[1]);
      continue;
    }
    if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s)) {
      addDomain(out, s);
    }
  }
  return [...out];
}

export function parseAllowFromText(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('!') || s.startsWith('#')) continue;
    if (s.startsWith('@@')) {
      const m = s.match(/\|\|([a-z0-9.-]+)\^?/i);
      if (m) addDomain(out, m[1]);
      continue;
    }
    if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s)) addDomain(out, s);
  }
  return [...out];
}

function addDomain(set: Set<string>, raw: string) {
  const d = raw.toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!d || d === 'localhost' || d.includes('/') || d.includes(' ')) return;
  if (!d.includes('.')) return;
  set.add(d);
}

export async function refreshRemoteSources(): Promise<{ ok: string[]; failed: string[] }> {
  ensureDirs();
  const state = readState();
  const ok: string[] = [];
  const failed: string[] = [];
  for (const src of state.sources.filter((s) => s.enabled)) {
    try {
      const res = await fetch(src.url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const domains = parseDomainsFromText(text);
      writeFileSync(join(DNS_SUPPORT, 'cache', `${src.id}.txt`), domains.sort().join('\n') + '\n');
      ok.push(`${src.id} (${domains.length})`);
    } catch (e) {
      failed.push(`${src.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { ok, failed };
}

export function buildMergedHosts(): { domains: string[]; hostsBody: string; hash: string } {
  ensureDirs();
  const block = new Set<string>();
  const cacheDir = join(DNS_SUPPORT, 'cache');
  if (existsSync(cacheDir)) {
    for (const name of readdirSync(cacheDir)) {
      if (!name.endsWith('.txt')) continue;
      for (const d of parseDomainFile(join(cacheDir, name))) block.add(d);
    }
  }
  for (const d of parseDomainFile(join(DNS_SUPPORT, 'custom-block.txt'))) block.add(d);

  const allow = new Set(parseDomainFile(join(DNS_SUPPORT, 'allow.txt')));
  // also pull allow from import slim if present
  const slim = join(IMPORT_DIR, 'standard-user-rules-slim.txt');
  if (existsSync(slim)) {
    for (const d of parseAllowFromText(readFileSync(slim, 'utf8'))) allow.add(d);
  }

  for (const a of allow) {
    block.delete(a);
    // also drop subdomains of allow? keep simple: exact match only
  }

  const domains = [...block].sort();
  const hostsBody = domains.map((d) => `0.0.0.0 ${d}`).join('\n');
  const hash = createHash('sha256').update(hostsBody).digest('hex').slice(0, 16);
  writeFileSync(join(DNS_SUPPORT, 'merged-hosts.txt'), `${HOSTS_BEGIN}\n${hostsBody}\n${HOSTS_END}\n`);
  writeFileSync(join(DNS_SUPPORT, 'merged-domains.txt'), domains.join('\n') + '\n');
  return { domains, hostsBody, hash };
}

/** Apply or remove macctl block section in /etc/hosts (one admin prompt). */
export function applyHosts(enable: boolean): string | null {
  ensureDirs();
  const mergedPath = join(DNS_SUPPORT, 'merged-hosts.txt');
  if (enable) {
    if (!existsSync(mergedPath)) buildMergedHosts();
  }

  const scriptPath = join(DNS_SUPPORT, 'apply-hosts.sh');
  const qMerged = mergedPath.replace(/'/g, `'\\''`);
  const script = enable
    ? `#!/bin/bash
set -euo pipefail
HOSTS=/etc/hosts
TMP=$(mktemp)
# strip previous macctl section
awk '
  BEGIN{skip=0}
  /^# BEGIN macctl-dns-block$/{skip=1; next}
  /^# END macctl-dns-block$/{skip=0; next}
  skip==0{print}
' "$HOSTS" > "$TMP"
# ensure trailing newline
[ -s "$TMP" ] && [ "$(tail -c1 "$TMP" | wc -l)" -eq 0 ] || echo >> "$TMP"
echo >> "$TMP"
cat '${qMerged}' >> "$TMP"
# atomic replace
cat "$TMP" > "$HOSTS"
rm -f "$TMP"
dscacheutil -flushcache 2>/dev/null || true
killall -HUP mDNSResponder 2>/dev/null || true
exit 0
`
    : `#!/bin/bash
set -euo pipefail
HOSTS=/etc/hosts
TMP=$(mktemp)
awk '
  BEGIN{skip=0}
  /^# BEGIN macctl-dns-block$/{skip=1; next}
  /^# END macctl-dns-block$/{skip=0; next}
  skip==0{print}
' "$HOSTS" > "$TMP"
cat "$TMP" > "$HOSTS"
rm -f "$TMP"
dscacheutil -flushcache 2>/dev/null || true
killall -HUP mDNSResponder 2>/dev/null || true
exit 0
`;

  writeFileSync(scriptPath, script, { mode: 0o755 });
  const escaped = scriptPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const apple = `do shell script "/bin/bash " & quoted form of "${escaped}" with administrator privileges`;
  const r = spawnSync('osascript', ['-e', apple], { encoding: 'utf8', timeout: 300_000 });
  if (r.status !== 0) {
    return (r.stderr || r.stdout || 'hosts apply failed').trim() || 'hosts apply failed';
  }

  if (enable) {
    const { domains } = buildMergedHosts();
    writeState({ enabled: true, domainCount: domains.length, updatedAt: new Date().toISOString() });
  } else {
    writeState({ enabled: false, updatedAt: new Date().toISOString() });
  }
  return null;
}

export function hostsSectionActive(): boolean {
  try {
    const hosts = readFileSync('/etc/hosts', 'utf8');
    return hosts.includes(HOSTS_BEGIN);
  } catch {
    return false;
  }
}
