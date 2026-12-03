import type { SensorReading } from '../../auth/entities';
import type { ChatLog } from '../../aiot/entities/chat-log.entity';
import type { AlertEventRow } from '../alerts/entities';
import type { RuleRow, RuleRunRow } from '../rules/entities';
import type { ScheduleRow, ScheduleRunRow } from '../schedules/entities';
import { localDate, localInstant, localParts, nextRun } from '../schedules/next-run';

/**
 * Sample data of `npm run demo` (backend/scripts/demo-server.mjs), written once into an empty demo
 * database so every screen has something to show. Pure functions of `now`, deterministic
 * (seeded random), no I/O: demo-seeder.ts writes the rows.
 */
export const DEMO_DEVICE = Object.freeze({ id: 'DEMO:00:00:00:00:01', name: 'Phòng khách (demo)' });

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, STEP = 5 * MIN;
const round1 = (v: number) => Math.round(v * 10) / 10;

/** mulberry32: the same sample data on every machine. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Laptop turned off: no rows in these windows (relative to the current 5-minute slot). */
export function demoGaps(base: number): [number, number][] {
  return [[base - 5 * DAY - 14 * HOUR, base - 5 * DAY - 12 * HOUR], [base - 3 * DAY - 5 * HOUR, base - 3 * DAY - 2 * HOUR],
    [base - 20 * HOUR, base - 19 * HOUR]];
}

/**
 * One row per 5 minutes over the last 7 days: a daily cycle (warm afternoon, cool night), slow
 * drift and noise; humidity moves against temperature and climbs over the last hours towards the
 * humid air the simulated board reports now (about 87 %, see demo-server.mjs).
 */
export function demoSensorHistory(now: number, deviceId = DEMO_DEVICE.id): SensorReading[] {
  const base = Math.floor(now / STEP) * STEP;
  const gaps = demoGaps(base);
  const next = random(20261203);
  const rows: SensorReading[] = [];
  let drift = 0;
  for (let at = base - 7 * DAY + STEP; at <= base - STEP; at += STEP) {
    drift = Math.max(-1.2, Math.min(1.2, drift + (next() - 0.5) * 0.08));
    if (gaps.some(([from, to]) => at > from && at <= to)) continue;
    const phase = (2 * Math.PI * (localParts(at).minutes / 60 - 9)) / 24;
    const temperature = round1(28.2 + 2.6 * Math.sin(phase) + drift + (next() - 0.5) * 0.4);
    const humid = Math.max(0, 1 - (base - at) / (6 * HOUR));
    const humidity = round1(Math.min(95, 70 - 7 * Math.sin(phase) - drift * 2 + (next() - 0.5) * 2 + humid * (87 - 70)));
    rows.push({
      id: `${deviceId}:${at}`, deviceId, at: new Date(at), temperature, humidity,
      temperatureMin: round1(temperature - 0.2 - next() * 0.3), temperatureMax: round1(temperature + 0.2 + next() * 0.3),
      humidityMin: round1(humidity - 0.5 - next() * 1.5), humidityMax: round1(Math.min(99, humidity + 0.5 + next() * 1.5)),
      samples: 150,
    });
  }
  return rows;
}

interface Turn { ago: number; source: 'mic' | 'keyboard'; transcript: string; intent: string; reply: string; provider?: string; outcome?: ChatLog['outcome'] }

