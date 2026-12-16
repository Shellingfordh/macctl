import { readdir, stat } from 'fs/promises';
import { join } from 'path';
import { exists, getSize } from './fs.js';
import { HOME } from './paths.js';
import { listOllamaModels } from './ollama.js';
import type { CleanableItem } from '../types.js';

/** ~/.cache names that belong to ML weights — never Quick Clean via home-cache. */
export const HOME_CACHE_ML_SKIP = new Set([
  'huggingface',
  'torch',
  'mlx',
  'llama.cpp',
  'llama-cpp',
  'gpt4all',
  'lm-studio',
  'lmstudio',
  'whisper',
  'huggingface_hub',
  'transformers',
]);

export type MlTarget = {
  /** Selection id: `ollama:name` or absolute path */
  id: string;
  label: string;
  path: string;
  size: number;
};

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
async function listHuggingFaceHub(): Promise<MlTarget[]> {
  const hub = join(HOME, '.cache', 'huggingface', 'hub');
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

/** Flat model files / folders under known vendor roots. */
async function listUnderRoot(
  root: string,
  labelPrefix: string,
  opts?: { exts?: string[]; maxDepth?: number },
): Promise<MlTarget[]> {
  if (!(await exists(root))) return [];
  const exts = opts?.exts ?? ['.gguf', '.bin', '.safetensors', '.mlx'];
  const out: MlTarget[] = [];

  // Prefer listing immediate children (common for LM Studio / GPT4All model dirs)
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
  const chunks: MlTarget[][] = [];

  // Ollama — per model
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

  chunks.push(await listHuggingFaceHub());

  // Aggregate HF caches that aren’t per-repo (datasets / xet)
  chunks.push(await wholeDir(join(HOME, '.cache', 'huggingface', 'xet'), 'HuggingFace · xet cache'));
  chunks.push(await wholeDir(join(HOME, '.cache', 'huggingface', 'datasets'), 'HuggingFace · datasets'));

  // LM Studio
  for (const root of [
    join(HOME, '.lmstudio', 'models'),
    join(HOME, '.cache', 'lm-studio', 'models'),
    join(HOME, 'Library', 'Application Support', 'LM Studio', 'models'),
    join(HOME, 'Library', 'Application Support', 'LM Studio', '.internal', 'models'),
  ]) {
    chunks.push(await listUnderRoot(root, 'LM Studio'));
  }

  // GPT4All
  for (const root of [
    join(HOME, 'Library', 'Application Support', 'nomic.ai', 'GPT4All'),
    join(HOME, '.local', 'share', 'nomic.ai', 'GPT4All'),
    join(HOME, 'Library', 'Application Support', 'GPT4All'),
  ]) {
    chunks.push(await listUnderRoot(root, 'GPT4All'));
  }

  // llama.cpp / MLX / whisper / torch hub
  chunks.push(await wholeDir(join(HOME, '.cache', 'llama.cpp'), 'llama.cpp · cache'));
  chunks.push(await wholeDir(join(HOME, '.cache', 'llama-cpp'), 'llama.cpp · cache'));
  chunks.push(await listUnderRoot(join(HOME, '.cache', 'mlx'), 'MLX'));
  chunks.push(await wholeDir(join(HOME, '.cache', 'whisper'), 'Whisper · cache'));
  chunks.push(await wholeDir(join(HOME, '.cache', 'torch', 'hub'), 'PyTorch · hub'));

  // Jan / LocalAI / Open WebUI
  chunks.push(await listUnderRoot(join(HOME, 'Library', 'Application Support', 'Jan', 'data', 'models'), 'Jan'));
  chunks.push(await listUnderRoot(join(HOME, '.jan', 'models'), 'Jan'));
  chunks.push(await listUnderRoot(join(HOME, '.local', 'share', 'localai', 'models'), 'LocalAI'));
  chunks.push(await wholeDir(join(HOME, '.open-webui'), 'Open WebUI · data', 32 * 1024 * 1024));

  // Dedupe by path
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
