import type { ApiError } from '../../api/errors';
import type { CommandState } from '../../api/http';
import { StatusBadge } from '../../ui';
import { commandMessage } from './messages';

interface Props {
  state: CommandState | null;
  error?: ApiError | null;
  testId: string;
  what?: string;
}

/** The badge (icon + words) and, for anything but success, the sentence that says what to do. */
export function CommandStatus({ state, error, testId, what }: Props) {
  if (!state) return null;
  const message = commandMessage(state, error, what);
  return (
    <div className="grid gap-1.5">
      <div><StatusBadge kind={state} testId={testId} /></div>
      {message && (
        <p className={state === 'failed' ? 'text-sm font-medium text-destructive' : 'text-sm text-muted-foreground'}
          role={state === 'sending' ? undefined : 'alert'}>{message}</p>
      )}
    </div>
  );
}
