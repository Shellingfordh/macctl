import { stat } from 'fs/promises';
import type { CategoryId, CleanableItem, Risk } from '../types.js';
import { exists, getSize } from './fs.js';

export async function named(
  entries: Array<{ name: string; path: string; category: CategoryId; risk: Risk; rebuildable?: boolean; note?: string }>,
): Promise<CleanableItem[]> {
  const out: CleanableItem[] = [];
  for (const e of entries) {
    if (!(await exists(e.path))) continue;
    try {
      const size = await getSize(e.path);
      if (size <= 0) continue;
      const s = await stat(e.path);
      out.push({
        path: e.path,
        size,
        name: e.name,
        isDirectory: s.isDirectory(),
        risk: e.risk,
        category: e.category,
        rebuildable: e.rebuildable,
        note: e.note,
        modifiedAt: s.mtime,
      });
    } catch {
      // skip
    }
  }
  return out;
}
