import { arch, cpus, freemem, homedir, platform, release, totalmem } from 'os';
import { execFileSync } from 'child_process';

export type ChipFamily = 'apple-silicon' | 'intel' | 'unknown';

export interface PlatformInfo {
  os: string;
  version: string;
  build: string;
  arch: string;
  chip: ChipFamily;
  chipName: string;
  cores: number;
  memoryTotalGb: number;
  memoryFreeGb: number;
  home: string;
  node: string;
  supported: boolean;
}

function safe(cmd: string, args: string[]): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout: 5000 }).trim();
  } catch {
    return '';
  }
}

export function detectChip(): { family: ChipFamily; name: string } {
  const brand = safe('/usr/sbin/sysctl', ['-n', 'machdep.cpu.brand_string']);
  const a = arch();
  if (a === 'arm64' || /Apple/i.test(brand)) {
    return { family: 'apple-silicon', name: brand || 'Apple Silicon' };
  }
  if (a === 'x64' || /Intel/i.test(brand)) {
    return { family: 'intel', name: brand || 'Intel' };
  }
  return { family: 'unknown', name: brand || a };
}

export function getPlatformInfo(): PlatformInfo {
  const chip = detectChip();
  const product = safe('/usr/bin/sw_vers', ['-productVersion']);
  const build = safe('/usr/bin/sw_vers', ['-buildVersion']);
  return {
    os: platform(),
    version: product || release(),
    build,
    arch: arch(),
    chip: chip.family,
    chipName: chip.name,
    cores: cpus().length,
    memoryTotalGb: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
    memoryFreeGb: Math.round((freemem() / 1024 ** 3) * 10) / 10,
    home: homedir(),
    node: process.version,
    supported: platform() === 'darwin' && (arch() === 'arm64' || arch() === 'x64'),
  };
}

/** Paths and commands that differ by arch — keep logic branching here only. */
export function archNotes(info = getPlatformInfo()): string[] {
  const notes: string[] = [];
  if (info.chip === 'apple-silicon') {
    notes.push('Apple Silicon: Homebrew 默认前缀 /opt/homebrew');
    notes.push('Rosetta 路径 /usr/local 也可能存在（Intel 转译软件）');
  } else if (info.chip === 'intel') {
    notes.push('Intel: Homebrew 默认前缀 /usr/local');
  }
  notes.push('清理规则本身与芯片无关；Docker / Xcode / 浏览器路径在两边通用');
  return notes;
}
