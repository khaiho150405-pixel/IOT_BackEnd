import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { AuthService } from '../../src/auth/auth.service';
import type { AiotGateway } from '../../src/aiot/aiot.gateway';
import { DatabaseService } from '../../src/web/db/database.service';
import { LiveEvents } from '../../src/web/live/live-events';
import type { LiveEvent } from '../../src/web/live/live-events';
import { HIDDEN, redact, secretValues } from '../../src/web/logs/redact';
import { LOG_FILE_NAME, listLogFiles, logDir, readTailLines, resolveLogFile } from '../../src/web/logs/log-files';
import { CSV_MAX_ROWS, MAX_LIMIT, decodeKey, encodeKey, logsCsv, parseLogQuery } from '../../src/web/logs/query';
import type { LogItem } from '../../src/web/logs/query';
import { DETAIL_TEXTS, KNOWN_ACTION_CODES, actionLabel, detailText, intentText } from '../../src/web/logs/labels';
import { SystemLog, classify, installConsoleCapture } from '../../src/web/logs/system-log';
import { LogsService } from '../../src/web/logs/logs.service';
import { demoAudit, demoBoots, demoDeviceEvents, seedDemoLogs } from '../../src/web/logs/demo';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AuthGuard } from '../../src/auth/auth.guard';
import type { DevicesService } from '../../src/aiot/devices.service';
import { LiveHub } from '../../src/network/live';
import { WebExceptionFilter } from '../../src/web/errors';
import { LogsController } from '../../src/web/logs/logs.controller';
import { LiveEventsController } from '../../src/web/live/live-events.controller';
import { boot as bootApp, call } from './helpers';

const env = { ...process.env };
const T0 = Date.UTC(2026, 11, 3, 8, 0, 0);
const MIN = 60_000;

async function until(check: () => boolean, timeout = 7000) {
  const start = Date.now();
  while (!check()) { if (Date.now() - start > timeout) throw new Error('Timed out'); await sleep(10); }
}

// ------------------------------------------------------------------ redaction

test('redact: bearer, Authorization, cookies, JWT, Gemini key, VAPID, Push endpoint, passwords, secret env values', () => {
  const secrets = secretValues({ DEVICE_TOKEN: 'device-token-0123456789abcdef', GEMINI_API_KEY: 'AIzaSyB-gemini-0123456789abcdefghijklmn',
    VAPID_PRIVATE_KEY: 'vapidPriv_8f3kQ', OWNER_PASSWORD: 'owner-pass-123', PORT: '3100', HTTPS_ENABLED: 'true', PATH: 'C:/Windows' });
  assert.deepEqual(secrets.includes('3100') || secrets.includes('true') || secrets.includes('C:/Windows'), false, 'only secret-looking names');
  const cases: Array<[string, string[]]> = [
    ['Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1In0.c2lnbmF0dXJlLXZhbHVl', ['eyJhbGci', 'c2lnbmF0']],
    ['authorization=Basic dXNlcjpwYXNz', ['dXNlcjpwYXNz']],
    ['GET /api/x Cookie: __Secure-aiot_rt=rt-secret-value; theme=dark', ['rt-secret-value']],
    ['Set-Cookie: __Secure-aiot_rt=abc.def; HttpOnly; Path=/api/auth/web', ['abc.def']],
    ['refresh __Secure-aiot_rt=zzz-cookie-value sent', ['zzz-cookie-value']],
    ['token sent: bearer abcdef123456', ['abcdef123456']],
    ['{"accessToken":"tok-1","refreshToken":"tok-2","user":"chu"}', ['tok-1', 'tok-2']],
    ['Gemini key AIzaSyA1234567890abcdefghijklmnopqrstu rejected', ['AIzaSyA1234567890']],
    ['VAPID_PRIVATE_KEY=Xk3jd83jdk3 VAPID_PUBLIC_KEY: BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', ['Xk3jd83jdk3', 'BNcRdreALRFX']],
    ['push failed https://fcm.googleapis.com/fcm/send/eXyZ:APA91bF-secret-part (410)', ['fcm.googleapis.com', 'APA91bF']],
    ['push https://updates.push.services.mozilla.com/wpush/v2/gAAAAABk-secret', ['gAAAAABk']],
    ['subscription {"endpoint":"https://wns2-par02p.notify.windows.com/w/?token=AwYAAA","keys":{"p256dh":"BNcR-key","auth":"tBHI-auth"}}', ['AwYAAA', 'BNcR-key', 'tBHI-auth']],
    ['login {"username":"chu","password":"hunter2"} newPassword=s3cret! oldPassword: old-one', ['hunter2', 's3cret!', 'old-one']],
    ['mqtt://aiot:mqtt-pass@127.0.0.1:1883', ['mqtt-pass']],
    ['hello with device-token-0123456789abcdef from 192.168.1.5', ['device-token-0123456789abcdef']],
    ['retry with owner-pass-123', ['owner-pass-123']],
    ['session 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 opened', ['9f86d081884c7d659a2f']],
  ];
  for (const [input, leaks] of cases) {
    const output = redact(input, secrets);
    for (const leak of leaks) assert.equal(output.includes(leak), false, `${input} → ${output} still shows ${leak}`);
    assert.ok(output.includes(HIDDEN) || output.includes('[endpoint Push]'), `${input} → ${output}`);
  }
  // Ordinary text stays readable.
  for (const plain of ['action auth:login ok', 'Device hello accepted: AA:BB:CC:DD:EE:FF', 'WebSocket closed for DEMO:00:00:00:00:01: 1006  after 30 s',
    'schedule 3f2504e0-4f89-11d3-9a0c-0305e82c3301@2026-12-03T08:00:00.000Z ok', 'Voice latency: audio=1840ms device=esp-1',
    'model C:/Users/x/AppData/Local/aiot/models/phowhisper-small-ct2-int8-float16-quantized/model.bin'])
    assert.equal(redact(plain, secrets), plain);
});

