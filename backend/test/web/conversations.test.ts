import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { AuthService } from '../../src/auth/auth.service';
import { AiotGateway } from '../../src/aiot/aiot.gateway';
import type { AiotService, DecisionValue, TurnOptions } from '../../src/aiot/aiot.service';
import { CONTEXT_TURNS, HistoryStore } from '../../src/aiot/history';
import type { ChatLog } from '../../src/aiot/entities/chat-log.entity';
import { DatabaseService } from '../../src/web/db/database.service';
import { LiveEvents } from '../../src/web/live/live-events';
import { ConversationsController } from '../../src/web/conversations/conversations.controller';
import { decodeCursor, parseConversationQuery } from '../../src/web/conversations/query';

process.env.AUTH_DB_FILE = ':memory:';
delete process.env.DATABASE_URL;
delete process.env.OWNER_USERNAME;

async function setup(t: test.TestContext) {
  const auth = new AuthService();
  await auth.ready();
  const events = new LiveEvents();
  const history = new HistoryStore(new DatabaseService(auth), events);
  await history.onModuleInit();
  t.after(async () => { await history.onModuleDestroy(); await auth.onModuleDestroy(); });
  const { db } = await auth.storage();
  return { auth, events, history, repo: db.getRepository<ChatLog>('ChatLog') };
}

const row = (id: string, at: number, patch: Partial<ChatLog> = {}): ChatLog => ({
  id, deviceId: 'esp-1', transcript: `câu ${id}`, reply: `trả lời ${id}`, intent: 'chat', createdAt: new Date(at),
  source: 'keyboard', provider: 'rules', outcome: 'ok', asrMs: null, llmMs: null, ttsMs: null, totalMs: 10, firstAudioMs: null, ...patch,
});

async function until(check: () => boolean | Promise<boolean>, timeout = 6000) {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeout) throw new Error('Timed out');
    await sleep(10);
  }
}

test('pages are stable when turns share a timestamp (newest first, then id) and the cursor never repeats or skips', async t => {
  const { history, repo } = await setup(t);
  const T = Date.UTC(2026, 11, 2, 8, 0, 0, 123);
  // 7 turns, 5 of them at the very same millisecond, inserted out of order.
  const rows = [row('c', T), row('a', T), row('e', T), row('old', T - 60_000), row('b', T), row('d', T), row('new', T + 1)];
  await repo.insert(rows);
  const seen: string[] = [];
  let after: { at: number; id: string } | undefined;
  for (let page = 0; page < 10; page++) {
    const result = await history.search('esp-1', { limit: 2, after });
    seen.push(...result.items.map(item => item.id));
    if (!result.more) break;
    const last = result.items.at(-1)!;
    after = { at: last.createdAt.getTime(), id: last.id };
  }
  assert.deepEqual(seen, ['new', 'e', 'd', 'c', 'b', 'a', 'old']);

  // The same through the controller and its cursor string.
  const controller = new ConversationsController(history);
  const first = await controller.list('esp-1', { limit: '3' });
  assert.deepEqual(first.items.map(i => i.id), ['new', 'e', 'd']);
  assert.deepEqual(decodeCursor(first.nextCursor!), { at: T, id: 'd' });
  const second = await controller.list('esp-1', { limit: '3', cursor: first.nextCursor! });
  assert.deepEqual(second.items.map(i => i.id), ['c', 'b', 'a']);
  const third = await controller.list('esp-1', { limit: '3', cursor: second.nextCursor! });
  assert.deepEqual(third.items.map(i => i.id), ['old']);
  assert.equal(third.nextCursor, null);
  assert.equal(first.items[0].at, new Date(T + 1).toISOString());
});

