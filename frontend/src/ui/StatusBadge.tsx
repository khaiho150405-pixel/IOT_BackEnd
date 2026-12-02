import type { CommandState } from '../api/http';

/** Every status carries an icon and words, never colour alone (PLAN 3.3). */
export type StatusKind = CommandState | 'offline' | 'online' | 'reconnecting' | 'unknown';

const DEFINITIONS: Record<StatusKind, { icon: string; label: string; tone: 'ok' | 'warn' | 'err' | 'off' }> = {
  confirmed: { icon: '✓', label: 'Đã xác nhận', tone: 'ok' },
  sending: { icon: '…', label: 'Đang gửi', tone: 'warn' },
  unconfirmed: { icon: '!', label: 'Chưa xác nhận', tone: 'warn' },
  failed: { icon: '×', label: 'Lỗi', tone: 'err' },
  'not-sent': { icon: '–', label: 'Chưa gửi', tone: 'off' },
  offline: { icon: '○', label: 'Offline', tone: 'off' },
  online: { icon: '✓', label: 'Online', tone: 'ok' },
  reconnecting: { icon: '…', label: 'Đang kết nối lại', tone: 'warn' },
  unknown: { icon: '?', label: 'Chưa rõ', tone: 'off' },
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
}

export function StatusBadge({ kind, label, prefix, testId }: Props) {
  const definition = DEFINITIONS[kind];
  return (
    <span className="badge" data-tone={definition.tone} data-state={kind} data-testid={testId}>
      <span className="badge-icon" aria-hidden="true">{definition.icon}</span>
      <span>{prefix ? `${prefix}: ` : ''}{label ?? definition.label}</span>
    </span>
  );
}
