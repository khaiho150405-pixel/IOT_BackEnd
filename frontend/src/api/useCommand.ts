import { useCallback, useRef, useState } from 'react';
import type { ApiError } from './errors';
import type { CommandResult, CommandSpec, CommandState, Http } from './http';

export interface UseCommand<T> {
  /** null until the first run. */
  state: CommandState | null;
  error: ApiError | null;
  result: CommandResult<T> | null;
  run(spec: CommandSpec): Promise<CommandResult<T>>;
  reset(): void;
}

/**
 * Tracks one command's lifecycle for the UI. Each run is a new user action with its own
 * Idempotency-Key; while a run is `sending`, a second run is refused (double click guard).
 */
export function useCommand<T = unknown>(http: Http): UseCommand<T> {
  const [state, setState] = useState<CommandState | null>(null);
  const [result, setResult] = useState<CommandResult<T> | null>(null);
  const busy = useRef(false);

  const run = useCallback(async (spec: CommandSpec) => {
    if (busy.current) return { state: 'failed', key: spec.key ?? '', error: undefined } as CommandResult<T>;
    busy.current = true;
    setResult(null);
    try {
      const done = await http.command<T>(spec, setState);
      setResult(done);
      setState(done.state);
      return done;
    } finally {
      busy.current = false;
    }
  }, [http]);

  const reset = useCallback(() => { setState(null); setResult(null); }, []);
  return { state, error: result?.error ?? null, result, run, reset };
}
