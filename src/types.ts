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
  | 'duplicates'
  | 'launch-orphans';

export interface CategoryMeta {
  id: CategoryId;
  name: string;
  group: string;
  description: string;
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
  note?: string;
  modifiedAt?: Date;
}

export const CATEGORIES: Record<CategoryId, CategoryMeta> = {
  trash: { id: 'trash', name: '废纸篓', group: '系统垃圾', description: '~/.Trash', risk: 'safe' },
  temp: { id: 'temp', name: '临时文件', group: '系统垃圾', description: '/tmp 与用户临时目录', risk: 'safe' },
  'user-cache': { id: 'user-cache', name: '用户缓存', group: '系统垃圾', description: '~/Library/Caches（排除浏览器与开发缓存）', risk: 'moderate' },
  'user-logs': { id: 'user-logs', name: '用户日志', group: '系统垃圾', description: '~/Library/Logs', risk: 'moderate' },
  browser: { id: 'browser', name: '浏览器缓存', group: '浏览器', description: 'Safari/Chrome/Firefox/Edge/Brave/Arc 等缓存（不含 Cookie/密码）', risk: 'safe' },
  dev: { id: 'dev', name: '开发缓存', group: '开发环境', description: 'npm/yarn/pnpm/bun、pip、Cargo、Go、Xcode、Android、JetBrains 等', risk: 'moderate' },
  apps: { id: 'apps', name: '应用缓存', group: '应用', description: 'Adobe/Steam/Teams/Discord/Spotify 等', risk: 'moderate' },
  finder: { id: 'finder', name: 'Finder 垃圾', group: '系统垃圾', description: 'QuickLook、字体缓存、.DS_Store', risk: 'safe' },
  installer: { id: 'installer', name: '安装包残留', group: '存储', description: 'Downloads 中较旧的 DMG/PKG/ZIP', risk: 'risky' },
  leftovers: { id: 'leftovers', name: '卸载残留', group: '应用', description: '已卸载应用留下的 Preferences/Caches/Containers/LaunchAgents', risk: 'risky' },
  homebrew: { id: 'homebrew', name: 'Homebrew', group: '开发环境', description: 'brew 下载缓存（Intel 与 Apple Silicon 双前缀）', risk: 'moderate' },
  docker: { id: 'docker', name: 'Docker 可回收项', group: '开发环境', description: '仅预览 dangling / stopped 提示，不触碰 Volume', risk: 'risky' },
  'large-files': { id: 'large-files', name: '大文件', group: '存储', description: '用户目录下超过阈值的大文件预览', risk: 'risky' },
  'ios-backups': { id: 'ios-backups', name: 'iOS 备份', group: '备份', description: 'MobileSync 本地备份（用户数据）', risk: 'risky' },
  'mail-attachments': { id: 'mail-attachments', name: '邮件附件', group: '存储', description: 'Mail Downloads', risk: 'risky' },
  duplicates: { id: 'duplicates', name: '重复文件', group: '存储', description: 'Downloads 同名同大小候选（需人工确认）', risk: 'risky' },
  'launch-orphans': { id: 'launch-orphans', name: '孤儿启动项', group: '系统维护', description: '指向不存在 App 的 LaunchAgents', risk: 'moderate' },
};