// ------------------------------------------------------------------ files and path traversal

test('log files: only plain .log/.txt files directly inside the folder; traversal, absolute paths and links are 404', t => {
  const root = mkdtempSync(join(tmpdir(), 'aiot-logs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'logs');
  mkdirSync(join(dir, 'sub'), { recursive: true });
  writeFileSync(join(dir, 'backend.log'), 'line 1\nline 2\n');
  writeFileSync(join(dir, 'voice-bridge.txt'), 'ok\n');
  writeFileSync(join(dir, 'notes.md'), 'not a log');
  writeFileSync(join(dir, 'sub', 'inner.log'), 'inner');
  writeFileSync(join(root, 'secret.log'), 'DEVICE_TOKEN=outside');
  let linked = false;
  try { symlinkSync(join(root, 'secret.log'), join(dir, 'link.log')); linked = true; } catch { /* Windows without the symlink right */ }

  assert.equal(resolveLogFile(dir, 'backend.log').endsWith('backend.log'), true);
  const refused = ['../secret.log', '..\\secret.log', '..%2fsecret.log', 'sub/inner.log', 'sub\\inner.log', join(root, 'secret.log'),
    '/etc/passwd', 'C:\\Windows\\win.ini', 'notes.md', '.hidden.log', 'missing.log', '', 'a'.repeat(120) + '.log', 'backend.log\u0000.txt', 'sub'];
  if (linked) refused.push('link.log');
  for (const name of refused) assert.throws(() => resolveLogFile(dir, name), (error: any) => error.getStatus?.() === 404, name);
  assert.throws(() => resolveLogFile(dir, 42 as unknown as string), (error: any) => error.getStatus?.() === 404);
  assert.equal(LOG_FILE_NAME.test('a..log'), true, 'the name pattern alone allows ".."; it is refused separately');
  assert.throws(() => resolveLogFile(dir, 'a..log'), (error: any) => error.getStatus?.() === 404);
  assert.throws(() => resolveLogFile(dir, '..log'), (error: any) => error.getStatus?.() === 404);

  assert.deepEqual(listLogFiles(dir).map(f => f.name).sort(), ['backend.log', 'voice-bridge.txt']);
  assert.deepEqual(listLogFiles(join(root, 'nothing-here')), []);

  // Only the tail is read; a cut first line is dropped.
  writeFileSync(join(dir, 'big.log'), Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n'));
  const tail = readTailLines(resolveLogFile(dir, 'big.log'), 100);
  assert.equal(tail.truncated, true);
  assert.equal(tail.lines.at(-1), 'line 999');
  assert.ok(tail.lines.every(line => /^line \d+$/.test(line)));

  // Folder: AIOT_LOG_DIR, else backend/logs; the demo only ever reads .demo/logs.
  assert.equal(logDir({ AIOT_LOG_DIR: dir }), dir);
  assert.equal(logDir({ AIOT_LOG_DIR: dir }, join(root, '.demo', 'data')), join(root, '.demo', 'logs'));
});

// ------------------------------------------------------------------ query limits

test('query: tab, level, source and limit are validated; page size max 100, CSV max 5000', () => {
  const bad = (raw: Record<string, unknown>, csv = false) => assert.throws(() => parseLogQuery(raw, { csv }), (e: any) => e.getStatus() === 400, JSON.stringify(raw));
  assert.equal(parseLogQuery({}).tab, 'actions');
  assert.equal(parseLogQuery({}).limit, 50);
  assert.equal(parseLogQuery({ limit: String(MAX_LIMIT) }).limit, 100);
  bad({ limit: '101' }); bad({ limit: '0' }); bad({ limit: '2.5' }); bad({ limit: 'x' });
  assert.equal(parseLogQuery({ tab: 'system' }, { csv: true }).limit, CSV_MAX_ROWS);
  bad({ limit: '5001' }, true);
  bad({ tab: 'files' }); bad({ tab: '../etc' }); bad({ level: 'debug' }); bad({ tab: 'device', source: 'web' });
  bad({ q: 'x'.repeat(201) }); bad({ from: 'hôm qua' }); bad({ from: '2026-12-03T10:00:00Z', to: '2026-12-03T09:00:00Z' });
  bad({ cursor: 'not-a-cursor' }); bad({ cursor: encodeKey({ at: 1, id: 'a' }), newer: encodeKey({ at: 1, id: 'a' }) });
  const parsed = parseLogQuery({ tab: 'device', level: 'warn,error', source: 'boot,ack', q: ' esp32 ' });
  assert.deepEqual([parsed.levels, parsed.sources, parsed.q], [['warn', 'error'], ['boot', 'ack'], 'esp32']);
  assert.deepEqual(decodeKey(encodeKey({ at: 5, id: 'audit:x' })), { at: 5, id: 'audit:x' });
});

test('CSV: BOM, header, quoted cells, spreadsheet formulas neutralised', () => {
  const item: LogItem = { id: 'audit:1', tab: 'actions', at: '2026-12-03T08:00:00.000Z', level: 'warn', source: 'web', message: '=HYPERLINK("x")',
    deviceId: null, actor: 'chu', action: 'led:on', result: 'denied', detail: 'a, "b"' };
  const csv = logsCsv([item]);
  assert.ok(csv.startsWith('\uFEFFthoi_diem,muc,nguon'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes('"a, ""b"""'));
});

test('labels (LG3): actions, alerts, intents and English gateway messages in Vietnamese; unknown ones stay, marked', () => {
  assert.deepEqual(['led:on', 'music:stop', 'auth:login', 'alert:humidity_high', 'alert:temperature_low:clear', 'alert:offline', 'alert:settings']
    .map(actionLabel), ['Bật đèn', 'Dừng nhạc', 'Đăng nhập', 'Cảnh báo độ ẩm cao', 'Hết cảnh báo nhiệt độ thấp', 'Cảnh báo ESP32 ngoại tuyến', 'Đổi ngưỡng cảnh báo']);
  assert.equal(actionLabel('robot:dance'), null);
  assert.equal(actionLabel('alert:smoke'), null);
  assert.ok(KNOWN_ACTION_CODES.every(code => actionLabel(code)), 'every listed code has a label');
  assert.deepEqual(['led_on', 'led_off', 'music_play', 'music_stop', 'time', 'weather', 'environment', 'schedule', 'briefing', 'led_style', 'chat', 'ignore', 'dance']
    .map(intentText), ['Bật đèn', 'Tắt đèn', 'Phát nhạc', 'Dừng nhạc', 'Xem giờ, ngày', 'Xem thời tiết', 'Xem nhiệt độ, độ ẩm', 'Hẹn giờ, nhắc việc',
    'Bản tin trong ngày', 'Đổi màu đèn', 'Trò chuyện', 'Bỏ qua (không phải lệnh)', 'dance (Khác)']);
  assert.equal(detailText('LED acknowledgement timed out'), 'ESP32 không xác nhận lệnh đèn (quá thời gian)');
  assert.equal(detailText('LED acknowledgement timed out req=abc-1'), 'ESP32 không xác nhận lệnh đèn (quá thời gian) req=abc-1');
  assert.equal(detailText('Bật đèn giúp mình -> led_on'), 'Bật đèn giúp mình → Bật đèn');
  assert.equal(detailText('mấy giờ rồi -> time req=r1'), 'mấy giờ rồi → Xem giờ, ngày req=r1');
  assert.equal(detailText('nhảy đi -> dance'), 'nhảy đi → dance (Khác)');
  assert.equal(detailText('giai-dieu: TRACK_NOT_FOUND'), 'giai-dieu: Bài hát không có trong thư viện');
  assert.equal(detailText('Thất bại: Device disconnected'), 'Thất bại: ESP32 mất kết nối');
  assert.equal(detailText('Could not decode MP4 audio: bad header'), 'Không giải mã được âm thanh MP4: bad header');
  assert.equal(detailText('mã 1008 (sai giao thức): hello required'), 'mã 1008 (sai giao thức): chưa gửi lời chào (hello)');
  assert.equal(detailText('version 3'), 'phiên bản 3');
  // Already Vietnamese, or the user's own words: unchanged; a phrase inside a sentence is not a message.
  for (const text of ['Đăng nhập web', 'giai-dieu-buoi-sang', 'tôi muốn Stopped xem', 'Bật đèn → Bật đèn']) assert.equal(detailText(text), text);
  assert.equal(detailText(null), null);
  assert.equal(detailText(''), '');
  // Every English message the gateway/music library throws into a detail has a Vietnamese text.
  for (const [en, vi] of DETAIL_TEXTS) assert.equal(detailText(en), vi, en);
});

test('CSV (LG3): the same Vietnamese text as the screen; raw code kept in hanh_dong; unknown code reads "Khác: <code>"', async t => {
  clean(t);
  const { db, logs } = await boot(t);
  await db.getRepository('AuditLog').insert([
    { id: 'c1', at: new Date(T0 + MIN), userId: null, username: 'chu', source: 'app', action: 'led:on', deviceId: 'esp-1', detail: 'LED acknowledgement timed out', result: 'error', ip: '' },
    { id: 'c2', at: new Date(T0 + 2 * MIN), userId: null, username: 'voice', source: 'voice', action: 'chat', deviceId: 'esp-1', detail: 'Bật đèn giúp mình -> led_on', result: 'ok', ip: '' },
    { id: 'c3', at: new Date(T0 + 3 * MIN), userId: null, username: 'Hệ thống', source: 'system', action: 'alert:humidity_high', deviceId: 'esp-1', detail: 'Độ ẩm cao', result: 'ok', ip: '' },
    { id: 'c4', at: new Date(T0 + 4 * MIN), userId: null, username: 'chu', source: 'web', action: 'robot:dance', deviceId: 'esp-1', detail: 'x -> spin', result: 'ok', ip: '' },
  ]);
  const rows = (await logs.csv(parseLogQuery({ tab: 'actions' }, { csv: true }))).slice(1) /* BOM */.trim().split('\r\n').map(line => line.split(','));
  const col = (name: string) => rows[0].indexOf(name);
  const byAction = (code: string) => rows.find(r => r[col('hanh_dong')] === code)!;
  assert.deepEqual([byAction('led:on')[col('noi_dung')], byAction('led:on')[col('chi_tiet')]], ['Bật đèn', 'ESP32 không xác nhận lệnh đèn (quá thời gian)']);
  assert.deepEqual([byAction('chat')[col('noi_dung')], byAction('chat')[col('chi_tiet')]], ['Gửi câu cho trợ lý', 'Bật đèn giúp mình → Bật đèn']);
  assert.equal(byAction('alert:humidity_high')[col('noi_dung')], 'Cảnh báo độ ẩm cao');
  assert.deepEqual([byAction('robot:dance')[col('noi_dung')], byAction('robot:dance')[col('chi_tiet')]], ['Khác: robot:dance', 'x → spin (Khác)']);
  assert.ok(!/acknowledgement| -> /.test(rows.flat().join(' ')), 'no English gateway message, no raw intent arrow');
  // Search finds rows by the Vietnamese text of their raw detail or intent.
  assert.deepEqual((await page(logs, { tab: 'actions', q: 'quá thời gian' })).items.map(i => i.id), ['audit:c1']);
  assert.deepEqual((await page(logs, { tab: 'actions', q: 'xem thời tiết' })).items, []);
});

// ------------------------------------------------------------------ system ring

test('system log: console wrapped (still printed), level, source, redaction at record time, ring size, uninstall', () => {
  const log = new SystemLog(5);
  const printed: string[] = [];
  const original = { warn: console.warn, log: console.log, error: console.error };
  console.warn = (...args: unknown[]) => { printed.push(args.join(' ')); };
  console.log = () => undefined;
  console.error = () => undefined;
  try {
    const release = installConsoleCapture(log);
    console.warn('Local voice: bridge stopped, token=abc-secret-1');
    console.log('[AI Decision] Transcript: "bật đèn" | Intent: "led_on" | Reply: "Đã bật."');
    console.error(new Error('boom'));
    release();
    console.warn('after release');
  } finally { Object.assign(console, original); }
  assert.equal(printed[0], 'Local voice: bridge stopped, token=abc-secret-1', 'the terminal still gets the original line');
  const lines = log.all();
  assert.equal(lines.length, 3, 'nothing recorded after release');
  assert.deepEqual(lines.map(l => [l.level, l.source]), [['warn', 'bridge'], ['info', 'voice'], ['error', 'backend']]);
  assert.equal(lines[0].message.includes('abc-secret-1'), false);
  assert.equal(lines[1].private, true, 'conversation content is marked private');
  for (let i = 0; i < 10; i++) log.record('info', `line ${i}`);
  assert.equal(log.all().length, 5);
  assert.equal(log.all()[4].message, 'line 9');
  assert.deepEqual(classify('Heartbeat timeout for AA:BB:CC:DD:EE:FF: no pong/message in 15 s'), { source: 'esp32', private: false, deviceId: 'AA:BB:CC:DD:EE:FF' });
  assert.equal(classify('[Ollama] Sẵn sàng').source, 'ollama');
  assert.equal(classify('TTS slow/failed: x').source, 'tts');
});

// ------------------------------------------------------------------ service over the database

function clean(t: test.TestContext) {
  t.after(() => { process.env = { ...env }; });
  for (const key of ['DATABASE_URL', 'OWNER_USERNAME', 'AUTH_JWT_SECRET', 'AIOT_LOG_DIR', 'AIOT_DEMO']) delete process.env[key];
  process.env.AIOT_LOG_STATUS = 'false';
}

async function boot(t: test.TestContext) {
  process.env.AUTH_DB_FILE = ':memory:';
  const auth = new AuthService();
  await auth.ready();
  let presence: (deviceId: string, online: boolean) => void = () => {};
  const bootListeners: Array<() => void> = [];
  const gateway = {
    onPresence(listener: typeof presence) { presence = listener; },
    diagnostics: { onBoot(listener: () => void) { bootListeners.push(listener); return () => undefined; } },
  } as unknown as AiotGateway;
  const database = new DatabaseService(auth);
  const events = new LiveEvents();
  const seen: LiveEvent[] = [];
  events.subscribe(event => { if (event.type === 'log.line') seen.push(event); });
  const logs = new LogsService(database, events, auth, gateway);
  logs.onModuleInit();
  await logs.onApplicationBootstrap();
  t.after(async () => { await logs.onModuleDestroy(); await auth.onModuleDestroy(); });
  const db = await database.dataSource();
  return { auth, db, logs, events, seen, presence: (id: string, online: boolean) => presence(id, online) };
}

const page = (logs: LogsService, raw: Record<string, unknown>) => logs.list(parseLogQuery(raw));

test('search keeps working after sql.js export() (autoSave after each write drops user functions such as aiot_lower)', async t => {
  clean(t);
  const { db, logs } = await boot(t);
  await db.getRepository('AuditLog').insert([
    { id: 'u1', at: new Date(T0), userId: null, username: 'chu', source: 'web', action: 'chat', deviceId: 'esp-1', detail: 'TRỜI MƯA PHÙN', result: 'ok', ip: '' },
  ]);
  const search = async () => (await page(logs, { tab: 'actions', q: 'mưa phùn' })).items.map(i => i.id);
  assert.deepEqual(await search(), ['audit:u1'], 'Unicode-aware lower() (SQLite LOWER only folds ASCII)');
  // What TypeORM's sql.js autoSave does after every write on a file database.
  (db.driver as unknown as { databaseConnection: { export(): Uint8Array } }).databaseConnection.export();
  assert.deepEqual(await search(), ['audit:u1'], 'no "no such function: aiot_lower" after export()');
  (db.driver as unknown as { databaseConnection: { export(): Uint8Array } }).databaseConnection.export();
  assert.deepEqual((await page(logs, { tab: 'device', q: 'mưa phùn' })).items, []);
  assert.deepEqual(await search(), ['audit:u1']);
});

test('actions tab: audit, schedule runs, rule runs and alerts merged newest first; cursor pages cover everything once', async t => {
  clean(t);
  const { db, logs } = await boot(t);
  const at = (m: number) => new Date(T0 + m * MIN);
  await db.getRepository('AuditLog').insert([
    { id: 'a1', at: at(1), userId: null, username: 'chu', source: 'web', action: 'led:on', deviceId: 'esp-1', detail: '', result: 'ok', ip: '10.0.0.2' },
    { id: 'a2', at: at(5), userId: null, username: 'chu', source: 'app', action: 'led:off', deviceId: 'esp-1', detail: 'LED acknowledgement timed out', result: 'error', ip: '' },
    { id: 'a3', at: at(5), userId: null, username: 'la', source: 'web', action: 'auth:login', deviceId: null, detail: 'password=hunter2 token=tk-secret-123', result: 'denied', ip: '' },
    { id: 'a4', at: at(9), userId: null, username: 'voice', source: 'voice', action: 'chat', deviceId: 'esp-1', detail: 'Bật đèn -> led_on', result: 'ok', ip: '' },
  ]);
  await db.getRepository('WebScheduleRun').insert([
    { id: 's1@1', scheduleId: 's1', deviceId: 'esp-1', action: 'led_on', dueAt: at(5), startedAt: at(5), finishedAt: at(5), result: 'ok', detail: null },
    { id: 's1@2', scheduleId: 's1', deviceId: 'esp-1', action: 'led_off', dueAt: at(7), startedAt: at(7), finishedAt: null, result: 'failed', detail: 'ESP32 offline' },
  ]);
  await db.getRepository('WebRuleRun').insert([
    { id: 'r1@1', ruleId: 'r1', deviceId: 'esp-1', trigger: 'Độ ẩm 86 % > 85 %', triggeredAt: at(3), finishedAt: at(3), result: 'unconfirmed', detail: null, ledConfirmed: false },
  ]);
  await db.getRepository('WebAlertEvent').insert([
    { id: 'al1', deviceId: 'esp-1', kind: 'humidity_high', state: 'closed', message: 'Độ ẩm cao', value: 88, threshold: 85, openedAt: at(2), closedAt: at(8),
      closeValue: 80, closeReason: 'recovered', delivery: 'in_app', deliveredAt: at(2) },
  ]);

  const all = await page(logs, { tab: 'actions', limit: '100' });
  assert.deepEqual(all.items.map(i => i.id), ['audit:a4', 'alert-close:al1', 'sched:s1@2', 'sched:s1@1', 'audit:a3', 'audit:a2', 'rule:r1@1', 'alert-open:al1', 'audit:a1']);
  assert.equal(all.nextCursor, null);
  const login = all.items.find(i => i.id === 'audit:a3')!;
  assert.deepEqual([login.level, login.message, login.actor, login.source], ['warn', 'Đăng nhập', 'la', 'web']);
  assert.equal(login.detail!.includes('hunter2') || login.detail!.includes('tk-secret-123'), false, 'redacted');
  assert.equal(all.items.find(i => i.id === 'sched:s1@2')!.level, 'error');
  assert.equal(all.items.find(i => i.id === 'rule:r1@1')!.level, 'warn');

  // Pages of 2: same order, no duplicates, nothing missing (equal times across sources included).
  const ids: string[] = [];
  let cursor: string | null | undefined;
  for (let n = 0; n < 10; n++) {
    const p = await page(logs, { tab: 'actions', limit: '2', ...(cursor ? { cursor } : {}) });
    assert.ok(p.items.length <= 2);
    ids.push(...p.items.map(i => i.id));
    cursor = p.nextCursor;
    if (!cursor) break;
  }
  assert.deepEqual(ids, all.items.map(i => i.id));

  // Filters.
  assert.deepEqual((await page(logs, { tab: 'actions', level: 'error' })).items.map(i => i.id), ['sched:s1@2', 'audit:a2']);
  assert.deepEqual((await page(logs, { tab: 'actions', source: 'schedule,rule' })).items.map(i => i.id), ['sched:s1@2', 'sched:s1@1', 'rule:r1@1']);
  assert.deepEqual((await page(logs, { tab: 'actions', source: 'voice' })).items.map(i => i.id), ['audit:a4']);
  assert.deepEqual((await page(logs, { tab: 'actions', from: at(5).toISOString(), to: at(7).toISOString() })).items.map(i => i.id),
    ['sched:s1@2', 'sched:s1@1', 'audit:a3', 'audit:a2']);
  // Search: label ("Bật đèn" finds led:on), raw text, built words ("lịch"); a hidden secret is not searchable.
  assert.deepEqual((await page(logs, { tab: 'actions', q: 'bật đèn' })).items.map(i => i.id), ['audit:a4', 'sched:s1@1', 'audit:a1']);
  assert.deepEqual((await page(logs, { tab: 'actions', q: 'lịch' })).items.map(i => i.id), ['sched:s1@2', 'sched:s1@1']);
  assert.deepEqual((await page(logs, { tab: 'actions', q: 'độ ẩm' })).items.map(i => i.id), ['alert-close:al1', 'rule:r1@1', 'alert-open:al1']);
  assert.deepEqual((await page(logs, { tab: 'actions', q: 'hunter2' })).items, []);
  assert.deepEqual((await page(logs, { tab: 'actions', q: '50%_' })).items, [], 'LIKE wildcards are literal');

  // Follow: only what is newer than the first page.
  const first = await page(logs, { tab: 'actions', limit: '3' });
  assert.equal((await page(logs, { tab: 'actions', newer: first.followCursor })).items.length, 0);
  await db.getRepository('AuditLog').insert({ id: 'a5', at: at(10), userId: null, username: 'chu', source: 'web', action: 'music:play', deviceId: 'esp-1', detail: 'x', result: 'ok', ip: '' });
  const next = await page(logs, { tab: 'actions', newer: first.followCursor });
  assert.deepEqual(next.items.map(i => [i.id, i.message]), [['audit:a5', 'Phát nhạc']]);
  assert.equal(next.more, false);
  assert.equal((await page(logs, { tab: 'actions', newer: next.followCursor })).items.length, 0);
});

test('device tab: connection events with the disconnect reason, ACK timeouts from the audit trail, restarts with reset reason', async t => {
  clean(t);
  const { db, logs, auth, presence, seen } = await boot(t);
  console.log('WebSocket connected from 192.168.1.23');
  presence('AA:BB:CC:DD:EE:01', true);
  console.warn('Heartbeat timeout for AA:BB:CC:DD:EE:01: no pong/message in 15 s');
  console.log('WebSocket closed for AA:BB:CC:DD:EE:01: 1006  after 42 s');
  presence('AA:BB:CC:DD:EE:01', false);
  await auth.audit({ username: 'chu', source: 'web', action: 'led:on', deviceId: 'AA:BB:CC:DD:EE:01', result: 'error', detail: 'LED acknowledgement timed out' });
  await logs.idle();
  await db.getRepository('WebDeviceBoot').insert([
    { id: 'b1', deviceId: 'AA:BB:CC:DD:EE:01', bootAt: new Date(Date.now() - 5000), resetReason: 9, previousUptimeMs: 60_000, observedAt: new Date(Date.now() + 1000) },
    { id: 'b2', deviceId: 'AA:BB:CC:DD:EE:01', bootAt: new Date(Date.now() - 9000), resetReason: 1, previousUptimeMs: null, observedAt: new Date(Date.now() - 60 * MIN) },
  ]);

  const items = (await page(logs, { tab: 'device' })).items;
  // Deterministic order: (time desc, id desc); the three events above happen in the same ms, recorded 1 ms apart in order.
  const keys = items.map(i => [Date.parse(i.at), i.id] as const);
  assert.deepEqual(keys, [...keys].sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)));
  assert.equal(new Set(keys.map(k => k[0])).size, keys.length, 'no two device rows share a time');
  assert.deepEqual(items.map(i => [i.source, i.level, i.message]), [
    ['boot', 'error', 'ESP32 khởi động lại: Sụt nguồn (brownout)'],
    ['ack', 'warn', 'ESP32 không xác nhận lệnh (quá thời gian)'],
    ['connection', 'warn', 'ESP32 mất kết nối'],
    ['connection', 'info', 'ESP32 đã kết nối'],
    ['boot', 'info', 'ESP32 khởi động lại: Bật nguồn'],
  ]);
  assert.match(items[2].detail!, /Mất nhịp tim \(15 giây không phản hồi\) · mã 1006 \(đứt đột ngột.*\) · đã kết nối 42 giây/);
  assert.equal(items[3].detail, 'Kết nối từ 192.168.1.23');
  assert.equal(items[1].detail, 'Bật đèn: ESP32 không xác nhận trong thời gian chờ');
  assert.deepEqual((await page(logs, { tab: 'device', source: 'boot', level: 'error' })).items.map(i => i.id), ['boot:b1']);
  assert.deepEqual((await page(logs, { tab: 'device', level: 'info' })).items.map(i => i.source), ['connection', 'boot']);
  assert.deepEqual((await page(logs, { tab: 'device', q: 'mất kết nối' })).items.length, 1);
  assert.deepEqual((await page(logs, { tab: 'device', deviceId: 'other' })).items, []);

  // Live: one throttled notice per tab, no content, deviceId null (owner channel only).
  await until(() => seen.some(e => e.refId === 'device') && seen.some(e => e.refId === 'actions'));
  assert.ok(seen.every(e => e.deviceId === null && Object.keys(e).sort().join() === 'at,deviceId,eventId,refId,type'));
});

test('system tab: console lines with filters, search, follow; live notices are throttled', async t => {
  clean(t);
  const { logs, seen } = await boot(t);
  logs.log.clear();
  const started = seen.length;
  console.log('[AIoT] Server is listening at http://0.0.0.0:3100');
  console.warn('TTS slow/failed: timeout');
  console.error('Local voice bridge exited (1).');
  for (let i = 0; i < 5; i++) console.log(`burst ${i}`);
  const all = await page(logs, { tab: 'system' });
  assert.deepEqual(all.items.slice(0, 3).map(i => i.message), ['burst 4', 'burst 3', 'burst 2']);
  assert.deepEqual((await page(logs, { tab: 'system', level: 'warn,error' })).items.map(i => i.source), ['bridge', 'tts']);
  assert.deepEqual((await page(logs, { tab: 'system', source: 'tts' })).items.length, 1);
  assert.deepEqual((await page(logs, { tab: 'system', q: 'LISTENING' })).items.length, 1);
  const first = await page(logs, { tab: 'system', limit: '3' });
  assert.ok(first.nextCursor);
  const older = await page(logs, { tab: 'system', limit: '100', cursor: first.nextCursor });
  assert.equal(older.items.length, all.items.length - 3);
  console.log('after follow');
  const followed = await page(logs, { tab: 'system', newer: first.followCursor });
  assert.deepEqual(followed.items.map(i => i.message), ['after follow']);
  await until(() => seen.length > started);
  await sleep(300);
  assert.equal(seen.slice(started).filter(e => e.refId === 'system').length, 1, 'one notice for the whole burst');
});

test('log files through the service: AIOT_LOG_DIR only, newest line first, redacted, cursor', async t => {
  clean(t);
  const dir = mkdtempSync(join(tmpdir(), 'aiot-logdir-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'voice-bridge.log'), [
    '2026-12-03T08:00:00Z INFO bridge ready', '2026-12-03T08:01:00Z WARNING slow tts', '2026-12-03T08:02:00Z ERROR crash api_key=sk-live-123456',
  ].join('\n'));
  process.env.AIOT_LOG_DIR = dir;
  const { logs } = await boot(t);
  assert.deepEqual((await logs.files()).map(f => f.name), ['voice-bridge.log']);
  const first = await logs.readFile('voice-bridge.log', { limit: '2' });
  assert.deepEqual(first.items.map(i => i.level), ['error', 'warn']);
  assert.equal(first.items[0].at, '2026-12-03T08:02:00.000Z');
  assert.equal(first.items[0].message.includes('sk-live-123456'), false);
  const rest = await logs.readFile('voice-bridge.log', { cursor: first.nextCursor });
  assert.deepEqual(rest.items.map(i => i.message), ['2026-12-03T08:00:00Z INFO bridge ready']);
  assert.equal(rest.nextCursor, null);
  assert.deepEqual((await logs.readFile('voice-bridge.log', { level: 'warn' })).items.length, 1);
  await assert.rejects(logs.readFile('../voice-bridge.log', {}), (e: any) => e.getStatus() === 404);
});

test('demo: sample rows for actions and device tabs (once), sample lines in the system buffer', async t => {
  clean(t);
  const { db, logs } = await boot(t);
  const now = Date.now();
  assert.equal(await seedDemoLogs(db, logs.log, now), true);
  assert.equal(await seedDemoLogs(db, logs.log, now), false, 'rows only once');
  const device = await page(logs, { tab: 'device', limit: '100' });
  assert.equal(device.items.length, demoDeviceEvents(now).length + demoBoots(now).length);
  assert.ok(device.items.some(i => i.source === 'ack') && device.items.some(i => i.source === 'boot' && i.level === 'error'));
  const actions = await page(logs, { tab: 'actions', limit: '100' });
  assert.ok(actions.items.length >= demoAudit(now, 'demo').length);
  assert.ok(actions.items.some(i => i.level === 'error') && actions.items.some(i => i.level === 'warn'));
  const system = await page(logs, { tab: 'system', limit: '100' });
  for (const source of ['bridge', 'ollama', 'tts', 'esp32', 'voice']) assert.ok(system.items.some(i => i.source === source), source);
  assert.ok(system.items.some(i => i.level === 'error'));
});

// ------------------------------------------------------------------ HTTP guard and /api/live (real AuthGuard and LiveHub, no voice/LLM)

test('HTTP and live: visitors and bad tokens 401, other accounts 403, the owner 200; log.line reaches the owner only, without content', async t => {
  clean(t);
  process.env.AUTH_DB_FILE = ':memory:';
  @Module({
    controllers: [LogsController, LiveEventsController],
    providers: [AuthService, DatabaseService, LiveEvents, LogsService,
      { provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_FILTER, useClass: WebExceptionFilter }],
  })
  class LogsApp {}
  // Clean-up order matters: sockets and the hub first, then the server (it waits for open sockets).
  const cleanups: Array<() => unknown> = [];
  t.after(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); });
  const { app, url } = await bootApp({ after: fn => { cleanups.push(fn); } }, LogsApp);
  const auth = app.get(AuthService);
  await auth.setup({ username: 'chu-lg', password: 'owner-pass-123' });
  const owner = await auth.login('chu-lg', 'owner-pass-123');
  // A member account the owner created (role admin): signed in, but Nhật ký is the owner's alone.
  await auth.createUser((await auth.authenticate(owner.accessToken))!, { username: 'ban-lg', password: 'member-pass-123', displayName: 'Bạn' });
  const member = await auth.login('ban-lg', 'member-pass-123');
  assert.equal(member.user.role, 'admin');
  for (const path of ['/api/logs', '/api/logs?tab=system', '/api/logs.csv', '/api/logs/meta', '/api/logs/files/backend.log']) {
    assert.equal((await call(`${url}${path}`)).status, 401, path);
    assert.equal((await call(`${url}${path}`, { headers: { Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.garbage' } })).status, 401, path);
    const denied = await call(`${url}${path}`, { headers: { Authorization: `Bearer ${member.accessToken}` } });
    assert.deepEqual([denied.status, denied.body?.code], [403, 'FORBIDDEN'], path);
  }
  const bearer = { Authorization: `Bearer ${owner.accessToken}` };
  const csv = await call(`${url}/api/logs.csv?tab=actions`, { headers: bearer });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type')!, /text\/csv/);
  assert.match(csv.headers.get('content-disposition')!, /nhat-ky-actions-/);
  assert.equal((await call(`${url}/api/logs?limit=101`, { headers: bearer })).status, 400);
  assert.equal((await call(`${url}/api/logs/files/..%2F..%2F.env`, { headers: bearer })).status, 404);
  const meta = await call(`${url}/api/logs/meta`, { headers: bearer });
  assert.deepEqual(Object.keys(meta.body.tabs), ['actions', 'device', 'system']);

  // The real LiveHub on the same server; the device list is not what this test is about.
  const devices = { visibleDevices: async () => [], publicDevices: async () => [] } as unknown as DevicesService;
  const hub = new LiveHub(auth, devices, app.get(LiveEvents));
  hub.attach(app.getHttpServer());
  cleanups.push(() => hub.onModuleDestroy());
  const port = new URL(url).port;
  const open = async (hello: unknown) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live`);
    const messages: any[] = [];
    ws.on('message', data => messages.push(JSON.parse(data.toString())));
    await new Promise(done => ws.once('open', done));
    ws.send(JSON.stringify(hello));
    cleanups.push(() => ws.terminate());
    await until(() => messages.some(m => m.type === 'ready'));
    return messages;
  };
  // A cursor before the notice, so GET /api/live/events can replay it.
  const firstEvent = app.get(LiveEvents).publish({ type: 'settings.changed', deviceId: null }).eventId;
  const guest = await open({ type: 'guest' });
  const signedIn = await open({ type: 'auth', token: owner.accessToken });
  const memberSocket = await open({ type: 'auth', token: member.accessToken });
  console.warn('[Test] một dòng log mới, token=tk-live-secret');
  await until(() => signedIn.some(m => m.type === 'event' && m.event.type === 'log.line' && m.event.refId === 'system'));
  await sleep(200);
  assert.equal(guest.some(m => m.type === 'event'), false, 'visitors never get events');
  assert.equal(memberSocket.some(m => m.type === 'event' && m.event.type === 'log.line'), false, 'other accounts never get log.line');
  // Catching up after a reconnect: the owner's page has the notice, the member's does not.
  const since = (token: string) => call(`${url}/api/live/events?after=${encodeURIComponent(firstEvent)}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.ok((await since(owner.accessToken)).body.events.some((e: any) => e.type === 'log.line'));
  assert.equal((await since(member.accessToken)).body.events.some((e: any) => e.type === 'log.line'), false);
  assert.equal(JSON.stringify(signedIn).includes('tk-live-secret'), false, 'the notice carries no content');
  const lines = await call(`${url}/api/logs?tab=system&q=${encodeURIComponent('một dòng log mới')}`, { headers: bearer });
  assert.equal(lines.status, 200);
  assert.equal(lines.body.items.length, 1);
  assert.equal(lines.body.items[0].message.includes('tk-live-secret'), false);
});
