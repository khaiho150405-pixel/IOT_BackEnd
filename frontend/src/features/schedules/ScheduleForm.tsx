import { useState } from 'react';
import { useHttp } from '../../api/services';
import { useCommand } from '../../api/useCommand';
import { Button } from '../../ui';
import { CommandStatus } from '../control/CommandStatus';
import type { Action } from './data';
import { TIMEZONE, WEEKDAYS, defaultDate, formatWhen, nextRun } from './time';

interface Props {
  deviceId: string;
  /** Server time now (browser clock corrected by the server's), for the preview. */
  now: number;
  lock: string | null;
  onSaved(): void;
}

/**
 * New light schedule. Before saving it says what will happen, in which time zone and when it
 * runs next; the backend recomputes that and stays the authority.
 */
export function ScheduleForm({ deviceId, now, lock, onSaved }: Props) {
  const http = useHttp();
  const save = useCommand(http);
  const [action, setAction] = useState<Action>('led_on');
  const [time, setTime] = useState('18:30');
  const [repeat, setRepeat] = useState(false);
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [date, setDate] = useState<string | null>(null);

  const onceDate = date ?? defaultDate(time, now);
  const spec = repeat ? { time, days, date: null } : { time, days: [], date: onceDate };
  const next = nextRun(spec, now);
  const problem = !/^\d{2}:\d{2}$/.test(time) ? 'Chọn giờ.'
    : repeat && !days.length ? 'Chọn ít nhất một thứ trong tuần.'
      : next === null ? 'Thời điểm này đã qua. Chọn giờ hoặc ngày sau hiện tại.' : null;

  // One Idempotency-Key per draft: saving the same draft twice (double click, a retry after a lost
  // reply) replays the first answer on the server instead of creating a second schedule.
  const signature = JSON.stringify({ action, ...spec });
  const [draft, setDraft] = useState(() => ({ signature, key: crypto.randomUUID() }));
  if (draft.signature !== signature) setDraft({ signature, key: crypto.randomUUID() });

  const toggleDay = (day: number) => setDays(list => list.includes(day) ? list.filter(d => d !== day) : [...list, day]);

  const submit = async () => {
    if (problem || lock) return;
    const done = await save.run({ path: `/api/devices/${encodeURIComponent(deviceId)}/schedules`, body: { action, ...spec }, key: draft.key });
    if (done.state === 'confirmed') { setDate(null); onSaved(); }
  };

  return (
    <section className="card stack" aria-labelledby="schedule-form-title">
      <h2 id="schedule-form-title">Lịch đèn mới</h2>
      <form className="stack" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <div className="sched-fields">
          <div className="field">
            <label htmlFor="schedule-action">Hành động</label>
            <select id="schedule-action" className="input" value={action} onChange={event => setAction(event.target.value as Action)}>
              <option value="led_on">Bật đèn</option>
              <option value="led_off">Tắt đèn</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="schedule-time">Giờ (giờ Việt Nam)</label>
            <input id="schedule-time" className="input" type="time" required value={time} onChange={event => setTime(event.target.value)} />
          </div>
        </div>
        <div className="row" role="group" aria-label="Kiểu lặp">
          <Button aria-pressed={!repeat} variant={repeat ? 'secondary' : 'primary'} onClick={() => setRepeat(false)}>Một lần</Button>
          <Button aria-pressed={repeat} variant={repeat ? 'primary' : 'secondary'} onClick={() => setRepeat(true)}>Lặp theo thứ</Button>
        </div>
        {repeat ? (
          <div className="sched-days" role="group" aria-label="Các thứ trong tuần">
            {WEEKDAYS.map(w => (
              <Button key={w.day} aria-pressed={days.includes(w.day)} aria-label={w.long}
                variant={days.includes(w.day) ? 'primary' : 'secondary'} onClick={() => toggleDay(w.day)}>
                {w.short}
              </Button>
            ))}
          </div>
        ) : (
          <div className="field">
            <label htmlFor="schedule-date">Ngày</label>
            <input id="schedule-date" className="input" type="date" required value={onceDate} onChange={event => setDate(event.target.value || null)} />
          </div>
        )}
        <div className="sched-preview" data-testid="schedule-preview" aria-live="polite">
          {problem ? <p className="error-text">{problem}</p> : (
            <p>
              Sẽ <strong>{action === 'led_on' ? 'bật đèn' : 'tắt đèn'}</strong> lúc <strong>{formatWhen(next)}</strong>
              <br /><span className="muted">Múi giờ {TIMEZONE} (giờ Việt Nam). Máy chủ chạy lịch cả khi đã đóng trang.</span>
            </p>
          )}
        </div>
        <Button type="submit" variant="primary" block data-testid="schedule-save" disabled={!!problem || !!lock || save.state === 'sending'}>
          {save.state === 'sending' ? 'Đang lưu…' : 'Lưu lịch'}
        </Button>
        <CommandStatus state={save.state} error={save.error} testId="schedule-save-state" what="lệnh lưu lịch" />
      </form>
    </section>
  );
}
