/**
 * Timers, alarms and Pomodoro sessions per device.
 *
 * Entries are kept in memory and, once load() has been called (the running
 * backend, not unit tests), persisted to .cache/timers.json so an alarm set for
 * tomorrow morning survives a backend restart. When an entry is due the store
 * calls the onDue listener (the gateway speaks it on the ESP32); a Pomodoro
 * focus/break phase is advanced to its next phase first.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type PomodoroState = { phase: 'focus' | 'break'; cycle: number; cycles: number; focusMin: number; breakMin: number };
export type TimerEntry = {
  id: string; deviceId: string; kind: 'timer' | 'alarm' | 'pomodoro';
  label: string; dueAt: number; createdAt: number; durationMs?: number; pomodoro?: PomodoroState;
};
export type DueEvent = { entry: TimerEntry; next?: TimerEntry };

const MAX_TIMERS_PER_DEVICE = 20;
const MISSED_GRACE_MS = 10 * 60_000; // an alarm missed while the backend was down still rings within 10 min

export class TimerStore {
  private entries = new Map<string, TimerEntry>();
  private handles = new Map<string, NodeJS.Timeout>();
  private dueListeners: ((event: DueEvent) => void)[] = [];
  private changeListeners: ((deviceId: string) => void)[] = [];
  private file?: string;
  private saving = Promise.resolve();

  constructor(private now: () => number = () => Date.now()) {}

  onDue(listener: (event: DueEvent) => void) { this.dueListeners.push(listener); }
  onChange(listener: (deviceId: string) => void) { this.changeListeners.push(listener); }

  /** Enables persistence and restores saved entries (missed ones within the grace period fire soon). */
  async load(file = join(process.cwd(), '.cache', 'timers.json')) {
    this.file = file;
    try {
      const saved = JSON.parse(await readFile(file, 'utf8'));
      if (Array.isArray(saved)) {
        for (const entry of saved) {
          if (!entry || typeof entry.id !== 'string' || typeof entry.deviceId !== 'string' ||
              !['timer', 'alarm', 'pomodoro'].includes(entry.kind) || !Number.isFinite(entry.dueAt)) continue;
          if (entry.dueAt < this.now() - MISSED_GRACE_MS) continue;
          this.entries.set(entry.id, entry);
          this.arm(entry);
        }
      }
      if (this.entries.size) console.log(`Restored ${this.entries.size} timer/alarm(s)`);
    } catch { /* first start: no file yet */ }
  }

  add(entry: Omit<TimerEntry, 'id' | 'createdAt'>): TimerEntry {
    if (this.list(entry.deviceId).length >= MAX_TIMERS_PER_DEVICE) throw new Error('TOO_MANY_TIMERS');
    const full: TimerEntry = { ...entry, id: randomUUID(), createdAt: this.now() };
    this.entries.set(full.id, full);
    this.arm(full);
    this.changed(full.deviceId);
    return full;
  }

  /** Removes the device's entries of `kind` ('all' = every kind); returns how many. */
  cancel(deviceId: string, kind: TimerEntry['kind'] | 'all'): TimerEntry[] {
    const removed = this.list(deviceId).filter(e => kind === 'all' || e.kind === kind);
    for (const entry of removed) this.remove(entry.id);
    if (removed.length) this.changed(deviceId);
    return removed;
  }

  /** Removes one entry of the device (web app "Hủy"); undefined when there is none with that id. */
  cancelOne(deviceId: string, id: string): TimerEntry | undefined {
    const entry = this.entries.get(id);
    if (!entry || entry.deviceId !== deviceId) return undefined;
    this.remove(id);
    this.changed(deviceId);
    return entry;
  }

  list(deviceId: string): TimerEntry[] {
    return [...this.entries.values()].filter(e => e.deviceId === deviceId).sort((a, b) => a.dueAt - b.dueAt);
  }

  private remove(id: string) {
    clearTimeout(this.handles.get(id));
    this.handles.delete(id);
    this.entries.delete(id);
  }

  private arm(entry: TimerEntry) {
    clearTimeout(this.handles.get(entry.id));
    // setTimeout is limited to ~24.8 days; re-arm in steps for anything longer.
    const delay = Math.min(Math.max(0, entry.dueAt - this.now()), 2 ** 31 - 1);
    const handle = setTimeout(() => {
      if (entry.dueAt - this.now() > 50) { this.arm(entry); return; }
      this.fire(entry.id);
    }, delay);
    handle.unref?.();
    this.handles.set(entry.id, handle);
  }

  /** Exposed for tests: fires an entry as if its time had come. */
  fire(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.remove(id);
    let next: TimerEntry | undefined;
    const p = entry.pomodoro;
    if (entry.kind === 'pomodoro' && p) {
      // focus -> break (unless it was the last focus) -> next focus.
      const nextState: PomodoroState | undefined = p.phase === 'focus' ?
        (p.cycle < p.cycles ? { ...p, phase: 'break' } : undefined) :
        { ...p, phase: 'focus', cycle: p.cycle + 1 };
      if (nextState) {
        const minutes = nextState.phase === 'focus' ? nextState.focusMin : nextState.breakMin;
        next = { ...entry, id: randomUUID(), createdAt: this.now(), dueAt: this.now() + minutes * 60_000,
          durationMs: minutes * 60_000, pomodoro: nextState };
        this.entries.set(next.id, next);
        this.arm(next);
      }
    }
    this.changed(entry.deviceId);
    for (const listener of this.dueListeners) {
      try { listener({ entry, next }); } catch (error) { console.error('Timer listener failed:', (error as Error).message); }
    }
  }

  private changed(deviceId: string) {
    this.persist();
    for (const listener of this.changeListeners) {
      try { listener(deviceId); } catch (error) { console.error('Timer change listener failed:', (error as Error).message); }
    }
  }

  private persist() {
    if (!this.file) return;
    const file = this.file;
    const snapshot = JSON.stringify([...this.entries.values()], null, 1);
    // Serialized, atomic (write + rename) so a crash never leaves half a file.
    this.saving = this.saving.then(async () => {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(`${file}.tmp`, snapshot, 'utf8');
      await rename(`${file}.tmp`, file);
    }).catch(error => console.warn(`Could not save timers: ${(error as Error).message}`));
  }

  dispose() { for (const handle of this.handles.values()) clearTimeout(handle); this.handles.clear(); }
}
