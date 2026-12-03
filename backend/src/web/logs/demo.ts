import type { DataSource } from 'typeorm';
import type { AuditLog } from '../../auth/entities';
import type { DeviceBootRow } from '../device-control/entities';
import { DEMO_DEVICE } from '../demo/seed';
import type { DeviceEventRow } from './entities';
import type { SystemLog } from './system-log';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/** Connection history of the simulated board: a few drops, a restart after a brownout, one LED command without ACK. */
export function demoDeviceEvents(now: number, deviceId = DEMO_DEVICE.id): DeviceEventRow[] {
  const at = (ms: number) => new Date(now - ms);
  const rows: Array<Omit<DeviceEventRow, 'id' | 'deviceId'>> = [
    { at: at(6 * DAY + 3 * HOUR), kind: 'connected', level: 'info', detail: 'Kết nối từ 192.168.1.23' },
    { at: at(5 * DAY + 14 * HOUR), kind: 'disconnected', level: 'warn', detail: 'mã 1006 (đứt đột ngột (mất mạng hoặc mất điện)) · đã kết nối 47520 giây' },
    { at: at(5 * DAY + 12 * HOUR), kind: 'connected', level: 'info', detail: 'Kết nối từ 192.168.1.23' },
    { at: at(3 * DAY + 5 * HOUR), kind: 'disconnected', level: 'warn', detail: 'Mất nhịp tim (15 giây không phản hồi) · mã 1006 (đứt đột ngột (mất mạng hoặc mất điện)) · đã kết nối 198000 giây' },
    { at: at(3 * DAY + 2 * HOUR), kind: 'connected', level: 'info', detail: 'Kết nối từ 192.168.1.23' },
    { at: at(DAY + 4 * HOUR), kind: 'ack_timeout', level: 'warn', detail: 'Bật đèn: ESP32 không xác nhận trong thời gian chờ' },
    { at: at(20 * HOUR), kind: 'disconnected', level: 'warn', detail: 'mã 1001 (thiết bị rời đi) · đã kết nối 194400 giây' },
    { at: at(19 * HOUR), kind: 'connected', level: 'info', detail: 'Kết nối từ 192.168.1.23' },
  ];
  return rows.map((row, i) => ({ id: `demo-dev-${String(i + 1).padStart(2, '0')}`, deviceId, ...row }));
}

export function demoBoots(now: number, deviceId = DEMO_DEVICE.id): DeviceBootRow[] {
  return [
    { id: 'demo-boot-1', deviceId, bootAt: new Date(now - 3 * DAY - 2 * HOUR - 20_000), resetReason: 9, previousUptimeMs: 198_000_000, observedAt: new Date(now - 3 * DAY - 2 * HOUR) },
    { id: 'demo-boot-2', deviceId, bootAt: new Date(now - 19 * HOUR - 12_000), resetReason: 3, previousUptimeMs: 194_400_000, observedAt: new Date(now - 19 * HOUR) },
  ];
}

/**
 * Who did what: sign-ins, LED and music commands, a refused request and a failed command. Details
 * are stored as the gateway writes them (English error, " -> led_on"); Nhật ký and the CSV show
 * them in Vietnamese through labels.ts (LG3).
 */