test('filters: words (transcript or reply, % and _ taken literally), intent, source, time range; other devices never leak', async t => {
  const { history, repo } = await setup(t);
  const T = Date.UTC(2026, 11, 1, 0, 0);
  const H = 3_600_000;
  await repo.insert([
    row('1', T, { transcript: 'Bật đèn giúp em', intent: 'led_on', source: 'keyboard' }),
    row('2', T + H, { transcript: 'mấy giờ rồi', reply: 'Bây giờ là 7 giờ', intent: 'time', source: 'mic' }),
    row('3', T + 2 * H, { transcript: 'tắt đèn', intent: 'led_off', source: 'mic' }),
    row('4', T + 3 * H, { transcript: 'giảm 50% độ sáng', intent: 'led_style', source: 'keyboard' }),
    row('x', T + H, { deviceId: 'other', transcript: 'Bật đèn phòng khác', intent: 'led_on' }),
  ]);
  const ids = async (raw: Record<string, string>) =>
    (await history.search('esp-1', parseConversationQuery(raw))).items.map(item => item.id);
  assert.deepEqual(await ids({ q: 'đèn' }), ['3', '1']);
  assert.deepEqual(await ids({ q: 'BẬT' }), ['1'], 'case-insensitive');
  assert.deepEqual(await ids({ q: '7 giờ' }), ['2'], 'searches the reply too');
  assert.deepEqual(await ids({ q: '50%' }), ['4']);
  assert.deepEqual(await ids({ q: '%' }), ['4'], '% is a literal character');
  assert.deepEqual(await ids({ intent: 'led_on' }), ['1']);
  assert.deepEqual(await ids({ source: 'mic' }), ['3', '2']);
  assert.deepEqual(await ids({ from: new Date(T + H).toISOString(), to: new Date(T + 2 * H).toISOString() }), ['3', '2']);
  assert.deepEqual(await ids({ q: 'đèn', source: 'keyboard' }), ['1']);
});

test('query validation: limit 1..100 (default 30), source, dates, cursor', () => {
  assert.equal(parseConversationQuery({}).limit, 30);
  assert.equal(parseConversationQuery({ limit: '100' }).limit, 100);
  for (const bad of [{ limit: '0' }, { limit: '101' }, { limit: '2.5' }, { source: 'phone' }, { from: 'hôm qua' },
    { from: '2026-12-02T00:00:00Z', to: '2026-12-01T00:00:00Z' }, { cursor: 'rác' }, { intent: 'DROP TABLE' }, { q: 'x'.repeat(201) }]) {
    assert.throws(() => parseConversationQuery(bad), (error: any) => error.code === 'VALIDATION', JSON.stringify(bad));
  }
});

test('the AI context window stays the last 5 answered turns, oldest first (failed turns are not context)', async t => {
  for (const mode of ['sqlite', 'memory'] as const) {
    const history = mode === 'sqlite' ? (await setup(t)).history : new HistoryStore();
    for (let i = 1; i <= 7; i++) {
      await history.add('esp-1', `câu ${i}`, `trả lời ${i}`, 'chat', { source: 'keyboard', outcome: 'ok' });
      await sleep(2);
    }
    await history.add('esp-1', 'bật đèn', '', 'led_on', { source: 'keyboard', outcome: 'failed' });
    await history.add('esp-2', 'thiết bị khác', 'x', 'chat', { outcome: 'ok' });
    const recent = await history.recent('esp-1');
    assert.equal(recent.length, CONTEXT_TURNS, mode);
    assert.deepEqual(recent.map(r => r.transcript), ['câu 3', 'câu 4', 'câu 5', 'câu 6', 'câu 7'], mode);
    assert.ok(recent.every(r => r.reply.startsWith('trả lời')), mode);
    // The failed turn is still listed for the owner.
    const listed = await history.search('esp-1', { limit: 30 });
    assert.equal(listed.items[0].outcome, 'failed', mode);
    assert.equal(listed.items.length, 8, mode);
  }
});

test('add publishes conversation.created with the turn id; finish fills speech timings later', async t => {
  const { history, events } = await setup(t);
  const seen: any[] = [];
  events.subscribe(event => seen.push(event));
  const id = await history.add('esp-1', 'xin chào', 'chào đại ca', 'chat', { source: 'mic', asrMs: 300, llmMs: 500, totalMs: 900 });
  assert.deepEqual(seen.map(e => [e.type, e.deviceId, e.refId]), [['conversation.created', 'esp-1', id]]);
  await history.finish(id, { outcome: 'ok', ttsMs: 700, firstAudioMs: 1200 });
  const [item] = (await history.search('esp-1', { limit: 1 })).items;
  assert.deepEqual([item.asrMs, item.llmMs, item.ttsMs, item.totalMs, item.firstAudioMs, item.outcome], [300, 500, 700, 900, 1200, 'ok']);
});

