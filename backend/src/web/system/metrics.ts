import { execFile } from 'node:child_process';
import { cpus, freemem, totalmem } from 'node:os';
import type { ChatLog } from '../../aiot/entities/chat-log.entity';

// ------------------------------------------------------------------ CPU, RAM

interface CpuTimes { idle: number; total: number }
const cpuTimes = (): CpuTimes => cpus().reduce((sum, cpu) => {
  const t = cpu.times;
  return { idle: sum.idle + t.idle, total: sum.total + t.user + t.nice + t.sys + t.idle + t.irq };
}, { idle: 0, total: 0 });

export interface HostMetrics {
  /** Của cả máy (mọi tiến trình). */
  machine: { cpuPercent: number | null; cores: number; memoryUsedBytes: number; memoryTotalBytes: number; memoryPercent: number };
  /** Của riêng tiến trình backend Node.js này. */
  process: { cpuPercent: number | null; rssBytes: number; heapUsedBytes: number; uptimeS: number };
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const clampPercent = (value: number) => round1(Math.min(100, Math.max(0, value)));

/**
 * CPU tính theo chênh lệch giữa hai lần đọc (không chặn tiến trình để đo). Lần đọc quá gần lần
 * trước (< 500 ms) dùng lại số cũ; lần đầu chưa có số (null = "Đang đo").
 */
export class HostSampler {
  private last = { at: Date.now(), cpu: cpuTimes(), proc: process.cpuUsage() };
  private value: { machine: number | null; process: number | null } = { machine: null, process: null };

  read(): HostMetrics {
    const now = Date.now();
    if (now - this.last.at >= 500) {
      const cpu = cpuTimes(), proc = process.cpuUsage();
      const busy = (cpu.total - this.last.cpu.total) - (cpu.idle - this.last.cpu.idle);
      const total = cpu.total - this.last.cpu.total;
      const procMicros = (proc.user - this.last.proc.user) + (proc.system - this.last.proc.system);
      const wallMicros = (now - this.last.at) * 1000 * Math.max(1, cpus().length);
      this.value = { machine: total > 0 ? clampPercent(busy / total * 100) : null, process: clampPercent(procMicros / wallMicros * 100) };
      this.last = { at: now, cpu, proc };
    }
    const memoryTotalBytes = totalmem(), memoryUsedBytes = memoryTotalBytes - freemem();
    const memory = process.memoryUsage();
    return {
      machine: { cpuPercent: this.value.machine, cores: cpus().length, memoryUsedBytes, memoryTotalBytes,
        memoryPercent: clampPercent(memoryUsedBytes / memoryTotalBytes * 100) },
      process: { cpuPercent: this.value.process, rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, uptimeS: Math.round(process.uptime()) },
    };
  }
}

// ------------------------------------------------------------------ GPU (nvidia-smi)

export interface GpuDevice { name: string; utilPercent: number | null; memoryUsedMiB: number | null; memoryTotalMiB: number | null }
export interface GpuReading { available: boolean; devices: GpuDevice[]; reason: string | null; checkedAt: string }
export type RunCommand = (file: string, args: string[], timeoutMs: number) => Promise<string>;

export const NVIDIA_QUERY = ['--query-gpu=name,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'];
export const NO_GPU = 'Không có số liệu GPU';

const runCommand: RunCommand = (file, args, timeoutMs) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
});

/** "NVIDIA GeForce GTX 1650, 37, 2012, 4096" → một GPU; "[N/A]" thành null. */
export function parseNvidiaSmi(stdout: string): GpuDevice[] {
  const number = (text: string | undefined) => {
    const value = Number(text?.trim());
    return text === undefined || !text.trim() || Number.isNaN(value) ? null : value;
  };
  return stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const [name, util, used, total] = line.split(',');
    return { name: (name ?? '').trim().slice(0, 80) || 'GPU', utilPercent: number(util), memoryUsedMiB: number(used), memoryTotalMiB: number(total) };
  }).slice(0, 4);
}

/** Đọc tải và VRAM qua nvidia-smi; máy không có GPU NVIDIA thì giải thích vì sao không có số. */
export async function readGpu(run: RunCommand = runCommand, file = process.env.NVIDIA_SMI_PATH || 'nvidia-smi'): Promise<GpuReading> {
  const checkedAt = new Date().toISOString();
  try {
    const devices = parseNvidiaSmi(await run(file, NVIDIA_QUERY, 2000));
    if (!devices.length) return { available: false, devices, reason: `${NO_GPU}: nvidia-smi không liệt kê GPU nào.`, checkedAt };
    return { available: true, devices, reason: null, checkedAt };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const reason = code === 'ENOENT' ? `${NO_GPU}: không tìm thấy nvidia-smi (máy chỉ có CPU, GPU không phải NVIDIA hoặc chưa cài driver).` :
      (error as { killed?: boolean }).killed ? `${NO_GPU}: nvidia-smi quá 2 giây không trả lời.` : `${NO_GPU}: nvidia-smi báo lỗi.`;
    return { available: false, devices: [], reason, checkedAt };
  }
}

// ------------------------------------------------------------------ lượt gần nhất

export interface StageValue { ms: number | null; note: string | null }
export interface TurnStages { asr: StageValue; llm: StageValue; tts: StageValue; total: StageValue }

const NOT_MEASURED = 'Chưa đo';
const SEPARATE = 'Không đo riêng';

/**
 * Thời gian từng khâu của một lượt (SPEC 6): Gemini nghe và quyết định trong một lần gọi nên ASR,
 * LLM "Không đo riêng"; lượt xử lý bằng luật không có khâu LLM riêng; lệnh gõ không có ASR.
 */
export function turnStages(row: Pick<ChatLog, 'source' | 'provider' | 'outcome' | 'asrMs' | 'llmMs' | 'ttsMs' | 'totalMs'>): TurnStages {
  const measured = row.totalMs != null || row.outcome != null;
  const stage = (ms: number | null | undefined, note: string): StageValue =>
    (ms != null ? { ms, note: null } : { ms: null, note: measured ? note : NOT_MEASURED });
  const gemini = row.provider?.startsWith('gemini') ?? false;
  const rules = row.provider?.startsWith('rules') ?? false;
  const mic = row.source === 'mic';
  return {
    asr: row.source === 'keyboard' ? { ms: null, note: 'Không áp dụng (lệnh gõ)' } :
      stage(row.asrMs, gemini && mic ? `${SEPARATE} (Gemini nghe và hiểu trong một lần gọi)` : NOT_MEASURED),
    llm: stage(row.llmMs, rules ? `${SEPARATE} (xử lý bằng luật trong code)` : gemini && mic ? `${SEPARATE} (Gemini nghe và hiểu trong một lần gọi)` : NOT_MEASURED),
    tts: stage(row.ttsMs, row.outcome === 'no_voice' ? 'Không có tiếng (giọng đọc lỗi)' :
      row.outcome === 'failed' || row.outcome === 'timeout' ? 'Không có (lượt lỗi)' : NOT_MEASURED),
    total: stage(row.totalMs, NOT_MEASURED),
  };
}