const TURNS: Turn[] = [
  { ago: 70 * HOUR, source: 'mic', transcript: 'trợ lý ơi bật đèn lên', intent: 'led_on', reply: 'Em đã bật đèn, đại ca.' },
  { ago: 69.5 * HOUR, source: 'mic', transcript: 'trợ lý nhiệt độ phòng bao nhiêu', intent: 'environment', reply: 'Phòng đang 29,4 độ, độ ẩm 68 phần trăm đại ca ạ.', provider: 'rules' },
  { ago: 52 * HOUR, source: 'keyboard', transcript: 'phát nhạc nhẹ nhàng', intent: 'music_play', reply: 'Em mở bài Giai điệu buổi sáng cho đại ca nghe nhé.' },
  { ago: 51.8 * HOUR, source: 'keyboard', transcript: 'dừng nhạc', intent: 'music_stop', reply: 'Em dừng nhạc rồi đại ca.' },
  { ago: 47 * HOUR, source: 'mic', transcript: 'trợ lý mấy giờ rồi', intent: 'time', reply: 'Dạ bây giờ là 7 giờ 15 phút sáng đại ca ạ.', provider: 'rules' },
  { ago: 46.9 * HOUR, source: 'mic', transcript: 'hôm nay có mưa không', intent: 'weather', reply: 'Chiều nay có thể mưa rào, đại ca nhớ mang áo mưa nhé.' },
  { ago: 30 * HOUR, source: 'mic', transcript: 'trợ lý tắt đèn đi', intent: 'led_off', reply: 'Em đã tắt đèn, đại ca.' },
  { ago: 29 * HOUR, source: 'mic', transcript: 'trợ lý kể chuyện cười đi', intent: 'chat', reply: 'Con mèo hỏi con chuột: sao mày chạy nhanh thế? Con chuột bảo: tại em tập thể dục mỗi sáng đó anh!', outcome: 'tts_fallback' },
  { ago: 26 * HOUR, source: 'keyboard', transcript: 'hẹn giờ 25 phút học bài', intent: 'schedule', reply: 'Em đã hẹn 25 phút, hết giờ em nhắc đại ca nhé.' },
  { ago: 22 * HOUR, source: 'mic', transcript: 'một cộng một bằng mấy', intent: 'chat', reply: 'Một cộng một bằng hai đại ca ạ.', provider: 'rules' },
  { ago: 8 * HOUR, source: 'mic', transcript: 'trợ lý độ ẩm bây giờ thế nào', intent: 'environment', reply: 'Độ ẩm đang 80 phần trăm, hơi ẩm đại ca ạ.', provider: 'rules' },
  { ago: 5 * HOUR, source: 'keyboard', transcript: 'bật đèn', intent: 'led_on', reply: 'Em đã bật đèn, đại ca.' },
  { ago: 3 * HOUR, source: 'mic', transcript: 'trợ lý ơi hôm nay là thứ mấy', intent: 'time', reply: 'Dạ hôm nay là thứ năm đại ca ạ.', provider: 'rules' },
  { ago: 90 * MIN, source: 'mic', transcript: 'trợ lý mở nhạc nền', intent: 'music_play', reply: 'Em mở bài Nhạc nền thư giãn cho đại ca nghe nhé.', outcome: 'interrupted' },
  { ago: 20 * MIN, source: 'keyboard', transcript: 'chào em, hôm nay em thế nào', intent: 'chat', reply: 'Em khỏe lắm đại ca! Phòng hơi ẩm, đại ca có muốn bật quạt không?' },
];

/** 15 turns over the last 3 days: microphone and keyboard, with intent, provider and stage times. */
export function demoConversations(now: number, deviceId = DEMO_DEVICE.id): ChatLog[] {
  const next = random(15);
  return TURNS.map((turn, index) => {
    const rules = turn.provider === 'rules';
    const asrMs = turn.source === 'mic' ? 850 + Math.round(next() * 600) : null;
    const llmMs = rules ? null : 650 + Math.round(next() * 1700);
    const ttsMs = 380 + Math.round(next() * 600);
    const totalMs = (asrMs ?? 0) + (llmMs ?? 40) + 120 + Math.round(next() * 200);
    return {
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, deviceId,
      transcript: turn.transcript, reply: turn.reply, intent: turn.intent, createdAt: new Date(now - turn.ago),
      source: turn.source, provider: turn.provider ?? 'ollama:qwen2.5:3b', outcome: turn.outcome ?? 'ok',
      asrMs, llmMs, ttsMs, totalMs, firstAudioMs: totalMs + ttsMs - 150,
    };
  });
}

