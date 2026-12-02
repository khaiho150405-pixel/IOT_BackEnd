import { useState } from 'react';
import { useHttp } from '../../api/services';
import { useCommand } from '../../api/useCommand';
import { Button } from '../../ui';
import { CommandStatus } from '../control/CommandStatus';
import type { Timer } from './data';
import { formatWhen, remaining } from './time';

const KIND: Record<Timer['kind'], string> = { timer: 'Hẹn giờ', alarm: 'Báo thức', pomodoro: 'Pomodoro' };

interface Props {
  deviceId: string;
  timers: Timer[];
  now: number;
  /** Why changes are off (no server, no right), or null. */
  lock: string | null;
  onChanged(): void;
}

/** Countdown timers: set one in minutes, see what is left, cancel. The board speaks it when it ends. */
export function TimersCard({ deviceId, timers, now, lock, onChanged }: Props) {
  const http = useHttp();
  const create = useCommand(http);
  const cancel = useCommand(http);
  const [minutes, setMinutes] = useState('10');
  const [label, setLabel] = useState('');
  const [cancelling, setCancelling] = useState<string | null>(null);
  const value = Number(minutes);
  const valid = Number.isInteger(value) && value >= 1 && value <= 1440;
  const base = `/api/devices/${encodeURIComponent(deviceId)}/timers`;

  const submit = async () => {
    if (!valid || lock) return;
    const done = await create.run({ path: base, body: { seconds: value * 60, label: label.trim() } });
    if (done.state === 'confirmed') { setLabel(''); onChanged(); }
  };

  const remove = async (id: string) => {
    setCancelling(id);
    const done = await cancel.run({ method: 'DELETE', path: `${base}/${encodeURIComponent(id)}` });
    // 404: it already ended or was cancelled elsewhere; either way the list is stale.
    if (done.state === 'confirmed' || done.error?.code === 'NOT_FOUND') onChanged();
  };

  return (
    <section className="card stack" aria-labelledby="timers-title">
      <h2 id="timers-title">Hẹn đếm ngược</h2>
      <form className="stack" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <div className="sched-fields">
          <div className="field">
            <label htmlFor="timer-minutes">Số phút</label>
            <input id="timer-minutes" className="input" type="number" inputMode="numeric" min={1} max={1440} step={1}
              value={minutes} onChange={event => setMinutes(event.target.value)} aria-invalid={!valid} />
          </div>
          <div className="field">
            <label htmlFor="timer-label">Ghi chú (không bắt buộc)</label>
            <input id="timer-label" className="input" maxLength={60} value={label} autoComplete="off"
              placeholder="ví dụ: tắt bếp" onChange={event => setLabel(event.target.value)} />
          </div>
        </div>
        {!valid && <p className="error-text">Nhập số phút từ 1 đến 1440.</p>}
        <Button type="submit" variant="primary" block data-testid="timer-save" disabled={!valid || !!lock || create.state === 'sending'}>
          {create.state === 'sending' ? 'Đang đặt…' : `Đặt hẹn ${valid ? value : '…'} phút`}
        </Button>
        <CommandStatus state={create.state} error={create.error} testId="timer-state" what="lệnh đặt hẹn" />
      </form>
      {timers.length === 0 ? <p className="muted" data-testid="timers-empty">Chưa có hẹn nào.</p> : (
        <ul className="list" aria-label="Các hẹn đang chạy">
          {timers.map(timer => (
            <li key={timer.id} className="sched-item" data-testid={`timer-${timer.id}`}>
              <div className="sched-item-main">
                <strong>{KIND[timer.kind]}{timer.label ? `: ${timer.label}` : ''}</strong>
                <span className="muted">Còn {remaining(new Date(timer.dueAt).getTime(), now)} · hết lúc {formatWhen(timer.dueAt)}</span>
              </div>
              <Button variant="danger" data-testid={`timer-cancel-${timer.id}`} disabled={!!lock || (cancel.state === 'sending' && cancelling === timer.id)}
                aria-label={`Hủy ${KIND[timer.kind].toLowerCase()}${timer.label ? ` ${timer.label}` : ''}`} onClick={() => { void remove(timer.id); }}>
                Hủy
              </Button>
            </li>
          ))}
        </ul>
      )}
      {cancel.state && cancel.state !== 'confirmed' && <CommandStatus state={cancel.state} error={cancel.error} testId="timer-cancel-state" what="lệnh hủy hẹn" />}
    </section>
  );
}
