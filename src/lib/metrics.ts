/**
 * Memory / thermal metrics inspired by open-source monitors such as
 * exelban/stats (MIT) — independent implementation via public macOS tools
 * (vm_stat, sysctl, ioreg, pmset). No SMC private API / no root required.
 */
import { execFileSync } from 'child_process';
import { freemem, loadavg, totalmem, uptime as osUptime } from 'os';

export type PressureLevel = 'normal' | 'warning' | 'urgent' | 'critical' | 'unknown';

export interface MemoryMetrics {
  totalBytes: number;
  /** Approx used (active + wired + compressor), Stats-style */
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

export interface ThermalMetrics {
  /** Battery pack temperature °C when available */
  batteryCelsius: number | null;
  /** pmset thermal notes */
  thermalNotes: string[];
  /** Human summary */
  summary: string;
}

export interface SystemMetrics {
  memory: MemoryMetrics;
  thermal: ThermalMetrics;
  loadAvg: [number, number, number];
  uptimeSeconds: number;
}

function sh(cmd: string, args: string[], timeout = 3000): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 2 * 1024 * 1024 }).trim();
  } catch {
    return '';
  }
}

function parseVmStat(): {
  pageSize: number;
  free: number;
  active: number;
  inactive: number;
  speculative: number;
  wired: number;
  purgeable: number;
  compressor: number;
} {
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
  // kern.memorystatus_vm_pressure_level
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
  return {
    totalBytes,
    usedBytes,
    freeBytes,
    appBytes,
    wiredBytes,
    compressedBytes,
    usedPercent: totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0,
    pressure: pressureFromRaw(Number.isFinite(pressureRaw) ? pressureRaw : 0),
    pressureRaw: Number.isFinite(pressureRaw) ? pressureRaw : -1,
    swapTotalBytes: swap.total,
    swapUsedBytes: swap.used,
  };
}

export function getThermalMetrics(): ThermalMetrics {
  const notes: string[] = [];
  const therm = sh('/usr/bin/pmset', ['-g', 'therm']);
  for (const line of therm.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    if (/No .+ has been recorded/i.test(t)) continue;
    notes.push(t.replace(/^Note:\s*/i, ''));
  }

  let batteryCelsius: number | null = null;
  const ioreg = sh('/usr/sbin/ioreg', ['-r', '-c', 'AppleSmartBattery', '-l']);
  const m = ioreg.match(/"Temperature"\s*=\s*(\d+)/);
  if (m) {
    batteryCelsius = Math.round(Number(m[1]) / 10) / 10;
  }

  const parts: string[] = [];
  if (batteryCelsius != null) parts.push(`Battery ${batteryCelsius.toFixed(1)}°C`);
  if (notes.length) parts.push(notes[0]!);
  if (!parts.length) parts.push('Nominal');

  return {
    batteryCelsius,
    thermalNotes: notes,
    summary: parts.join(' · '),
  };
}

export function getSystemMetrics(): SystemMetrics {
  const la = loadavg() as [number, number, number];
  return {
    memory: getMemoryMetrics(),
    thermal: getThermalMetrics(),
    loadAvg: [
      Math.round(la[0]! * 100) / 100,
      Math.round(la[1]! * 100) / 100,
      Math.round(la[2]! * 100) / 100,
    ],
    uptimeSeconds: Math.floor(osUptime()),
  };
}