/** Two light schedules (on at 18:30 on weekdays, off at 23:00 every day) and their recent runs. */
export function demoSchedules(now: number, deviceId = DEMO_DEVICE.id, createdBy = 'demo'): { schedules: ScheduleRow[]; runs: ScheduleRunRow[] } {
  const created = new Date(now - 6 * DAY);
  const specs = [
    { id: '00000000-0000-4000-8001-000000000001', time: '18:30', days: [1, 2, 3, 4, 5], action: 'led_on' as const },
    { id: '00000000-0000-4000-8001-000000000002', time: '23:00', days: [0, 1, 2, 3, 4, 5, 6], action: 'led_off' as const },
  ];
  const schedules: ScheduleRow[] = [];
  const runs: ScheduleRunRow[] = [];
  for (const spec of specs) {
    // The last two firings before now, the newest acknowledged by the board.
    const fired: number[] = [];
    for (let day = 0; fired.length < 2 && day < 8; day++) {
      const [y, m, d] = localDate(now - day * DAY).split('-').map(Number);
      const at = localInstant(y, m, d, spec.time);
      if (at < now && spec.days.includes(localParts(at).weekday)) fired.push(at);
    }
    for (const due of fired) {
      runs.push({ id: `${spec.id}@${new Date(due).toISOString()}`, scheduleId: spec.id, deviceId, action: spec.action, dueAt: new Date(due),
        startedAt: new Date(due), finishedAt: new Date(due + 900), result: 'ok', detail: 'ESP32 đã xác nhận' });
    }
    const last = fired[0];
    schedules.push({
      id: spec.id, deviceId, time: spec.time, days: spec.days.join(','), date: null, action: spec.action, enabled: true, version: 1,
      nextRunAt: new Date(nextRun({ time: spec.time, days: spec.days, date: null }, now) ?? now + DAY),
      lastRunAt: last ? new Date(last) : null, lastResult: last ? 'ok' : null, lastDetail: last ? 'ESP32 đã xác nhận' : null,
      createdBy, createdAt: created, updatedAt: created,
    });
  }
  return { schedules, runs };
}

/** One rule that does not fire during the demo (the board reports about 30 °C) and its past run. */
export function demoRule(now: number, deviceId = DEMO_DEVICE.id, createdBy = 'demo'): { rule: RuleRow; runs: RuleRunRow[] } {
  const id = '00000000-0000-4000-8002-000000000001';
  const ran = now - 2 * DAY - 3 * HOUR;
  return {
    rule: {
      id, deviceId, name: 'Phòng nóng thì nhắc bật quạt', enabled: true,
      condition: JSON.stringify({ type: 'sensor', quantity: 'temperature', operator: '>', threshold: 33, holdSeconds: 60 }),
      action: JSON.stringify({ type: 'notify', message: 'Phòng đang nóng, nên bật quạt.' }),
      cooldownSeconds: 1800, maxPerHour: 2, version: 1, lastRunAt: new Date(ran), lastResult: 'ok', lastDetail: 'Đã gửi thông báo',
      createdBy, createdAt: new Date(now - 6 * DAY), updatedAt: new Date(now - 6 * DAY),
    },
    runs: [{ id: `${id}@demo-${ran}`, ruleId: id, deviceId, trigger: 'Nhiệt độ 33,4 °C > 33 °C liên tục 60 giây', triggeredAt: new Date(ran),
      finishedAt: new Date(ran + 300), result: 'ok', detail: 'Đã gửi thông báo', ledConfirmed: null }],
  };
}

/** Closed alerts of the past days. The open one is real: the board reports humid air above the limit. */
export function demoAlerts(now: number, deviceId = DEMO_DEVICE.id): AlertEventRow[] {
  const closed = (n: number, kind: AlertEventRow['kind'], message: string, openedAgo: number, minutes: number,
    value: number | null, threshold: number | null, closeValue: number | null, closeReason: AlertEventRow['closeReason']): AlertEventRow => ({
    id: `00000000-0000-4000-8003-${String(n).padStart(12, '0')}`, deviceId, kind, state: 'closed', message, value, threshold,
    openedAt: new Date(now - openedAgo), closedAt: new Date(now - openedAgo + minutes * MIN), closeValue, closeReason,
    delivery: 'in_app', deliveredAt: new Date(now - openedAgo),
  });
  return [
    closed(1, 'offline', 'ESP32 mất kết nối với máy chủ', 3 * DAY + 5 * HOUR, 180, null, null, null, 'online'),
    closed(2, 'temperature_high', 'Nhiệt độ cao: 33,6 °C (ngưỡng 33,0 °C)', 2 * DAY + 3 * HOUR, 25, 33.6, 33, 32.4, 'recovered'),
    closed(3, 'rule', 'Phòng đang nóng, nên bật quạt.', 2 * DAY + 3 * HOUR - 2 * MIN, 0, null, null, null, null),
    closed(4, 'humidity_high', 'Độ ẩm cao: 86,2 % (ngưỡng 85,0 %)', 26 * HOUR, 40, 86.2, 85, 82.4, 'recovered'),
  ];
}
