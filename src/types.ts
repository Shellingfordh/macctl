export type Risk = 'safe' | 'moderate' | 'risky';

export type CategoryId =
  | 'trash'
  | 'temp'
  | 'user-cache'
  | 'user-logs'
  | 'browser'
  | 'dev'
  | 'apps'
  | 'finder'
  | 'installer'
  | 'leftovers'
  | 'homebrew'
  | 'docker'
  | 'large-files'
  | 'ios-backups'
  | 'mail-attachments'
  | 'document-versions'
  | 'duplicates'
  | 'launch-orphans'
  | 'app-support-orphans'
  | 'container-orphans'
  | 'group-container-orphans'
  | 'root-orphans'
  | 'home-cache'
  | 'mail-backups'
  | 'rebuildable'
  | 'ml-models'
  | 'purgeable';

export interface CategoryMeta {
  id: CategoryId;
  /** Stable English key used for grouping / i18n lookup */
  group: string;
  risk: Risk;
}

export interface CleanableItem {
  path: string;
  size: number;
  name: string;
  isDirectory: boolean;
  risk: Risk;
  category: CategoryId;
  rebuildable?: boolean;
  /** Clear children only; keep the directory (e.g. ~/Library/Logs). */
  emptyOnly?: boolean;
  note?: string;
  modifiedAt?: Date;
}

/** Canonical category registry (display strings come from i18n). */
export const CATEGORIES: Record<CategoryId, CategoryMeta> = {
  trash: { id: 'trash', group: 'System junk', risk: 'safe' },
  temp: { id: 'temp', group: 'System junk', risk: 'safe' },
  'user-cache': { id: 'user-cache', group: 'System junk', risk: 'moderate' },
  'user-logs': { id: 'user-logs', group: 'System junk', risk: 'moderate' },
  browser: { id: 'browser', group: 'Browser', risk: 'safe' },
  dev: { id: 'dev', group: 'Development', risk: 'moderate' },
  apps: { id: 'apps', group: 'Apps', risk: 'moderate' },
  finder: { id: 'finder', group: 'System junk', risk: 'safe' },
  installer: { id: 'installer', group: 'Storage', risk: 'risky' },
  leftovers: { id: 'leftovers', group: 'Apps', risk: 'risky' },
  homebrew: { id: 'homebrew', group: 'Development', risk: 'moderate' },
  docker: { id: 'docker', group: 'Development', risk: 'risky' },
  'large-files': { id: 'large-files', group: 'Storage', risk: 'risky' },
  'ios-backups': { id: 'ios-backups', group: 'Backups', risk: 'risky' },
  'mail-attachments': { id: 'mail-attachments', group: 'Storage', risk: 'risky' },
  'document-versions': { id: 'document-versions', group: 'Storage', risk: 'risky' },
  duplicates: { id: 'duplicates', group: 'Storage', risk: 'risky' },
  'launch-orphans': { id: 'launch-orphans', group: 'Maintenance', risk: 'moderate' },
  'app-support-orphans': { id: 'app-support-orphans', group: 'Apps', risk: 'moderate' },
  'container-orphans': { id: 'container-orphans', group: 'Apps', risk: 'moderate' },
  'group-container-orphans': { id: 'group-container-orphans', group: 'Apps', risk: 'moderate' },
  'root-orphans': { id: 'root-orphans', group: 'Apps', risk: 'moderate' },
  'home-cache': { id: 'home-cache', group: 'System junk', risk: 'moderate' },
  'mail-backups': { id: 'mail-backups', group: 'Storage', risk: 'moderate' },
  rebuildable: { id: 'rebuildable', group: 'System junk', risk: 'moderate' },
  'ml-models': { id: 'ml-models', group: 'Apps', risk: 'risky' },
  purgeable: { id: 'purgeable', group: 'System junk', risk: 'safe' },
};
