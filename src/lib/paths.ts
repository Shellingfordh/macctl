import { homedir } from 'os';
import { join } from 'path';
import { existsSync } from 'fs';

export const HOME = homedir();

/** Resolve Homebrew prefixes on both Apple Silicon and Intel. */
export function homebrewPrefixes(): string[] {
  const candidates = ['/opt/homebrew', '/usr/local'];
  return candidates.filter((p) => existsSync(join(p, 'bin', 'brew')) || existsSync(p));
}

export const P = {
  caches: join(HOME, 'Library', 'Caches'),
  logs: join(HOME, 'Library', 'Logs'),
  trash: join(HOME, '.Trash'),
  downloads: join(HOME, 'Downloads'),
  desktop: join(HOME, 'Desktop'),
  documents: join(HOME, 'Documents'),
  tmp: '/tmp',
  applications: '/Applications',
  userApplications: join(HOME, 'Applications'),
  preferences: join(HOME, 'Library', 'Preferences'),
  appSupport: join(HOME, 'Library', 'Application Support'),
  containers: join(HOME, 'Library', 'Containers'),
  groupContainers: join(HOME, 'Library', 'Group Containers'),
  homeCache: join(HOME, '.cache'),
  library: join(HOME, 'Library'),
  ollamaModels: join(HOME, '.ollama', 'models'),
  mediaAnalysis: join(HOME, 'Library', 'Containers', 'com.apple.mediaanalysisd'),
  ampArtwork: join(HOME, 'Library', 'Containers', 'com.apple.AMPArtworkAgent'),
  launchAgents: join(HOME, 'Library', 'LaunchAgents'),
  savedState: join(HOME, 'Library', 'Saved Application State'),
  iosBackups: join(HOME, 'Library', 'Application Support', 'MobileSync', 'Backup'),
  mailDownloads: join(HOME, 'Library', 'Containers', 'com.apple.mail', 'Data', 'Library', 'Mail Downloads'),
  mailDownloadsLegacy: join(HOME, 'Library', 'Mail Downloads'),
  documentRevisions: join(HOME, 'Library', 'DocumentRevisions'),
  documentRevisionsVolume: '/.DocumentRevisions-V100',

  chrome: join(HOME, 'Library', 'Caches', 'Google', 'Chrome'),
  safari: join(HOME, 'Library', 'Caches', 'com.apple.Safari'),
  firefox: join(HOME, 'Library', 'Caches', 'Firefox', 'Profiles'),
  arc: join(HOME, 'Library', 'Caches', 'company.thebrowser.Browser'),
  edge: join(HOME, 'Library', 'Caches', 'com.microsoft.edgemac'),
  edgeAlt: join(HOME, 'Library', 'Caches', 'Microsoft Edge'),
  brave: join(HOME, 'Library', 'Caches', 'BraveSoftware', 'Brave-Browser'),
  chromium: join(HOME, 'Library', 'Caches', 'Chromium'),
  opera: join(HOME, 'Library', 'Caches', 'com.operasoftware.Opera'),
  vivaldi: join(HOME, 'Library', 'Caches', 'Vivaldi'),
  /** from autocleanmac */
  tor: join(HOME, 'Library', 'Caches', 'TorBrowser-Data'),

  npm: join(HOME, '.npm', '_cacache'),
  yarn: join(HOME, 'Library', 'Caches', 'Yarn'),
  pnpm: join(HOME, 'Library', 'pnpm', 'store'),
  bun: join(HOME, '.bun', 'install', 'cache'),
  pip: join(HOME, '.cache', 'pip'),
  poetry: join(HOME, 'Library', 'Caches', 'pypoetry'),
  pipenv: join(HOME, '.cache', 'pipenv'),
  virtualenvs: join(HOME, '.local', 'share', 'virtualenvs'),
  cargo: join(HOME, '.cargo', 'registry'),
  cargoGit: join(HOME, '.cargo', 'git'),
  goBuild: join(HOME, 'Library', 'Caches', 'go-build'),
  goMod: join(HOME, 'go', 'pkg', 'mod'),
  gradle: join(HOME, '.gradle', 'caches'),
  cocoapods: join(HOME, 'Library', 'Caches', 'CocoaPods'),
  xcodeDerived: join(HOME, 'Library', 'Developer', 'Xcode', 'DerivedData'),
  xcodeArchives: join(HOME, 'Library', 'Developer', 'Xcode', 'Archives'),
  xcodeSimCache: join(HOME, 'Library', 'Developer', 'CoreSimulator', 'Caches'),
  xcodeDevice: join(HOME, 'Library', 'Developer', 'Xcode', 'iOS DeviceSupport'),
  androidCache: join(HOME, '.android', 'cache'),
  androidSdkDl: join(HOME, 'Library', 'Android', 'sdk', '.downloadIntermediates'),
  jetbrainsCaches: join(HOME, 'Library', 'Caches', 'JetBrains'),
  jetbrainsLogs: join(HOME, 'Library', 'Logs', 'JetBrains'),
  nuget: join(HOME, '.nuget', 'packages'),
  composer: join(HOME, '.composer', 'cache'),

  adobeMedia: join(HOME, 'Library', 'Application Support', 'Adobe', 'Common', 'Media Cache Files'),
  adobeCache: join(HOME, 'Library', 'Caches', 'Adobe'),
  adobePhotoshop: join(HOME, 'Library', 'Caches', 'Adobe', 'Photoshop'),
  adobePremiere: join(HOME, 'Library', 'Caches', 'Adobe', 'Premiere Pro'),
  adobeAfterEffects: join(HOME, 'Library', 'Caches', 'Adobe', 'After Effects'),
  steam: join(HOME, 'Library', 'Application Support', 'Steam', 'appcache'),
  /** Lark / Feishu regenerable bulk (not the whole LarkShell tree). */
  larkSdkStorage: join(HOME, 'Library', 'Application Support', 'LarkShell', 'sdk_storage'),
  larkAha: join(HOME, 'Library', 'Application Support', 'LarkShell', 'aha'),
  larkCodeCache: join(HOME, 'Library', 'Application Support', 'LarkShell', 'CodeCache'),
  larkSandboxRuntime: join(HOME, 'Library', 'Application Support', 'LarkShell', 'sandbox_runtime'),
  discord: join(HOME, 'Library', 'Application Support', 'discord', 'Cache'),
  spotify: join(HOME, 'Library', 'Caches', 'com.spotify.client'),
  slack: join(HOME, 'Library', 'Containers', 'com.tinyspeck.slackmacgap', 'Data', 'Library', 'Caches'),
  zoom: join(HOME, 'Library', 'Caches', 'us.zoom.xos'),
  teams: join(HOME, 'Library', 'Containers', 'com.microsoft.teams2', 'Data', 'Library', 'Caches'),
  telegram: join(HOME, 'Library', 'Group Containers', '6N38VWS5BX.ru.keepcoder.Telegram'),
  whatsapp: join(HOME, 'Library', 'Containers', 'net.whatsapp.WhatsApp', 'Data', 'Library', 'Caches'),
  obsidian: join(HOME, 'Library', 'Application Support', 'obsidian', 'Cache'),
  dropbox: join(HOME, 'Library', 'Caches', 'Dropbox'),
  gdrive: join(HOME, 'Library', 'Caches', 'com.google.drivefs'),
  /** CN apps from autocleanmac — cache/logs only, never chat media */
  wechatCache: join(HOME, 'Library', 'Containers', 'com.tencent.xinWeChat', 'Data', 'Library', 'Caches'),
  wechatLogs: join(HOME, 'Library', 'Containers', 'com.tencent.xinWeChat', 'Data', 'Library', 'Logs'),
  qqCache: join(HOME, 'Library', 'Containers', 'com.tencent.qq', 'Data', 'Library', 'Caches'),
  wpsCache: join(HOME, 'Library', 'Containers', 'com.kingsoft.wpsoffice.mac', 'Data', 'Library', 'Caches'),
  officeFileCache: join(HOME, 'Library', 'Group Containers', 'UBF8T346G9.Office', 'OfficeFileCache'),
  crashReporter: join(HOME, 'Library', 'Application Support', 'CrashReporter'),
  quicklook: join(HOME, 'Library', 'Caches', 'com.apple.QuickLook.thumbnailcache'),
  fonts: join(HOME, 'Library', 'Caches', 'com.apple.ATS'),
  loginItems: join(HOME, 'Library', 'Preferences', 'com.apple.loginitems.plist'),
};

/** Caches that belong to dedicated scanners — skip in generic user-cache sweep. */
export const RESERVED_CACHE_NAMES = new Set([
  'Google', 'com.apple.Safari', 'Firefox', 'company.thebrowser.Browser',
  'com.microsoft.edgemac', 'Microsoft Edge', 'BraveSoftware', 'Chromium',
  'com.operasoftware.Opera', 'Vivaldi', 'TorBrowser-Data',
  'Yarn', 'CocoaPods', 'JetBrains', 'Homebrew', 'Adobe', 'Dropbox', 'com.google.drivefs',
  'com.spotify.client', 'us.zoom.xos', 'com.apple.QuickLook.thumbnailcache', 'com.apple.ATS',
]);
