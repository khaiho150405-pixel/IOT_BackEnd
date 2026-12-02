import './rules.css';
import { useState } from 'react';
import { useConnection, useDevices, useHttp } from '../../api/services';
import type { Connection, DeviceView } from '../../api/types';
import { useCommand } from '../../api/useCommand';
import { Button, ScreenState, formatDateTime, formatTime } from '../../ui';
import { CommandStatus } from '../control/CommandStatus';
import type { Rule, RuleRun, RunResult } from './data';
import { useRulesData } from './data';
import { RESULT } from './describe';
import { RuleWizard } from './RuleWizard';

export function RunBadge({ result, testId }: { result: RunResult; testId?: string }) {
  const r = RESULT[result];
  return (
    <span className="badge" data-tone={r.tone} data-state={result} data-testid={testId}>
      <span className="badge-icon" aria-hidden="true">{r.icon}</span><span>{r.label}</span>
    </span>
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
      <section className="card stack" aria-labelledby="rules-title">
        <h2 id="rules-title">Luật đã lưu</h2>
        {rules.length === 0 ? <p className="muted" data-testid="rules-empty">Chưa có luật nào.</p> : (
          <ul className="list">
            {rules.map(rule => {
              const run = lastRun(rule);
              return (
                <li key={rule.id} className="rule-item" data-testid={`rule-${rule.id}`}>
                  <strong>{rule.summary}</strong>
                  <span className="muted">{rule.enabled ? 'đang bật' : 'đã tạm dừng'} · chờ {rule.cooldownSeconds} giây giữa hai lần · tối đa {rule.maxPerHour} lần/giờ</span>
                  {rule.lastResult ? (
                    <span className="stack" style={{ gap: 4 }} data-testid={`rule-result-line-${rule.id}`}>
                      <span className="row"><RunBadge result={rule.lastResult} testId={`rule-result-${rule.id}`} />
                        <span className="muted">lúc {formatDateTime(rule.lastRunAt)}</span></span>
                      {rule.lastDetail && <span className="muted">{rule.lastDetail}</span>}
                      {run && ledLine(run.ledConfirmed) && <span className="muted">{ledLine(run.ledConfirmed)}</span>}
                    </span>
                  ) : <span className="muted" data-testid={`rule-result-line-${rule.id}`}>Chưa chạy lần nào.</span>}
                  <div className="row">
                    <Button disabled={!!lock || command.state === 'sending'} onClick={() => { void act(rule, 'toggle'); }}
                      aria-label={`${rule.enabled ? 'Tạm dừng' : 'Bật lại'} luật: ${rule.summary}`}>{rule.enabled ? 'Tạm dừng' : 'Bật lại'}</Button>
                    <Button variant="danger" disabled={!!lock || command.state === 'sending'} data-testid={`rule-delete-${rule.id}`}
                      aria-label={`Xóa luật: ${rule.summary}`} onClick={() => { void act(rule, 'delete'); }}>Xóa</Button>
                  </div>
                  {target === rule.id && command.state && command.state !== 'confirmed' &&
                    <CommandStatus state={command.state} error={command.error} testId="rule-cmd-state" what="lệnh sửa luật" />}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className="card stack" aria-labelledby="rule-runs-title">
        <h2 id="rule-runs-title">Lần chạy gần đây</h2>
        {runs.length === 0 ? <p className="muted">Chưa có lần chạy nào.</p> : (
          <ul className="list" data-testid="rule-runs">
            {runs.map(run => (
              <li key={run.id} className="rule-item">
                <span className="row"><RunBadge result={run.result} /><span className="muted">{formatDateTime(run.triggeredAt)}</span></span>
                <span>{run.trigger}</span>
                {run.detail && <span className="muted">{run.detail}</span>}
                {ledLine(run.ledConfirmed) && <span className="muted">{ledLine(run.ledConfirmed)}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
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
    <div className="stack">
      {connection.server !== 'online' && (
        <p className="error-text" role="status">Mất kết nối máy chủ. Danh sách dưới đây là bản lúc {formatTime(data.loadedAt)}; luật đã lưu vẫn do máy chủ chạy.</p>
      )}
      {lock && connection.server === 'online' && <p className="muted">{lock}</p>}
      <div className="grid-2">
        <div className="stack">
          {device.canControl && <RuleWizard deviceId={device.id} lock={lock} full={data.rules.length >= data.limits.maxRules} onSaved={reloadNow} />}
        </div>
        <div className="stack">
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
    <div className="stack">
      <h2>Luật tự động (nếu – thì)</h2>
      {devices === null ? <ScreenState kind="loading" />
        : !primary ? <ScreenState kind="empty" title="Chưa có thiết bị" hint="Bật ESP32 để nó kết nối với máy chủ một lần." />
          : <DeviceRules key={primary.id} device={primary} />}
    </div>
  );
}
