import { useState } from 'react';
import { Plus, Timer as TimerIcon, X } from 'lucide-react';
import { useHttp } from '../../api/services';
import { useCommand } from '../../api/useCommand';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { CommandFeedback } from './CommandFeedback';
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
    <Card role="region" aria-labelledby="timers-title">
      <CardHeader>
        <h3 id="timers-title" className="flex items-center gap-2">
          <TimerIcon aria-hidden="true" className="size-[18px] text-accent-foreground" strokeWidth={1.75} />
          Hẹn đếm ngược
        </h3>
      </CardHeader>
      <CardContent className="grid gap-4">
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 sm:grid-cols-[7rem_minmax(0,1fr)]">
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="timer-minutes" className="self-end">Số phút</Label>
              <Input id="timer-minutes" type="number" inputMode="numeric" min={1} max={1440} step={1}
                value={minutes} onChange={event => setMinutes(event.target.value)} aria-invalid={!valid} />
            </div>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="timer-label">Ghi chú (không bắt buộc)</Label>
              <Input id="timer-label" maxLength={60} value={label} autoComplete="off"
                placeholder="Ví dụ: tắt bếp" onChange={event => setLabel(event.target.value)} />
            </div>
          </div>
          {!valid && <p className="text-sm text-destructive">Nhập số phút từ 1 đến 1440.</p>}
          <Button type="submit" className="w-full" data-testid="timer-save" disabled={!valid || !!lock || create.state === 'sending'}>
            <Plus aria-hidden="true" />
            {create.state === 'sending' ? 'Đang đặt…' : `Đặt hẹn ${valid ? value : '…'} phút`}
          </Button>
          <CommandFeedback state={create.state} error={create.error} testId="timer-state" what="lệnh đặt hẹn" />
        </form>
        {timers.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="timers-empty">Chưa có hẹn nào.</p> : (
          <ul role="list" className="grid gap-3" aria-label="Các hẹn đang chạy">
            {timers.map(timer => (
              <li key={timer.id} data-testid={`timer-${timer.id}`}>
                <Card className="flex-row flex-wrap items-center justify-between gap-2 bg-background p-3 shadow-none">
                  <div className="grid min-w-0 flex-1 basis-40 gap-1">
                    <h4>{KIND[timer.kind]}{timer.label ? `: ${timer.label}` : ''}</h4>
                    <p className="font-semibold tabular-nums text-accent-foreground">Còn {remaining(new Date(timer.dueAt).getTime(), now)}</p>
                    <p className="text-sm tabular-nums text-muted-foreground">Hết lúc {formatWhen(timer.dueAt)}</p>
                  </div>
                  <Button type="button" variant="destructive" size="sm" data-testid={`timer-cancel-${timer.id}`}
                    disabled={!!lock || (cancel.state === 'sending' && cancelling === timer.id)}
                    aria-label={`Hủy ${KIND[timer.kind].toLowerCase()}${timer.label ? ` ${timer.label}` : ''}`} onClick={() => { void remove(timer.id); }}>
                    <X aria-hidden="true" />Hủy
                  </Button>
                </Card>
              </li>
            ))}
          </ul>
        )}
        {cancel.state !== 'confirmed' && <CommandFeedback state={cancel.state} error={cancel.error} testId="timer-cancel-state" what="lệnh hủy hẹn" />}
      </CardContent>
    </Card>
  );
}
