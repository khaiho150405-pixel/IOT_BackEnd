import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/errors';
import { useConnection, useHttp, useServices } from '../../api/services';

export type RuleCondition =
  | { type: 'sensor'; quantity: 'temperature' | 'humidity'; operator: '>' | '<'; threshold: number; holdSeconds: number }
  | { type: 'time'; time: string; days: number[] }
  | { type: 'presence'; to: 'online' | 'offline' };
export type RuleAction = { type: 'led'; enabled: boolean } | { type: 'speak'; text: string } | { type: 'notify'; message: string };
export type RunResult = 'running' | 'ok' | 'unconfirmed' | 'failed' | 'skipped';

export interface Rule {
  id: string; deviceId: string; name: string; enabled: boolean; condition: RuleCondition; action: RuleAction; summary: string;
  cooldownSeconds: number; maxPerHour: number; version: number;
  lastRunAt: string | null; lastResult: RunResult | null; lastDetail: string | null;
}
export interface RuleRun {
  id: string; ruleId: string; trigger: string; triggeredAt: string; finishedAt: string | null;
  result: RunResult; detail: string | null; ledConfirmed: boolean | null;
}
export interface RulesData {
  rules: Rule[];
  runs: RuleRun[];
  limits: { maxRules: number; defaultCooldownSeconds: number; defaultMaxPerHour: number };
  loadedAt: number;
}

/** Rules and recent runs of one device; reloads on "rule.ran", after a live reset and when the server comes back. */
export function useRulesData(deviceId: string) {
  const http = useHttp();
  const { live } = useServices();
  const server = useConnection().server;
  const [data, setData] = useState<RulesData | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const page = await http.get<Omit<RulesData, 'loadedAt'>>(`/api/devices/${encodeURIComponent(deviceId)}/rules`);
      if (mine !== seq.current) return;
      setData({ rules: page.rules, runs: page.runs, limits: page.limits, loadedAt: Date.now() });
      setError(null);
    } catch (caught) {
      if (mine === seq.current) setError(caught instanceof ApiError ? caught : new ApiError('UNKNOWN', String(caught)));
    }
  }, [http, deviceId]);

  useEffect(() => { void reload(); }, [server, reload]);
  useEffect(() => {
    const offEvent = live.onEvent(event => {
      if (event.type === 'rule.ran' && (event.deviceId === null || event.deviceId === deviceId)) void reload();
    });
    const offReset = live.onReset(() => { void reload(); });
    return () => { offEvent(); offReset(); };
  }, [live, deviceId, reload]);

  return { data, error, reload };
}
