import { useEffect, useRef, useState } from 'react';
import { CalendarClock, CalendarPlus, Pencil, Save } from 'lucide-react';
import { useHttp } from '../../api/services';
import { useCommand } from '../../api/useCommand';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { NativeSelect } from '../../components/ui/native-select';
import { Switch } from '../../components/ui/switch';
import { CommandFeedback } from './CommandFeedback';
import type { Action, Schedule } from './data';
import { TIMEZONE, WEEKDAYS, defaultDate, formatWhen, nextRun } from './time';

interface Props {
  deviceId: string;
  /** Server time now (browser clock corrected by the server's), for the preview. */
  now: number;
  lock: string | null;
  schedule?: Schedule;
  onSaved(schedule?: Schedule): void;
  onCancel(): void;
  onStale(): void;
}

export function ScheduleForm({ deviceId, now, lock, schedule, onSaved, onCancel, onStale }: Props) {
  const http = useHttp();
  const save = useCommand<Schedule>(http);
  const [action, setAction] = useState<Action>(schedule?.action ?? 'led_on');
  const [time, setTime] = useState(schedule?.time ?? '18:30');
  const [repeat, setRepeat] = useState(!!schedule?.days.length);
  const [days, setDays] = useState(() => schedule?.days.length ? schedule.days : [1, 2, 3, 4, 5]);
  const [date, setDate] = useState<string | null>(schedule?.date ?? null);
  const [enabled, setEnabled] = useState(schedule?.enabled ?? true);
  const title = useRef<HTMLHeadingElement>(null);
  const editing = !!schedule;
  useEffect(() => { if (editing) title.current?.focus(); }, [editing]);

  const onceDate = date ?? defaultDate(time, now);
  const spec = repeat ? { time, days, date: null } : { time, days: [], date: onceDate };
  const next = nextRun(spec, now);
  const problem = !/^\d{2}:\d{2}$/.test(time) ? 'Chọn giờ.'
    : repeat && !days.length ? 'Chọn ít nhất một thứ trong tuần.'
      : next === null && (!editing || enabled) ? 'Thời điểm này đã qua. Chọn giờ hoặc ngày sau hiện tại.' : null;
  const body = schedule ? { action, ...spec, enabled, version: schedule.version }
    : { action, ...spec, ...(enabled ? {} : { enabled }) };

  // Retrying a draft after a lost reply replays the first write.
  const signature = JSON.stringify(body);
  const [draft, setDraft] = useState(() => ({ signature, key: crypto.randomUUID() }));
  if (draft.signature !== signature) setDraft({ signature, key: crypto.randomUUID() });

  const toggleDay = (day: number) => setDays(list => list.includes(day) ? list.filter(d => d !== day) : [...list, day]);

  const submit = async () => {
    if (problem || lock) return;
    const base = `/api/devices/${encodeURIComponent(deviceId)}/schedules`;
    const done = await save.run({
      method: schedule ? 'PATCH' : 'POST',
      path: schedule ? `${base}/${encodeURIComponent(schedule.id)}` : base,
      body,
      key: draft.key,
    });
    if (done.state === 'confirmed') {
      if (!editing) setDate(null);
      onSaved(editing ? done.data : undefined);
    } else if (done.error?.code === 'VERSION_CONFLICT' || done.error?.code === 'NOT_FOUND') {
      onStale();
    }
  };

  const TitleIcon = editing ? Pencil : CalendarPlus;
  return (
    <Card role="region" aria-labelledby="schedule-form-title">
      <CardHeader>
        <h3 id="schedule-form-title" ref={title} tabIndex={editing ? -1 : undefined} className="flex scroll-mt-24 items-center gap-2 outline-none">
          <TitleIcon aria-hidden="true" className="size-[18px] text-accent-foreground" strokeWidth={1.75} />
          {editing ? 'Sửa lịch đèn' : 'Lịch đèn mới'}
        </h3>
      </CardHeader>
      <CardContent className="@container">
        <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="schedule-action">Hành động</Label>
              <NativeSelect id="schedule-action" value={action} onChange={event => setAction(event.target.value as Action)}>
                <option value="led_on">Bật đèn</option>
                <option value="led_off">Tắt đèn</option>
              </NativeSelect>
            </div>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="schedule-time">Giờ (giờ Việt Nam)</Label>
              <Input id="schedule-time" type="time" required value={time} onChange={event => setTime(event.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Kiểu lặp">
            <Button type="button" aria-pressed={!repeat} variant={repeat ? 'outline' : 'default'} onClick={() => setRepeat(false)}>Một lần</Button>
            <Button type="button" aria-pressed={repeat} variant={repeat ? 'default' : 'outline'} onClick={() => setRepeat(true)}>Lặp theo thứ</Button>
          </div>
          {repeat ? (
            <div className="grid grid-cols-4 gap-2 @min-[380px]:grid-cols-7" role="group" aria-label="Các thứ trong tuần">
              {WEEKDAYS.map(w => (
                <Button key={w.day} type="button" className="px-1" aria-pressed={days.includes(w.day)} aria-label={w.long}
                  variant={days.includes(w.day) ? 'default' : 'outline'} onClick={() => toggleDay(w.day)}>
                  {w.short}
                </Button>
              ))}
            </div>
          ) : (
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="schedule-date">Ngày</Label>
              <Input id="schedule-date" type="date" required value={onceDate} onChange={event => setDate(event.target.value || null)} />
            </div>
          )}
          <Switch id="schedule-enabled" checked={enabled} onCheckedChange={setEnabled}>Bật lịch</Switch>
          <div className="flex items-start gap-2.5 rounded-lg bg-muted p-3 text-sm" data-testid="schedule-preview" aria-live="polite">
            <CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            {problem ? <p className="text-destructive">{problem}</p> : (
              <div className="grid gap-1">
                {enabled ? (
                  <p>Sẽ <strong>{action === 'led_on' ? 'bật đèn' : 'tắt đèn'}</strong> lúc <strong>{formatWhen(next)}</strong></p>
                ) : <p>Lịch sẽ được lưu ở trạng thái tạm dừng.</p>}
                <p className="text-muted-foreground">Múi giờ {TIMEZONE} (giờ Việt Nam). Máy chủ chạy lịch cả khi đã đóng trang.</p>
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {editing && (
              <Button type="button" variant="outline" onClick={onCancel} disabled={save.state === 'sending'}>Đóng chỉnh sửa</Button>
            )}
            <Button type="submit" className="min-w-28 flex-1" data-testid="schedule-save" disabled={!!problem || !!lock || save.state === 'sending'}>
              <Save aria-hidden="true" />
              {save.state === 'sending' ? 'Đang lưu…' : 'Lưu lịch'}
            </Button>
          </div>
          <CommandFeedback state={save.state} error={save.error} testId="schedule-save-state" what="lệnh lưu lịch" />
        </form>
      </CardContent>
    </Card>
  );
}
