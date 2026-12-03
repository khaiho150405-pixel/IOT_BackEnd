import { Check, Circle, CircleAlert, CircleHelp, LoaderCircle, Minus, RefreshCw, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { CommandState } from '../api/http';
import { cn } from '../lib/utils';

/** Every status carries an icon and words, never colour alone (PLAN 3.3). */
export type StatusKind = CommandState | 'offline' | 'online' | 'reconnecting' | 'unknown';
type Tone = 'ok' | 'warn' | 'err' | 'off';

const DEFINITIONS: Record<StatusKind, { icon: LucideIcon; label: string; tone: Tone }> = {
  confirmed: { icon: Check, label: 'Đã xác nhận', tone: 'ok' },
  sending: { icon: LoaderCircle, label: 'Đang gửi', tone: 'warn' },
  unconfirmed: { icon: CircleAlert, label: 'Chưa xác nhận', tone: 'warn' },
  failed: { icon: X, label: 'Lỗi', tone: 'err' },
  'not-sent': { icon: Minus, label: 'Chưa gửi', tone: 'off' },
  offline: { icon: Circle, label: 'Ngoại tuyến', tone: 'off' },
  online: { icon: Check, label: 'Trực tuyến', tone: 'ok' },
  reconnecting: { icon: RefreshCw, label: 'Đang kết nối lại', tone: 'warn' },
  unknown: { icon: CircleHelp, label: 'Chưa rõ', tone: 'off' },
};

const TONE_CLASS: Record<Tone, string> = {
  ok: 'bg-success-soft text-success',
  warn: 'bg-warning-soft text-warning',
  err: 'bg-destructive-soft text-destructive',
  off: 'bg-neutral-soft text-neutral-tone',
};

const DOT_CLASS: Record<Tone, string> = {
  ok: 'bg-success',
  warn: 'bg-warning',
  err: 'bg-destructive',
  off: 'bg-neutral-tone',
};

export function statusLabel(kind: StatusKind): string {
  return DEFINITIONS[kind].label;
}

interface Props {
  kind: StatusKind;
  /** Overrides the default words, e.g. "Mất kết nối". */
  label?: string;
  prefix?: string;
  testId?: string;
  /** A coloured dot instead of the icon (connection chips in the top bar). */
  dot?: boolean;
  className?: string;
}

export function StatusBadge({ kind, label, prefix, testId, dot, className }: Props) {
  const definition = DEFINITIONS[kind];
  const Icon = definition.icon;
  return (
    <span data-tone={definition.tone} data-state={kind} data-testid={testId}
      className={cn('inline-flex min-h-6 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
        TONE_CLASS[definition.tone], className)}>
      {dot
        ? <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOT_CLASS[definition.tone])} />
        : <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2.25} />}
      <span>{prefix ? `${prefix}: ` : ''}{label ?? definition.label}</span>
    </span>
  );
}
