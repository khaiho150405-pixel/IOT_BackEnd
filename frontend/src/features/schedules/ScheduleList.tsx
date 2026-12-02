import { useState } from 'react';
import { useHttp } from '../../api/services';
import { useCommand } from '../../api/useCommand';
import { Button } from '../../ui';
import { CommandStatus } from '../control/CommandStatus';
import type { RunResult, Schedule, ScheduleRun } from './data';
import { daysText, formatWhen } from './time';

const RESULT: Record<RunResult, { icon: string; label: string; tone: 'ok' | 'warn' | 'err' | 'off' }> = {
  ok: { icon: '✓', label: 'Đã chạy', tone: 'ok' },
  running: { icon: '…', label: 'Đang chạy', tone: 'warn' },
  unconfirmed: { icon: '!', label: 'Chưa xác nhận', tone: 'warn' },
  failed: { icon: '×', label: 'Thất bại', tone: 'err' },
  missed: { icon: '⊘', label: 'Bỏ lỡ', tone: 'off' },
};

export function RunBadge({ result, testId }: { result: RunResult; testId?: string }) {
  const r = RESULT[result];
  return (
    <span className="badge" data-tone={r.tone} data-state={result} data-testid={testId}>
      <span className="badge-icon" aria-hidden="true">{r.icon}</span><span>{r.label}</span>
    </span>
  );
}

const actionText = (action: Schedule['action']) => action === 'led_on' ? 'Bật đèn' : 'Tắt đèn';

interface Props {
  deviceId: string;
  schedules: Schedule[];
  runs: ScheduleRun[];
  lock: string | null;
  onChanged(): void;
}

/** Saved schedules with their next run and last result, pause/resume and delete; then recent runs. */
export function ScheduleList({ deviceId, schedules, runs, lock, onChanged }: Props) {
  const http = useHttp();
  const command = useCommand(http);
  const [target, setTarget] = useState<string | null>(null);
  const base = `/api/devices/${encodeURIComponent(deviceId)}/schedules`;

  const act = async (schedule: Schedule, kind: 'toggle' | 'delete') => {
    setTarget(schedule.id);
    const done = kind === 'delete'
      ? await command.run({ method: 'DELETE', path: `${base}/${encodeURIComponent(schedule.id)}` })
      : await command.run({ method: 'PATCH', path: `${base}/${encodeURIComponent(schedule.id)}`, body: { version: schedule.version, enabled: !schedule.enabled } });
    // A version conflict means someone else changed it: show their version.
    if (done.state === 'confirmed' || done.error?.code === 'VERSION_CONFLICT' || done.error?.code === 'NOT_FOUND') onChanged();
  };

  return (
    <>
      <section className="card stack" aria-labelledby="schedules-title">
        <h2 id="schedules-title">Lịch đèn đã lưu</h2>
        {schedules.length === 0 ? <p className="muted" data-testid="schedules-empty">Chưa có lịch đèn nào.</p> : (
          <ul className="list">
            {schedules.map(schedule => (
              <li key={schedule.id} className="sched-item sched-item-col" data-testid={`schedule-${schedule.id}`}>
                <div className="sched-item-main">
                  <strong>{actionText(schedule.action)} lúc {schedule.time}</strong>
                  <span className="muted">{daysText(schedule.days, schedule.date)} · {schedule.enabled ? 'đang bật' : 'đã tạm dừng'}</span>
                  <span>Lần chạy kế: {schedule.enabled && schedule.nextRunAt ? formatWhen(schedule.nextRunAt) : 'không có'}</span>
                  {schedule.lastResult && (
                    <span className="stack" style={{ gap: 4 }}>
                      <span className="row"><RunBadge result={schedule.lastResult} testId={`schedule-result-${schedule.id}`} />
                        <span className="muted">lúc {formatWhen(schedule.lastRunAt)}</span></span>
                      {schedule.lastDetail && <span className="muted" data-testid={`schedule-detail-${schedule.id}`}>{schedule.lastDetail}</span>}
                    </span>
                  )}
                </div>
                <div className="row">
                  <Button disabled={!!lock || command.state === 'sending'} onClick={() => { void act(schedule, 'toggle'); }}
                    aria-label={`${schedule.enabled ? 'Tạm dừng' : 'Bật lại'} lịch ${actionText(schedule.action).toLowerCase()} lúc ${schedule.time}`}>
                    {schedule.enabled ? 'Tạm dừng' : 'Bật lại'}
                  </Button>
                  <Button variant="danger" disabled={!!lock || command.state === 'sending'} data-testid={`schedule-delete-${schedule.id}`}
                    aria-label={`Xóa lịch ${actionText(schedule.action).toLowerCase()} lúc ${schedule.time}`} onClick={() => { void act(schedule, 'delete'); }}>
                    Xóa
                  </Button>
                </div>
                {target === schedule.id && command.state && command.state !== 'confirmed' &&
                  <CommandStatus state={command.state} error={command.error} testId="schedule-cmd-state" what="lệnh sửa lịch" />}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card stack" aria-labelledby="runs-title">
        <h2 id="runs-title">Lần chạy gần đây</h2>
        {runs.length === 0 ? <p className="muted">Chưa có lần chạy nào.</p> : (
          <ul className="list" data-testid="schedule-runs">
            {runs.map(run => (
              <li key={run.id} className="sched-item sched-item-col">
                <span className="row"><RunBadge result={run.result} /> <strong>{actionText(run.action)}</strong>
                  <span className="muted">hẹn lúc {formatWhen(run.dueAt)}</span></span>
                {run.detail && <span className="muted">{run.detail}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