test('gateway records typed and spoken turns with source, provider, outcome and per-stage times (no ASR when typed)', async t => {
  process.env.DEVICE_TOKEN = 'conversation-test-token-with-at-least-24-characters';
  const { history } = await setup(t);
  const fakeAi = {
    async analyzeText(text: string, _s: unknown, _h: unknown, _t: unknown, _sig: unknown, _l: unknown, options: TurnOptions): Promise<DecisionValue> {
      await sleep(30);
      Object.assign(options.timing!, { llmMs: 30, provider: 'ollama:qwen-test' });
      return { transcript: text, language: 'vi', intent: 'led_off', reply: 'Em đã tắt đèn.', trackId: '' };
    },
    async analyze(_pcm: Buffer, _s: unknown, _h: unknown, _t: unknown, _sig: unknown, _l: unknown, options: TurnOptions): Promise<DecisionValue> {
      Object.assign(options.timing!, { asrMs: 120, provider: 'rules' });
      return { transcript: 'mấy giờ rồi', language: 'vi', intent: 'time', reply: 'Bảy giờ.', trackId: '' };
    },
    async speak() { await sleep(40); return Buffer.alloc(3200); },
    wakeRequired: () => false,
  };
  const http = createServer(), gateway = new AiotGateway(fakeAi as unknown as AiotService, history);
  gateway.attach(http); http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { gateway.onModuleDestroy(); await new Promise<void>(resolve => http.close(() => resolve())); });
  const ws = new WebSocket(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/aiot`,
    { headers: { Authorization: `Bearer ${process.env.DEVICE_TOKEN}` } });
  const messages: any[] = [];
  let ack = true;
  ws.on('message', (data, binary) => {
    if (binary) return;
    const message = JSON.parse(data.toString()); messages.push(message);
    if (message.type === 'command' && ack) ws.send(JSON.stringify({ type: 'ack', id: message.id, device: 'led', action: message.action, enabled: message.action === 'on' }));
    if (message.type === 'audio_end') ws.send(JSON.stringify({ type: 'playback_done', id: message.id }));
  });
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'hello', device_id: 'esp-1', audio: { format: 'pcm_s16le', sample_rate: 16000, channels: 1 } }));
  await until(() => messages.some(m => m.state === 'listening'));

  const typed = await gateway.submitDashboardText('esp-1', 'tắt đèn');
  assert.ok(typed.conversationId, 'the typed command answer carries the conversation id');
  await until(async () => (await history.search('esp-1', { limit: 1 })).items[0]?.outcome === 'ok' &&
    (await history.search('esp-1', { limit: 1 })).items[0]?.firstAudioMs !== null);
  const [row1] = (await history.search('esp-1', { limit: 1 })).items;
  assert.equal(row1.id, typed.conversationId);
  assert.equal(row1.source, 'keyboard');
  assert.equal(row1.provider, 'ollama:qwen-test');
  assert.equal(row1.asrMs, null, 'typed: no ASR');
  assert.equal(row1.llmMs, 30);
  assert.ok(row1.ttsMs! >= 30, `tts ${row1.ttsMs}`);
  assert.ok(row1.totalMs! >= 30, `total ${row1.totalMs}`);
  assert.ok(row1.firstAudioMs! >= row1.totalMs!, 'first audio comes after the answer is shown');
  assert.ok(row1.totalMs! < row1.llmMs! + row1.ttsMs! + 1000, 'TTS runs while the LED waits: stages are not simply added');
  await until(() => messages.filter(m => m.state === 'listening').length >= 2);

  // A typed command whose LED never gets its ACK: logged as failed, without a reply, outside the AI context.
  process.env.LED_ACK_TIMEOUT_MS = '300'; process.env.LED_ACK_RESEND_MS = '100';
  t.after(() => { delete process.env.LED_ACK_TIMEOUT_MS; delete process.env.LED_ACK_RESEND_MS; });
  ack = false;
  await assert.rejects(gateway.submitDashboardText('esp-1', 'tắt đèn lần nữa'));
  await until(async () => (await history.search('esp-1', { limit: 1 })).items[0]?.transcript === 'tắt đèn lần nữa');
  const [failed] = (await history.search('esp-1', { limit: 1 })).items;
  assert.deepEqual([failed.reply, failed.intent, failed.source, failed.outcome], ['', 'led_off', 'keyboard', 'failed']);
  assert.deepEqual((await history.recent('esp-1')).map(r => r.transcript), ['tắt đèn']);

  // A spoken turn: source mic, ASR measured, code rules (no model time).
  ack = true;
  await until(() => messages.filter(m => m.state === 'listening').length >= 3);
  await sleep(1600);
  const voice = Buffer.alloc(640);
  for (let i = 0; i < 320; i++) voice.writeInt16LE(i % 2 ? 2000 : -2000, i * 2);
  for (let i = 0; i < 12; i++) ws.send(voice);
  for (let i = 0; i < 66; i++) ws.send(Buffer.alloc(640));
  await until(async () => (await history.search('esp-1', { limit: 1 })).items[0]?.transcript === 'mấy giờ rồi');
  const [spoken] = (await history.search('esp-1', { limit: 1 })).items;
  assert.deepEqual([spoken.source, spoken.provider, spoken.asrMs, spoken.llmMs, spoken.intent], ['mic', 'rules', 120, null, 'time']);
  ws.close();
});
