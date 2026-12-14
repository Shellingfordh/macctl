/**
 * Memory / CPU / GPU / disk / thermal — Stats-inspired (MIT), independent
 * implementation via public tools. No root / no private SMC.
 */
import { execFileSync } from 'child_process';
import { freemem, loadavg, totalmem, uptime as osUptime } from 'os';
import { formatSize, roundMetric } from './size.js';

export type PressureLevel = 'normal' | 'warning' | 'urgent' | 'critical' | 'unknown';

export interface MemoryMetrics {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  appBytes: number;
  wiredBytes: number;
  compressedBytes: number;
  usedPercent: number;
  pressure: PressureLevel;
  pressureRaw: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
}

export interface CpuMetrics {
  /** 0–100, user+sys */
  usedPercent: number;
  userPercent: number;
  sysPercent: number;
  idlePercent: number;
}

export interface GpuMetrics {
  /** Device utilization % when IOAccelerator exposes it; null if unavailable */
  usedPercent: number | null;
  rendererPercent: number | null;
  tilerPercent: number | null;
}

export interface DiskMetrics {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usedPercent: number;
}

export interface ThermalMetrics {
  batteryCelsius: number | null;
  thermalNotes: string[];
  summary: string;
}

export interface SystemMetrics {
  memory: MemoryMetrics;
  cpu: CpuMetrics;
  gpu: GpuMetrics;
  disk: DiskMetrics;
  thermal: ThermalMetrics;
  loadAvg: [number, number, number];
  uptimeSeconds: number;
}

function sh(cmd: string, args: string[], timeout = 5000): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 4 * 1024 * 1024 }).trim();
  } catch {
    return '';
  }
}

function parseVmStat() {
  const text = sh('/usr/bin/vm_stat', []);
  const pageSize = Number(text.match(/page size of (\d+)/)?.[1] ?? 4096);
  const num = (label: string) => {
    const m = text.match(new RegExp(`${label}:\\s+(\\d+)`, 'i'));
    return m ? Number(m[1]) : 0;
  };
  return {
    pageSize,
    free: num('Pages free'),
    active: num('Pages active'),
    inactive: num('Pages inactive'),
    speculative: num('Pages speculative'),
    wired: num('Pages wired down'),
    purgeable: num('Pages purgeable'),
    compressor: num('Pages occupied by compressor'),
  };
}

function pressureFromRaw(raw: number): PressureLevel {
  if (raw === 0) return 'normal';
  if (raw === 1) return 'warning';
  if (raw === 2) return 'urgent';
  if (raw >= 4) return 'critical';
  return 'unknown';
}

function parseSwap(): { total: number; used: number } {
  const text = sh('/usr/sbin/sysctl', ['-n', 'vm.swapusage']);
  const toBytes = (s: string | undefined) => {
    if (!s) return 0;
    const m = s.match(/([\d.]+)([KMGT])?/i);
    if (!m) return 0;
    const n = Number(m[1]);
    const u = (m[2] || 'B').toUpperCase();
    const mul = u === 'G' ? 1024 ** 3 : u === 'M' ? 1024 ** 2 : u === 'K' ? 1024 : 1;
    return Math.round(n * mul);
  };
  return {
    total: toBytes(text.match(/total\s*=\s*([\d.]+[KMGT]?)/i)?.[1]),
    used: toBytes(text.match(/used\s*=\s*([\d.]+[KMGT]?)/i)?.[1]),
  };
}

export function getMemoryMetrics(): MemoryMetrics {
  const vm = parseVmStat();
  const totalBytes = totalmem();
  const appBytes = vm.active * vm.pageSize;
  const wiredBytes = vm.wired * vm.pageSize;
  const compressedBytes = vm.compressor * vm.pageSize;
  const usedBytes = Math.min(totalBytes, appBytes + wiredBytes + compressedBytes);
  const freeBytes = Math.max(0, freemem());
  const pressureRaw = Number(sh('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']) || '0');
  const swap = parseSwap();
  const usedPercent = totalBytes > 0 ? roundMetric((usedBytes / totalBytes) * 100) : 0;
  return {
    totalBytes,
    usedBytes,
    freeBytes,
    appBytes,
    wiredBytes,
    compressedBytes,
    usedPercent,
    pressure: pressureFromRaw(Number.isFinite(pressureRaw) ? pressureRaw : 0),
    pressureRaw: Number.isFinite(pressureRaw) ? pressureRaw : -1,
    swapTotalBytes: swap.total,
    swapUsedBytes: swap.used,
  };
}

/**
 * CPU %. Fast path: sum of `ps %cpu` / ncpu (menu-friendly).
 * Accurate path (`accurate=true`): `top -l 2` (~1s).
 */
