import { readFileSync } from 'fs';
import { readdir, stat } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { exists, getSize } from './fs.js';
import { HOME } from './paths.js';
import { listOllamaModels } from './ollama.js';
import type { CleanableItem } from '../types.js';
import { HOME_CACHE_ML_SKIP_FROM_TIERS } from './clean-tiers.js';

/** ~/.cache names that belong to ML weights — never Quick Clean via home-cache. */
export const HOME_CACHE_ML_SKIP = HOME_CACHE_ML_SKIP_FROM_TIERS;

export type MlTarget = {
  /** Selection id: `ollama:name` or absolute path */
  id: string;
  label: string;
  path: string;
  size: number;
};

type MlRootsFile = {
  dirChildren: { prefix: string; roots: string[] }[];
  wholeDirs: { label: string; path: string; minBytes?: number }[];
  huggingfaceHub: string;
  exts: string[];
};

function expandHome(p: string): string {
  if (p.startsWith('~/')) return join(HOME, p.slice(2));
  if (p === '~') return HOME;
  return p;
}

function moduleDirs(): string[] {
  const dirs: string[] = [];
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

function loadMlRoots(): MlRootsFile {
  const candidates: string[] = [];
  for (const dir of moduleDirs()) {
    candidates.push(
      join(dir, 'ml-path-roots.json'),
      join(dir, 'shared', 'ml-path-roots.json'),
      join(dir, '../shared', 'ml-path-roots.json'),
      join(dir, '../../shared', 'ml-path-roots.json'),
    );
  }
  candidates.push(join(process.cwd(), 'shared/ml-path-roots.json'));
  for (const p of candidates) {
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as MlRootsFile;
    } catch {
      // next
    }
  }
  return {
    dirChildren: [],
    wholeDirs: [],
    huggingfaceHub: '~/.cache/huggingface/hub',
    exts: ['.gguf', '.bin', '.safetensors', '.mlx'],
  };
}

async function dirSizeIfExists(path: string, minBytes = 1024 * 1024): Promise<number> {
  if (!(await exists(path))) return 0;
  try {
    const size = await getSize(path);
    return size >= minBytes ? size : 0;
  } catch {
    return 0;
  }
}

/** HuggingFace hub repos: ~/.cache/huggingface/hub/models--org--name */
async function listHuggingFaceHub(hubRel: string): Promise<MlTarget[]> {
  const hub = expandHome(hubRel);
  if (!(await exists(hub))) return [];
  const out: MlTarget[] = [];
  let names: string[] = [];
  try {
    names = await readdir(hub);
  } catch {
    return [];
  }
  for (const name of names) {
    if (!name.startsWith('models--')) continue;
    const path = join(hub, name);
    try {
      const s = await stat(path);
      if (!s.isDirectory()) continue;
    } catch {
      continue;
    }
    const size = await dirSizeIfExists(path, 1024 * 1024);
    if (!size) continue;
    const pretty = name.replace(/^models--/, '').replace(/--/g, '/');
    out.push({
      id: path,
      label: `HuggingFace · ${pretty}`,
      path,
      size,
    });
  }
  return out;
}

async function listUnderRoot(
  root: string,
  labelPrefix: string,
  exts: string[],
): Promise<MlTarget[]> {
  if (!(await exists(root))) return [];
  const out: MlTarget[] = [];
  let names: string[] = [];
  try {
    names = await readdir(root);
  } catch {
    return [];
  }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const path = join(root, name);
    try {
      const s = await stat(path);
      if (s.isDirectory()) {
        const size = await dirSizeIfExists(path, 8 * 1024 * 1024);
        if (!size) continue;
        out.push({ id: path, label: `${labelPrefix} · ${name}`, path, size });
      } else if (s.isFile()) {
        const lower = name.toLowerCase();
        if (!exts.some((e) => lower.endsWith(e))) continue;
        if (s.size < 8 * 1024 * 1024) continue;
        out.push({ id: path, label: `${labelPrefix} · ${name}`, path, size: s.size });
      }
    } catch {
      // skip
    }
  }
  return out;
}

async function wholeDir(path: string, label: string, minBytes = 8 * 1024 * 1024): Promise<MlTarget[]> {
  const size = await dirSizeIfExists(path, minBytes);
  if (!size) return [];
  return [{ id: path, label, path, size }];
}

/**
 * All local LLM / weight stores we know about.
 * Opt-in only (risk: risky) — never Quick Clean.
 */
export async function listAllMlTargets(): Promise<MlTarget[]> {
  const cfg = loadMlRoots();
  const chunks: MlTarget[][] = [];

  const ollama = await listOllamaModels();
  chunks.push(
    ollama
      .filter((m) => m.size >= 1024 * 1024)
      .map((m) => ({
        id: `ollama:${m.name}`,
        label: `Ollama · ${m.name}`,
        path: `ollama:${m.name}`,
        size: m.size,
      })),
  );

  chunks.push(await listHuggingFaceHub(cfg.huggingfaceHub));

  for (const group of cfg.dirChildren) {
    for (const root of group.roots) {
      chunks.push(await listUnderRoot(expandHome(root), group.prefix, cfg.exts));
    }
  }

  for (const w of cfg.wholeDirs) {
    chunks.push(await wholeDir(expandHome(w.path), w.label, w.minBytes ?? 8 * 1024 * 1024));
  }

  const seen = new Set<string>();
  const out: MlTarget[] = [];
  for (const list of chunks) {
    for (const t of list) {
      if (seen.has(t.path)) continue;
      seen.add(t.path);
      out.push(t);
    }
  }
  return out.filter((t) => t.size >= 1024 * 1024).sort((a, b) => b.size - a.size);
}

export async function mlTargetsAsCleanableItems(): Promise<CleanableItem[]> {
  const targets = await listAllMlTargets();
  return targets.map((t) => ({
    path: t.path,
    size: t.size,
    name: t.label,
    isDirectory: !t.path.startsWith('ollama:') && !/\.(gguf|bin|safetensors)$/i.test(t.path),
    risk: 'risky' as const,
    category: 'ml-models' as const,
    rebuildable: true,
    note: '默认不勾选；删后需重新下载模型',
  }));
}
