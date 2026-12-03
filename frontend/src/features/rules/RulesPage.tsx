import { useState } from 'react';
import { Check, CircleAlert, CircleMinus, History, ListChecks, LoaderCircle, Trash2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useConnection, useDevices, useHttp } from '../../api/services';
import type { Connection, DeviceView } from '../../api/types';
import { useCommand } from '../../api/useCommand';
import { Badge } from '../../components/ui/badge';
import type { BadgeVariant } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader } from '../../components/ui/card';
import { Switch } from '../../components/ui/switch';
import { ScreenState, formatDateTime, formatTime } from '../../ui';
import { CommandFeedback } from '../schedules/CommandFeedback';
import type { Rule, RuleRun, RunResult } from './data';
import { useRulesData } from './data';
import { RuleWizard } from './RuleWizard';

const RESULT: Record<RunResult, { Icon: LucideIcon; label: string; variant: BadgeVariant }> = {
  ok: { Icon: Check, label: 'Đã chạy', variant: 'success' },
  running: { Icon: LoaderCircle, label: 'Đang chạy', variant: 'warning' },
  unconfirmed: { Icon: CircleAlert, label: 'Chưa xác nhận', variant: 'warning' },
  failed: { Icon: X, label: 'Lỗi', variant: 'destructive' },
  skipped: { Icon: CircleMinus, label: 'Bỏ qua', variant: 'neutral' },
};

function RunBadge({ result, testId }: { result: RunResult; testId?: string }) {
  const { Icon, label, variant } = RESULT[result];
  return (
    <Badge variant={variant} data-state={result} data-testid={testId}>
      <Icon aria-hidden="true" />{label}
    </Badge>
  );
}

/** "Đèn: ESP32 đã xác nhận" / "chưa xác nhận" for LED runs; nothing for others. */
const ledLine = (confirmed: boolean | null) => confirmed === null ? null : confirmed ? 'Đèn: ESP32 đã xác nhận.' : 'Đèn: chưa được ESP32 xác nhận.';

function changeLock(connection: Connection, device: DeviceView): string | null {
  if (!device.canControl) return 'Tài khoản này chỉ được xem, không có quyền thêm hay sửa luật.';
  if (connection.server !== 'online') return 'Mất kết nối máy chủ: chưa gửi được thay đổi, sẽ không tự gửi lại.';
  return null;
}

