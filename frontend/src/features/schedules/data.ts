import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/errors';
import { useConnection, useHttp, useServices } from '../../api/services';

export type RunResult = 'running' | 'ok' | 'failed' | 'missed' | 'unconfirmed';
export type Action = 'led_on' | 'led_off';

export interface Schedule {
  id: string; deviceId: string; time: string; days: number[]; date: string | null; action: Action;
  enabled: boolean; version: number; timezone: string; nextRunAt: string | null;
  lastRunAt: string | null; lastResult: RunResult | null; lastDetail: string | null;
}
export interface ScheduleRun { id: string; scheduleId: string; action: Action; dueAt: string; finishedAt: string | null; result: RunResult; detail: string | null }
export interface Timer { id: string; kind: 'timer' | 'alarm' | 'pomodoro'; label: string; dueAt: string; durationMs: number | null; phase: string | null }

export interface ScheduleData {
  schedules: Schedule[];
  runs: ScheduleRun[];
  timers: Timer[];
  /** Server clock minus this browser's clock, for previews that match the backend. */
  skewMs: number;
  /** When the lists were last read from the server. */
  loadedAt: number;
}

/**
 * Timers and schedules of one device. Reloads on the owner live events "schedule.changed" /
 * "schedule.ran", after a live reset and when the server comes back; keeps the last lists while
 * the server is unreachable so the screen can show them with their time.
 */
export function useScheduleData(deviceId: string) {
  const http = useHttp();
  const { live } = useServices();
  const server = useConnection().server;
  const [data, setData] = useState<ScheduleData | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const base = `/api/devices/${encodeURIComponent(deviceId)}`;
    try {
      const [schedules, timers] = await Promise.all([
        http.get<{ now: string; schedules: Schedule[]; runs: ScheduleRun[] }>(`${base}/schedules`),
        http.get<{ timers: Timer[] }>(`${base}/timers`),
      ]);
      if (mine !== seq.current) return;
      setData({ schedules: schedules.schedules, runs: schedules.runs, timers: timers.timers,
        skewMs: new Date(schedules.now).getTime() - Date.now(), loadedAt: Date.now() });
      setError(null);
    } catch (caught) {
      if (mine === seq.current) setError(caught instanceof ApiError ? caught : new ApiError('UNKNOWN', String(caught)));
    }
  }, [http, deviceId]);

  // First load, and again whenever the link to the server changes (back online: fresh lists).
  useEffect(() => { void reload(); }, [server, reload]);
  useEffect(() => {
    const offEvent = live.onEvent(event => {
      if (event.type.startsWith('schedule.') && (event.deviceId === null || event.deviceId === deviceId)) void reload();
    });
    const offReset = live.onReset(() => { void reload(); });
    return () => { offEvent(); offReset(); };
  }, [live, deviceId, reload]);

  return { data, error, reload };
}
