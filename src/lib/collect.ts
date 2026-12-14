import { stat } from 'fs/promises';
import type { CategoryId, CleanableItem, Risk } from '../types.js';
import { exists, getSize, mapPool } from './fs.js';

export async function named(
  entries: Array<{ name: string; path: string; category: CategoryId; risk: Risk; rebuildable?: boolean; emptyOnly?: boolean; note?: string }>,
): Promise<CleanableItem[]> {
  const rows = await mapPool(entries, 8, async (e) => {
    if (!(await exists(e.path))) return null;
    try {
      const [size, s] = await Promise.all([getSize(e.path), stat(e.path)]);
      if (size <= 0) return null;
      return {
        path: e.path,
        size,
        name: e.name,
        isDirectory: s.isDirectory(),
        risk: e.risk,
        category: e.category,
        rebuildable: e.rebuildable,
        emptyOnly: e.emptyOnly,
        note: e.note,
        modifiedAt: s.mtime,
      } satisfies CleanableItem;
    } catch {
      return null;
    }
  });
  return rows.filter((x): x is CleanableItem => x !== null);
}