function RuleList({ deviceId, rules, runs, lock, onChanged }: { deviceId: string; rules: Rule[]; runs: RuleRun[]; lock: string | null; onChanged(): void }) {
  const http = useHttp();
  const command = useCommand(http);
  const [target, setTarget] = useState<string | null>(null);
  const base = `/api/devices/${encodeURIComponent(deviceId)}/rules`;
  const lastRun = (rule: Rule) => runs.find(run => run.ruleId === rule.id);

  const act = async (rule: Rule, kind: 'toggle' | 'delete') => {
    setTarget(rule.id);
    const done = kind === 'delete'
      ? await command.run({ method: 'DELETE', path: `${base}/${encodeURIComponent(rule.id)}` })
      : await command.run({ method: 'PATCH', path: `${base}/${encodeURIComponent(rule.id)}`, body: { version: rule.version, enabled: !rule.enabled } });
    if (done.state === 'confirmed' || done.error?.code === 'VERSION_CONFLICT' || done.error?.code === 'NOT_FOUND') onChanged();
  };

  return (
    <>
      <Card role="region" aria-labelledby="rules-title">
        <CardHeader>
          <h3 id="rules-title" className="flex items-center gap-2">
            <ListChecks aria-hidden="true" className="size-[18px] text-accent-foreground" strokeWidth={1.75} />
            Luật đã lưu
          </h3>
        </CardHeader>
        <CardContent>
          {rules.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="rules-empty">Chưa có luật nào.</p> : (
            <ul role="list" className="grid gap-3">
              {rules.map(rule => {
                const run = lastRun(rule);
                const disabled = !!lock || command.state === 'sending';
                return (
                  <li key={rule.id} data-testid={`rule-${rule.id}`}>
                    <Card className="gap-3 bg-background p-3 shadow-none">
                      <div className="grid gap-1">
                        <h4 id={`rule-summary-${rule.id}`}>{rule.summary}</h4>
                        <p className="text-sm text-muted-foreground">
                          Chờ {rule.cooldownSeconds} giây giữa hai lần · tối đa {rule.maxPerHour} lần/giờ
                        </p>
                      </div>
                      <div className="grid gap-1 text-sm text-muted-foreground" data-testid={`rule-result-line-${rule.id}`}>
                        {rule.lastResult ? (
                          <>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <RunBadge result={rule.lastResult} testId={`rule-result-${rule.id}`} />
                              <span className="tabular-nums">lúc {formatDateTime(rule.lastRunAt)}</span>
                            </div>
                            {rule.lastDetail && <p>{rule.lastDetail}</p>}
                            {run && ledLine(run.ledConfirmed) && <p>{ledLine(run.ledConfirmed)}</p>}
                          </>
                        ) : <p>Chưa chạy lần nào.</p>}
                      </div>
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                        <Switch checked={rule.enabled} disabled={disabled} aria-labelledby={`rule-status-${rule.id} rule-summary-${rule.id}`}
                          onCheckedChange={() => { void act(rule, 'toggle'); }}>
                          <span id={`rule-status-${rule.id}`}>Trạng thái</span>
                        </Switch>
                        <Button type="button" size="sm" variant="destructive" disabled={disabled} data-testid={`rule-delete-${rule.id}`}
                          aria-label={`Xóa luật: ${rule.summary}`} onClick={() => { void act(rule, 'delete'); }}>
                          <Trash2 aria-hidden="true" />Xóa
                        </Button>
                      </div>
                      {target === rule.id && command.state !== 'confirmed' &&
                        <CommandFeedback state={command.state} error={command.error} testId="rule-cmd-state" what="lệnh sửa luật" />}
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card role="region" aria-labelledby="rule-runs-title">
        <CardHeader>
          <h3 id="rule-runs-title" className="flex items-center gap-2">
            <History aria-hidden="true" className="size-[18px] text-accent-foreground" strokeWidth={1.75} />
            Lần chạy gần đây
          </h3>
        </CardHeader>
        <CardContent>
          {runs.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có lần chạy nào.</p> : (
            <ul role="list" className="grid divide-y text-sm" data-testid="rule-runs">
              {runs.map(run => (
                <li key={run.id} className="grid gap-1 py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <RunBadge result={run.result} />
                    <span className="tabular-nums text-muted-foreground">{formatDateTime(run.triggeredAt)}</span>
                  </div>
                  <p className="font-medium">{run.trigger}</p>
                  {run.detail && <p className="text-muted-foreground">{run.detail}</p>}
                  {ledLine(run.ledConfirmed) && <p className="text-muted-foreground">{ledLine(run.ledConfirmed)}</p>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function DeviceRules({ device }: { device: DeviceView }) {
  const connection = useConnection();
  const { data, error, reload } = useRulesData(device.id);
  const lock = changeLock(connection, device);
  const reloadNow = () => { void reload(); };

  if (!data) {
    if (error && error.code === 'FORBIDDEN') return <ScreenState kind="forbidden" hint="Tài khoản này không xem được luật của thiết bị." />;
    if (error || connection.server === 'offline') return <ScreenState kind="disconnected" hint="Chưa tải được luật. Đang thử lại khi có kết nối." />;
    return <ScreenState kind="loading" />;
  }
  return (
    <div className="grid gap-4">
      {connection.server !== 'online' && (
        <p className="rounded-lg bg-warning-soft p-3 text-sm text-warning" role="status">Mất kết nối máy chủ. Danh sách dưới đây là bản lúc {formatTime(data.loadedAt)}; luật đã lưu vẫn do máy chủ chạy.</p>
      )}
      {lock && connection.server === 'online' && <p className="text-sm text-muted-foreground">{lock}</p>}
      <div className={device.canControl ? 'grid items-start gap-4 md:grid-cols-2' : 'grid gap-4'}>
        {device.canControl && <RuleWizard deviceId={device.id} lock={lock} full={data.rules.length >= data.limits.maxRules} onSaved={reloadNow} />}
        <div className="grid min-w-0 gap-4">
          <RuleList deviceId={device.id} rules={data.rules} runs={data.runs} lock={lock} onChanged={reloadNow} />
        </div>
      </div>
    </div>
  );
}

/** Màn Luật tự động: if–then rules of the room's board (one condition, one action). */
export function RulesPage() {
  const { devices, primary } = useDevices();
  return (
    <div className="grid gap-4">
      <h2>Luật tự động (nếu – thì)</h2>
      {devices === null ? <ScreenState kind="loading" />
        : !primary ? <ScreenState kind="empty" title="Chưa có thiết bị" hint="Bật ESP32 để nó kết nối với máy chủ một lần." />
          : <DeviceRules key={primary.id} device={primary} />}
    </div>
  );
}
