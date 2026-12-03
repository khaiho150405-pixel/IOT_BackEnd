import type { ApiError } from '../../api/errors';
import type { CommandState } from '../../api/http';
import { StatusBadge } from '../../ui';
import { commandMessage } from '../control/messages';

interface Props {
  state: CommandState | null;
  error?: ApiError | null;
  testId: string;
  what: string;
}

export function CommandFeedback({ state, error, testId, what }: Props) {
  if (!state) return null;
  const message = commandMessage(state, error, what);
  return (
    <div className="grid gap-1.5 text-sm">
      <StatusBadge kind={state} testId={testId} className="w-fit" />
      {message && <p className={state === 'failed' ? 'text-destructive' : 'text-muted-foreground'} role={state === 'sending' ? undefined : 'alert'}>{message}</p>}
    </div>
  );
}