export function getCpuMetrics(accurate = false): CpuMetrics {
  if (accurate) {
    const text = sh('/usr/bin/top', ['-l', '2', '-n', '0', '-s', '0'], 8000);
    const lines = [...text.matchAll(/CPU usage:\s*([\d.]+)%\s*user,\s*([\d.]+)%\s*sys,\s*([\d.]+)%\s*idle/gi)];
    const last = lines.at(-1);
    if (last) {
      const user = roundMetric(Number(last[1]));
      const sys = roundMetric(Number(last[2]));
      const idle = roundMetric(Number(last[3]));
      return {
        userPercent: user,
        sysPercent: sys,
        idlePercent: idle,
        usedPercent: roundMetric(Math.max(0, 100 - idle)),
      };
    }
  }

  const ncpu = Math.max(1, Number(sh('/usr/sbin/sysctl', ['-n', 'hw.logicalcpu']) || '1'));
  const ps = sh('/bin/ps', ['-A', '-o', '%cpu=']);
  let sum = 0;
  for (const line of ps.split('\n')) {
    const v = Number(line.trim());
    if (Number.isFinite(v)) sum += v;
  }
  const used = roundMetric(Math.min(100, sum / ncpu));
  return {
    usedPercent: used,
    userPercent: used,
    sysPercent: 0,
    idlePercent: roundMetric(Math.max(0, 100 - used)),
  };
}

/** GPU util from IOAccelerator PerformanceStatistics when present. */
export function getGpuMetrics(): GpuMetrics {
  const text = sh('/usr/sbin/ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator']);
  const device = text.match(/"Device Utilization %"\s*=\s*([\d.]+)/);
  const renderer = text.match(/"Renderer Utilization %"\s*=\s*([\d.]+)/);
  const tiler = text.match(/"Tiler Utilization %"\s*=\s*([\d.]+)/);
  const parse = (m: RegExpMatchArray | null) => (m ? roundMetric(Number(m[1])) : null);
  return {
    usedPercent: parse(device),
    rendererPercent: parse(renderer),
    tilerPercent: parse(tiler),
  };
}

export function getDiskMetrics(path = '/'): DiskMetrics {
  const text = sh('/bin/df', ['-k', path]);
  const lines = text.split('\n').filter(Boolean);
  const row = lines[lines.length - 1] ?? '';
  // Filesystem 1024-blocks Used Available Capacity iused ifree %iused Mounted
  const parts = row.split(/\s+/);
  // df -k: blocks are 1K
  const totalK = Number(parts[1]) || 0;
  const usedK = Number(parts[2]) || 0;
  const availK = Number(parts[3]) || 0;
  const totalBytes = totalK * 1024;
  const usedBytes = usedK * 1024;
  const freeBytes = availK * 1024;
  const usedPercent = totalBytes > 0 ? roundMetric((usedBytes / totalBytes) * 100) : 0;
  return { totalBytes, usedBytes, freeBytes, usedPercent };
}

export function getThermalMetrics(): ThermalMetrics {
  const notes: string[] = [];
  const therm = sh('/usr/bin/pmset', ['-g', 'therm']);
  for (const line of therm.split('\n')) {
    const t = line.trim();
    if (!t || /No .+ has been recorded/i.test(t)) continue;
    notes.push(t.replace(/^Note:\s*/i, ''));
  }

  let batteryCelsius: number | null = null;
  const ioreg = sh('/usr/sbin/ioreg', ['-r', '-c', 'AppleSmartBattery', '-l']);
  const m = ioreg.match(/"Temperature"\s*=\s*(\d+)/);
  if (m) batteryCelsius = roundMetric(Number(m[1]) / 100);

  const parts: string[] = [];
  if (batteryCelsius != null) parts.push(`Battery ${batteryCelsius}°C`);
  if (notes.length) parts.push(notes[0]!);
  if (!parts.length) parts.push('Nominal');

  return { batteryCelsius, thermalNotes: notes, summary: parts.join(' · ') };
}

export function getSystemMetrics(opts: { accurateCpu?: boolean } = {}): SystemMetrics {
  const la = loadavg() as [number, number, number];
  return {
    memory: getMemoryMetrics(),
    cpu: getCpuMetrics(!!opts.accurateCpu),
    gpu: getGpuMetrics(),
    disk: getDiskMetrics('/'),
    thermal: getThermalMetrics(),
    loadAvg: [
      roundMetric(la[0]!),
      roundMetric(la[1]!),
      roundMetric(la[2]!),
    ],
    uptimeSeconds: Math.floor(osUptime()),
  };
}

/** Compact labels for menu / JSON consumers. */
export function metricsSummaryLabels(m: SystemMetrics) {
  return {
    diskFree: formatSize(m.disk.freeBytes),
    diskUsedPercent: m.disk.usedPercent,
    cpuPercent: m.cpu.usedPercent,
    gpuPercent: m.gpu.usedPercent,
    ramPercent: m.memory.usedPercent,
    ramUsed: formatSize(m.memory.usedBytes),
    ramTotal: formatSize(m.memory.totalBytes),
  };
}