export function demoAudit(now: number, username: string, deviceId = DEMO_DEVICE.id): AuditLog[] {
  const rows: Array<Omit<AuditLog, 'id' | 'userId'>> = [
    { at: new Date(now - 2 * DAY - 9 * HOUR), username, source: 'web', action: 'auth:login', deviceId: null, detail: 'Đăng nhập web', result: 'ok', ip: '192.168.1.15' },
    { at: new Date(now - 2 * DAY - 8 * HOUR), username, source: 'web', action: 'led:on', deviceId, detail: '', result: 'ok', ip: '192.168.1.15' },
    { at: new Date(now - DAY - 4 * HOUR), username, source: 'app', action: 'led:on', deviceId, detail: 'LED acknowledgement timed out', result: 'error', ip: '192.168.1.31' },
    { at: new Date(now - DAY - 3 * HOUR), username, source: 'web', action: 'music:play', deviceId, detail: 'giai-dieu-buoi-sang', result: 'ok', ip: '192.168.1.15' },
    { at: new Date(now - DAY - 2 * HOUR), username, source: 'web', action: 'music:stop', deviceId, detail: '', result: 'ok', ip: '192.168.1.15' },
    { at: new Date(now - 10 * HOUR), username: 'khach', source: 'web', action: 'auth:login', deviceId: null, detail: 'Sai mật khẩu', result: 'denied', ip: '192.168.1.40' },
    { at: new Date(now - 6 * HOUR), username: 'voice', source: 'voice', action: 'chat', deviceId, detail: 'Bật đèn giúp mình -> led_on', result: 'ok', ip: '' },
    { at: new Date(now - 2 * HOUR), username, source: 'web', action: 'alert:settings', deviceId: null, detail: 'Độ ẩm cao 85 %', result: 'ok', ip: '192.168.1.15' },
  ];
  return rows.map((row, i) => ({ id: `demo-audit-${String(i + 1).padStart(2, '0')}`, userId: null, ...row }));
}

/** Lines of the "Hệ thống" tab before the demo started (the buffer lives in memory: written on every start). */
export function demoSystemLines(now: number): Array<{ at: number; level: 'info' | 'warn' | 'error'; text: string }> {
  return [
    { at: now - 58 * MIN, level: 'info', text: '[AIoT] Server is listening at http://0.0.0.0:3200 (WEB_APP_ROOT=app)' },
    { at: now - 58 * MIN + 2000, level: 'info', text: 'Local voice: bridge ready on 127.0.0.1:8010 (asr=whisper, tts=edge-tts)' },
    { at: now - 57 * MIN, level: 'info', text: '[Ollama] Sẵn sàng (qwen2.5:3b)' },
    { at: now - 41 * MIN, level: 'info', text: '[AI Decision] Transcript: "Bật đèn giúp mình" | Intent: "led_on" | Reply: "Đã bật đèn."' },
    { at: now - 41 * MIN + 900, level: 'info', text: 'Voice latency: audio=1840ms device=DEMO:00:00:00:00:01' },
    { at: now - 33 * MIN, level: 'warn', text: 'TTS slow/failed: edge-tts did not answer in 4 s; using the prepared voice' },
    { at: now - 21 * MIN, level: 'warn', text: 'Heartbeat timeout for DEMO:00:00:00:00:01: no pong/message in 15 s' },
    { at: now - 21 * MIN + 400, level: 'info', text: 'Device hello accepted: DEMO:00:00:00:00:01' },
    { at: now - 12 * MIN, level: 'error', text: 'Local voice bridge exited (1).' },
    { at: now - 11 * MIN, level: 'info', text: 'Local voice: bridge ready on 127.0.0.1:8010 (asr=whisper, tts=edge-tts)' },
  ];
}

/**
 * Demo mode only: sample rows for the "Thao tác" and "Thiết bị" tabs (once, when the demo board
 * has no device event yet) and sample lines in the "Hệ thống" buffer (every start). Never reads
 * the real backend/logs: demo-server.mjs points AIOT_LOG_DIR at .demo/logs.
 */
export async function seedDemoLogs(db: DataSource, log: SystemLog, now: number): Promise<boolean> {
  for (const line of demoSystemLines(now)) log.record(line.level, line.text, line.at);
  const events = db.getRepository('WebDeviceEvent');
  if (await events.count({ where: { deviceId: DEMO_DEVICE.id } })) return false;
  const owner = await db.getRepository<{ username: string }>('User').findOne({ where: {}, order: { createdAt: 'ASC' } as never });
  await db.transaction(async manager => {
    await manager.getRepository('WebDeviceEvent').insert(demoDeviceEvents(now));
    if (!await manager.getRepository('WebDeviceBoot').count({ where: { deviceId: DEMO_DEVICE.id } }))
      await manager.getRepository('WebDeviceBoot').insert(demoBoots(now));
    await manager.getRepository('AuditLog').insert(demoAudit(now, owner?.username ?? 'demo'));
  });
  console.log('[Demo] Sample logs written: 8 device events, 2 restarts, 8 actions.');
  return true;
}
