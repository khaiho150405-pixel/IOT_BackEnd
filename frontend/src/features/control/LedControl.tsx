import { useEffect, useRef, useState } from 'react';
import { History, Lightbulb, Power } from 'lucide-react';
import { useConnection, useHttp } from '../../api/services';
import type { DeviceView } from '../../api/types';
import { useCommand } from '../../api/useCommand';
import { Button, formatDateTime, formatTime } from '../../ui';
import { CommandStatus } from './CommandStatus';
import { controlLock } from './lock';
import { SectionCard } from './SectionCard';

const DONE_VISIBLE_MS = 6000;

/**
 * "Lần đổi gần nhất": when the backend last got the board's ACK for a lamp on/off from any path
 * (button, schedule, rule, voice, typed text; `ledAckAt`, stored in web_led_acks so it survives a
 * backend restart). Today: time only.
 */
export function lastChangeText(at: string | null | undefined, now = new Date()): string {
  if (!at) return 'Chưa có thay đổi';
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return 'Chưa có thay đổi';
  return `Lần đổi gần nhất: ${date.toDateString() === now.toDateString() ? formatTime(date) : formatDateTime(date)}`;
}

/**
 * The lamp. The shown state is the board's (from the live snapshot): a click goes "Đang gửi",
 * and the state only changes after the ACK. A lost ACK ends as "Chưa xác nhận" and the state is
 * looked up again; a late ACK that arrives afterwards turns it into "Đã xác nhận".
 */
export function LedControl({ device, className }: { device: DeviceView; className?: string }) {
  const http = useHttp();
  const connection = useConnection();
  const command = useCommand<unknown>(http);
  const target = useRef<boolean | null>(null);
  const [late, setLate] = useState(false);
  const [checking, setChecking] = useState(false);
  const enabled = device.ledEnabled;

  const readLed = async (): Promise<boolean | undefined> => {
    const list = await http.get<{ devices: DeviceView[] }>('/api/devices');
    return list.devices.find(item => item.id === device.id)?.ledEnabled ?? undefined;
  };

  const toggle = async () => {
    const wanted = enabled !== true;
    target.current = wanted;
    setLate(false);
    await command.run({
      path: `/api/devices/${encodeURIComponent(device.id)}/led`, body: { enabled: wanted },
      reconcile: async () => (await readLed()) === wanted,
    });
  };

  const recheck = async () => {
    setChecking(true);
    try { if ((await readLed()) === target.current) setLate(true); } catch { /* still unconfirmed */ } finally { setChecking(false); }
  };

  // A late ACK shows up in the snapshot: the command did run.
  const state = late ? 'confirmed' : command.state;
  useEffect(() => {
    if (command.state === 'unconfirmed' && target.current !== null && enabled === target.current) setLate(true);
  }, [command.state, enabled]);

  const { reset } = command;
  useEffect(() => {
    if (state !== 'confirmed') return;
    const timer = setTimeout(() => { reset(); setLate(false); }, DONE_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [state, reset]);

  const label = enabled === true ? 'Bật' : enabled === false ? 'Tắt' : 'Chưa rõ';
  const sending = command.state === 'sending';
  // While our own command runs the board reports busy: that is not a reason to show a lock.
  const lock = sending ? null : controlLock(connection, device);
  return (
    <SectionCard titleId="led-title" title="Đèn" icon={Lightbulb} className={className}
      description="Trạng thái theo ESP32: chỉ đổi khi ESP32 xác nhận."
      footer={(
        <p className="flex items-center gap-1.5" data-testid="led-changed">
          <History aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
          {lastChangeText(device.ledAckAt)}
        </p>
      )}>
      <Button
        data-testid="led-toggle" role="switch" aria-checked={enabled === true} variant={enabled === true ? 'primary' : 'secondary'} block
        disabled={!!lock || sending} onClick={() => { void toggle(); }}
      >
        <Power aria-hidden="true" />
        Đèn: {label} · {sending ? 'đang gửi…' : enabled === true ? 'bấm để tắt' : 'bấm để bật'}
      </Button>
      {lock && <p className="text-sm text-muted-foreground" data-testid="led-lock">{lock}</p>}
      <CommandStatus state={state} error={command.error} testId="cmd-state" what="lệnh đèn" />
      {state === 'unconfirmed' && (
        <Button onClick={() => { void recheck(); }} disabled={checking}>{checking ? 'Đang kiểm tra…' : 'Kiểm tra lại trạng thái đèn'}</Button>
      )}
    </SectionCard>
  );
}
