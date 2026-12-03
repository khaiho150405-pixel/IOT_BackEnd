import { useState } from 'react';
import { CalendarCheck, CalendarClock, CalendarDays, Check, CircleAlert, CircleMinus, History, LoaderCircle, Pause, Pencil, Play, Trash2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useHttp } from '../../api/services';
import { useCommand } from '../../api/useCommand';
import { Badge } from '../../components/ui/badge';
import type { BadgeVariant } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader } from '../../components/ui/card';
import { CommandFeedback } from './CommandFeedback';
import type { RunResult, Schedule, ScheduleRun } from './data';
import { daysText, formatWhen } from './time';

const RESULT: Record<RunResult, { Icon: LucideIcon; label: string; variant: BadgeVariant }> = {
  ok: { Icon: Check, label: 'Đã chạy', variant: 'success' },
  running: { Icon: LoaderCircle, label: 'Đang chạy', variant: 'warning' },
  unconfirmed: { Icon: CircleAlert, label: 'Chưa xác nhận', variant: 'warning' },
  failed: { Icon: X, label: 'Thất bại', variant: 'destructive' },
  missed: { Icon: CircleMinus, label: 'Bỏ lỡ', variant: 'neutral' },
};

function RunBadge({ result, testId }: { result: RunResult; testId?: string }) {
  const { Icon, label, variant } = RESULT[result];
  return (
    <Badge variant={variant} data-state={result} data-testid={testId}>
      <Icon aria-hidden="true" />{label}
    </Badge>
  );
}

const actionText = (action: Schedule['action']) => action === 'led_on' ? 'Bật đèn' : 'Tắt đèn';

interface Props {
  deviceId: string;
  schedules: Schedule[];
  runs: ScheduleRun[];
  lock: string | null;
  editingId: string | undefined;
  onEdit(schedule: Schedule, trigger: HTMLButtonElement): void;
  onChanged(): void;
}

/** Saved schedules with their next run and last result, pause/resume and delete; then recent runs. */
export function ScheduleList({ deviceId, schedules, runs, lock, editingId, onEdit, onChanged }: Props) {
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
      <Card role="region" aria-labelledby="schedules-title">
        <CardHeader>
          <h3 id="schedules-title" className="flex items-center gap-2">
            <CalendarDays aria-hidden="true" className="size-[18px] text-accent-foreground" strokeWidth={1.75} />
            Lịch đèn đã lưu
          </h3>
        </CardHeader>
        <CardContent>
          {schedules.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="schedules-empty">Chưa có lịch đèn nào.</p> : (
            <ul role="list" className="grid gap-3">
              {schedules.map(schedule => {
                const scheduleName = `lịch ${actionText(schedule.action).toLowerCase()} lúc ${schedule.time}`;
                const next = schedule.enabled ? schedule.nextRunAt : null;
                const disabled = !!lock || command.state === 'sending' || schedule.id === editingId;
                return (
                  <li key={schedule.id} data-testid={`schedule-${schedule.id}`}>
                    <Card className="gap-3 bg-background p-3 shadow-none">
                      <div className="grid gap-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4>{actionText(schedule.action)} lúc <span className="tabular-nums">{schedule.time}</span></h4>
                          <Badge variant={schedule.enabled ? 'outline' : 'neutral'}>
                            {schedule.enabled ? <CalendarCheck aria-hidden="true" /> : <Pause aria-hidden="true" />}
                            {schedule.enabled ? 'Đang bật' : 'Đã tạm dừng'}
                          </Badge>
                        </div>
                        <p className="text-sm text-muted-foreground">{daysText(schedule.days, schedule.date)}</p>
                      </div>
                      <div className="grid gap-2 text-sm">
                        <Badge variant={next ? 'outline' : 'neutral'} className="max-w-full whitespace-normal text-start tabular-nums">
                          <CalendarClock aria-hidden="true" className="shrink-0" />
                          <span>Lần chạy kế: {next ? formatWhen(next) : 'không có'}</span>
                        </Badge>
                        {schedule.lastResult ? (
                          <div className="grid gap-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <RunBadge result={schedule.lastResult} testId={`schedule-result-${schedule.id}`} />
                              <span className="text-muted-foreground">lúc {formatWhen(schedule.lastRunAt)}</span>
                            </div>
                            {schedule.lastDetail && <p className="text-muted-foreground" data-testid={`schedule-detail-${schedule.id}`}>{schedule.lastDetail}</p>}
                          </div>
                        ) : <p className="text-muted-foreground">Chưa chạy lần nào.</p>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="outline" disabled={disabled || !!editingId} aria-label={`Sửa ${scheduleName}`}
                          onClick={event => onEdit(schedule, event.currentTarget)}>
                          <Pencil aria-hidden="true" />Sửa
                        </Button>
                        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => { void act(schedule, 'toggle'); }}
                          aria-label={`${schedule.enabled ? 'Tạm dừng' : 'Bật lại'} ${scheduleName}`}>
                          {schedule.enabled ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                          {schedule.enabled ? 'Tạm dừng' : 'Bật lại'}
                        </Button>
                        <Button type="button" size="sm" variant="destructive" disabled={disabled} data-testid={`schedule-delete-${schedule.id}`}
                          aria-label={`Xóa ${scheduleName}`} onClick={() => { void act(schedule, 'delete'); }}>
                          <Trash2 aria-hidden="true" />Xóa
                        </Button>
                      </div>
                      {target === schedule.id && command.state !== 'confirmed' &&
                        <CommandFeedback state={command.state} error={command.error} testId="schedule-cmd-state" what="lệnh sửa lịch" />}
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card role="region" aria-labelledby="runs-title">
        <CardHeader>
          <h3 id="runs-title" className="flex items-center gap-2">
            <History aria-hidden="true" className="size-[18px] text-accent-foreground" strokeWidth={1.75} />
            Lần chạy gần đây
          </h3>
        </CardHeader>
        <CardContent>
          {runs.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có lần chạy nào.</p> : (
            <ul role="list" className="grid divide-y text-sm" data-testid="schedule-runs">
              {runs.map(run => (
                <li key={run.id} className="grid gap-1 py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <RunBadge result={run.result} />
                    <strong>{actionText(run.action)}</strong>
                  </div>
                  <p className="tabular-nums text-muted-foreground">Hẹn lúc {formatWhen(run.dueAt)}</p>
                  {run.detail && <p className="text-muted-foreground">{run.detail}</p>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
