import { readdir, readFile, rm, stat } from 'fs/promises';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { exists } from './fs.js';
import { P } from './paths.js';

export type OllamaModel = {
  /** e.g. phi4-mini:latest */
  name: string;
  /** Absolute path to manifest file */
  manifestPath: string;
  size: number;
  digests: string[];
};

function blobPath(digest: string): string {
  // digest like sha256:abcd… → blobs/sha256-abcd…
  const id = digest.replace('sha256:', 'sha256-');
  return join(P.ollamaModels, 'blobs', id);
}

function digestsFromManifest(json: unknown): string[] {
  const out = new Set<string>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const x of node) walk(x);
      return;
    }
    const o = node as Record<string, unknown>;
    if (typeof o.digest === 'string' && o.digest.startsWith('sha256:')) out.add(o.digest);
    for (const v of Object.values(o)) walk(v);
  };
  walk(json);
  return [...out];
}

/** List local Ollama models from manifests (works even if `ollama serve` is down). */
export async function listOllamaModels(): Promise<OllamaModel[]> {
  const library = join(P.ollamaModels, 'manifests', 'registry.ollama.ai', 'library');
  if (!(await exists(library))) return [];
  const models: OllamaModel[] = [];
  let modelDirs: string[] = [];
  try {
    modelDirs = await readdir(library);
  } catch {
    return [];
  }
  for (const model of modelDirs) {
    const modelRoot = join(library, model);
    let tags: string[] = [];
    try {
      tags = await readdir(modelRoot);
    } catch {
      continue;
    }
    for (const tag of tags) {
      const manifestPath = join(modelRoot, tag);
      try {
        const st = await stat(manifestPath);
        if (!st.isFile()) continue;
        const raw = await readFile(manifestPath, 'utf8');
        const json = JSON.parse(raw) as unknown;
        const digests = digestsFromManifest(json);
        let size = 0;
        for (const d of digests) {
          try {
            size += (await stat(blobPath(d))).size;
          } catch {
            // missing blob
          }
        }
        models.push({
          name: `${model}:${tag}`,
          manifestPath,
          size,
          digests,
        });
      } catch {
        // skip bad manifest
      }
    }
  }
  return models.sort((a, b) => b.size - a.size);
}

/** Collect digests still referenced by remaining manifests. */
async function allReferencedDigests(exceptManifest?: string): Promise<Set<string>> {
  const refs = new Set<string>();
  const models = await listOllamaModels();
  for (const m of models) {
    if (exceptManifest && m.manifestPath === exceptManifest) continue;
    for (const d of m.digests) refs.add(d);
  }
  return refs;
}

/**
 * Remove one model. Prefer `ollama rm` when the daemon is up; otherwise delete
 * manifest + unreferenced blobs under ~/.ollama/models.
 */
export async function removeOllamaModel(name: string): Promise<string | null> {
  const models = await listOllamaModels();
  const hit = models.find((m) => m.name === name);
  if (!hit) return `unknown model: ${name}`;

  const cli = spawnSync('ollama', ['rm', name], { encoding: 'utf8', timeout: 60_000 });
  if (cli.status === 0) return null;

  // Offline / daemon down — file-level delete
  try {
    const keep = await allReferencedDigests(hit.manifestPath);
    await rm(hit.manifestPath, { force: true });
    for (const d of hit.digests) {
      if (keep.has(d)) continue;
      try {
        await rm(blobPath(d), { force: true });
      } catch {
        // skip
      }
    }
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
