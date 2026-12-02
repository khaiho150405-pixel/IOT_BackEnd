import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { AuthService } from '../../src/auth/auth.service';
import { AiotGateway } from '../../src/aiot/aiot.gateway';
import { AiotService } from '../../src/aiot/aiot.service';
import type { AssistantConfig } from '../../src/aiot/aiot.service';
import { HistoryStore } from '../../src/aiot/history';
import { DatabaseService } from '../../src/web/db/database.service';
import { LiveEvents } from '../../src/web/live/live-events';
import { AssistantSettingsService } from '../../src/web/assistant-settings/assistant-settings.service';
import { defaultValues, effectiveProvider, parsePatch, toConfig } from '../../src/web/assistant-settings/settings';
import type { AssistantValues, ProviderFacts } from '../../src/web/assistant-settings/settings';
import { ServiceProbes } from '../../src/web/system/probes';
import { startOllamaStub } from '../support/stubs/ollama';
import { startVoiceBridgeStub } from '../support/stubs/voice-bridge';
import { personas, request, startApp } from '../security/app';

const ENV = ['AUTH_DB_FILE', 'DATABASE_URL', 'OWNER_USERNAME', 'AI_PROVIDER', 'OLLAMA_URL', 'LOCAL_VOICE_BRIDGE_URL', 'LOCAL_LLM_MODEL',
  'WAKE_WORDS', 'WAKE_WORD', 'ASR_MIN_CONFIDENCE', 'GEMINI_API_KEY', 'LOCAL_ASR_ENGINE', 'DEVICE_TOKEN', 'LOCAL_PIPER_MODEL'];
function cleanEnv(t: test.TestContext) {
  const saved = Object.fromEntries(ENV.map(name => [name, process.env[name]]));
  for (const name of ENV) delete process.env[name];
  t.after(() => { for (const name of ENV) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; });
}

const BASE: AssistantValues = { wakeWordEnabled: true, wakeNames: ['trợ lý'], provider: 'qwen', voice: '', fallbackEnabled: false, asrMinConfidence: null };

async function until(check: () => boolean | Promise<boolean>, timeout = 8000) {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeout) throw new Error('Timed out');
    await sleep(10);
  }
}

test('PATCH body: names, voice per provider, threshold range and unknown fields are checked (400 VALIDATION)', () => {
  const bad = (body: unknown, words: RegExp) => assert.throws(() => parsePatch(BASE, body),
    (error: any) => error.getStatus() === 400 && error.getResponse().code === 'VALIDATION' && words.test(error.getResponse().message));
  bad({}, /version/);
  bad({ version: 0, wakeNames: [] }, /ít nhất một/);
  bad({ version: 0, wakeNames: ['a', 'b', 'c', 'd'] }, /Tối đa 3/);
  bad({ version: 0, wakeNames: ['x'] }, /2–30/);
  bad({ version: 0, wakeNames: ['trợ lý<script>'] }, /chữ, số/);
  bad({ version: 0, wakeNames: ['Bông', 'bông'] }, /khác nhau/);
  bad({ version: 0, voice: 'Kore' }, /không dùng được với Qwen/);
  bad({ version: 0, asrMinConfidence: 0.99 }, /asrMinConfidence/);
  bad({ version: 0, geminiApiKey: 'abc' }, /body|Unrecognized|geminiApiKey/i);

  const ok = parsePatch(BASE, { version: 3, wakeNames: ['  Bông   ơi '], asrMinConfidence: 0.7 });
  assert.equal(ok.version, 3);
  assert.deepEqual(ok.values, { ...BASE, wakeNames: ['Bông ơi'], asrMinConfidence: 0.7 });
  // Switching provider without picking a voice resets a voice the new provider does not have.
  const edge = { ...BASE, voice: 'vi-VN-NamMinhNeural' };
  assert.equal(parsePatch(edge, { version: 0, provider: 'gemini' }).values.voice, '');
  assert.equal(parsePatch(BASE, { version: 0, provider: 'gemini', voice: 'Kore' }).values.voice, 'Kore');
  assert.deepEqual(toConfig({ ...BASE, wakeNames: ['trợ lý', 'bông'], provider: 'gemini', voice: 'Kore', fallbackEnabled: true }),
    { provider: 'gemini', wakeWordEnabled: true, wakeWords: 'trợ lý|bông', voice: 'Kore', fallback: true, asrMinConfidence: null });
});

test('defaults follow .env until the owner saves (no behaviour change after upgrading)', t => {
  cleanEnv(t);
  assert.deepEqual(defaultValues(), BASE);
  Object.assign(process.env, { AI_PROVIDER: 'gemini', WAKE_WORDS: 'Bông, trợ lý', WAKE_WORD: 'off', ASR_MIN_CONFIDENCE: '0.55' });
  assert.deepEqual(defaultValues(), { ...BASE, provider: 'gemini', wakeWordEnabled: false, wakeNames: ['Bông', 'trợ lý'], asrMinConfidence: 0.55 });
});

test('effective provider: what the next turn really uses, and why Gemini or Qwen cannot be used', () => {
  const facts = (patch: Partial<ProviderFacts> = {}, ollama: Partial<ProviderFacts['ollama']> = {}): ProviderFacts =>
    ({ ollama: { reachable: true, modelReady: true, model: 'qwen2.5:3b', ...ollama }, geminiKey: false, now: Date.now(), ...patch });
  const qwen = BASE, gemini = { ...BASE, provider: 'gemini' as const };

  assert.deepEqual([effectiveProvider(qwen, facts()).provider, effectiveProvider(qwen, facts()).reason], ['qwen', null]);
  const down = effectiveProvider(qwen, facts({}, { reachable: false, modelReady: null }));
  assert.equal(down.provider, 'rules');
  assert.match(down.reason!, /Ollama không trả lời/);
  // Cloud fallback only when the owner turned it on, and only with a key.
  assert.equal(effectiveProvider({ ...qwen, fallbackEnabled: true }, facts({ geminiKey: true }, { reachable: false })).provider, 'gemini');
  assert.match(effectiveProvider({ ...qwen, fallbackEnabled: true }, facts({}, { reachable: false })).reason!, /chưa có khóa Gemini/);
  assert.equal(effectiveProvider(qwen, facts({ geminiKey: true }, { reachable: false })).provider, 'rules');
  assert.match(effectiveProvider(qwen, facts({}, { modelReady: false })).reason!, /chưa có model qwen2\.5:3b/);

  const missingKey = effectiveProvider(gemini, facts());
  assert.equal(missingKey.provider, 'none');
  assert.match(missingKey.reason!, /chưa có khóa/);
  assert.match(missingKey.gemini.reason!, /GEMINI_API_KEY/);
  assert.equal(missingKey.gemini.usable, false);
  const local = effectiveProvider({ ...gemini, fallbackEnabled: true }, facts());
  assert.equal(local.provider, 'qwen');
  assert.match(local.reason!, /dự phòng/);
  assert.equal(effectiveProvider({ ...gemini, fallbackEnabled: true }, facts({}, { reachable: false })).provider, 'rules');
  const failing = effectiveProvider(gemini, facts({ geminiKey: true, geminiIssue: { at: Date.now() - 1000, reason: 'Gemini HTTP 429; check model, key and quota' } }));
  assert.equal(failing.provider, 'gemini');
  assert.match(failing.reason!, /HTTP 429/);
  // An old error is no longer reported.
  assert.equal(effectiveProvider(gemini, facts({ geminiKey: true, geminiIssue: { at: Date.now() - 3_600_000, reason: 'x' } })).reason, null);
});

test('saved settings have versions (409 on a stale one), reach the AI at once, publish settings.changed and survive a restart', async t => {
  cleanEnv(t);
  const dir = mkdtempSync(join(tmpdir(), 'aiot-ai-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.AUTH_DB_FILE = join(dir, 'aiot.sqlite');
  process.env.OLLAMA_URL = process.env.LOCAL_VOICE_BRIDGE_URL = 'http://127.0.0.1:9';

  const open = async () => {
    const auth = new AuthService();
    await auth.ready();
    const ai = new AiotService(), events = new LiveEvents();
    const settings = new AssistantSettingsService(new DatabaseService(auth), ai, events, new ServiceProbes());
    await settings.onModuleInit();
    return { auth, ai, events, settings };
  };
  const first = await open();
  const published: { type: string; deviceId: string | null }[] = [];
  first.events.subscribe(event => published.push(event));
  const before = await first.settings.view();
  assert.deepEqual([before.version, before.saved, before.values], [0, false, BASE]);
  assert.equal(first.ai.turnConfig().provider, 'ollama');

  const saved = await first.settings.update({ version: 0, wakeNames: ['Bông'], provider: 'gemini', voice: 'Kore', fallbackEnabled: true, asrMinConfidence: 0.8 });
  assert.deepEqual([saved.version, saved.saved], [1, true]);
  assert.deepEqual(first.ai.turnConfig(), { provider: 'gemini', wakeWordEnabled: true, wakeWords: 'Bông', voice: 'Kore', fallback: true, asrMinConfidence: 0.8 });
  assert.deepEqual(published.map(e => [e.type, e.deviceId]), [['settings.changed', null]]);

  await assert.rejects(first.settings.update({ version: 0, provider: 'qwen' }),
    (error: any) => error.getStatus() === 409 && error.getResponse().code === 'VERSION_CONFLICT' && error.getResponse().currentVersion === 1);
  // Two saves sent at once with the same version: one wins, the other gets 409.
  const both = await Promise.allSettled([first.settings.update({ version: 1, asrMinConfidence: 0.5 }), first.settings.update({ version: 1, asrMinConfidence: 0.6 })]);
  assert.deepEqual(both.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  await first.auth.onModuleDestroy();

  const second = await open();
  const after = await second.settings.view();
  assert.equal(after.version, 2);
  assert.equal(after.values.asrMinConfidence, 0.5);
  assert.equal(second.ai.turnConfig().wakeWords, 'Bông');
  assert.equal(second.ai.wakeRequired(), true);
  assert.equal(second.ai.stripWakeWord('Bông ơi bật đèn').request, 'bật đèn');
  assert.equal(second.ai.stripWakeWord('trợ lý ơi bật đèn').found, false, 'the old name no longer wakes the assistant');
  await second.auth.onModuleDestroy();
});

test('HTTP: GET/PATCH /api/assistant/settings with Idempotency-Key, 409 VERSION_CONFLICT, and the Gemini key never leaves the server', async t => {
  const { app, url } = await startApp(t);
  const { owner } = await personas(app);
  const token = owner.accessToken;
  const get = await request(`${url}/api/assistant/settings`, { token });
  assert.equal(get.status, 200);
  assert.equal(get.body.version, 0);
  assert.ok(get.body.options.voices.qwen.length >= 2 && get.body.options.voices.gemini.length >= 2);

  const patch = (body: unknown, key: string) => request(`${url}/api/assistant/settings`, { method: 'PATCH', token, body, headers: { 'Idempotency-Key': key } });
  const first = await patch({ version: 0, provider: 'gemini' }, 'ai-settings-key-0001');
  assert.equal(first.status, 200, first.text);
  assert.equal(first.body.version, 1);
  assert.equal(first.body.effective.provider, 'none');
  assert.match(first.body.effective.reason, /chưa có khóa/);
  const replay = await patch({ version: 0, provider: 'gemini' }, 'ai-settings-key-0001');
  assert.equal(replay.status, 200);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  const stale = await patch({ version: 0, provider: 'qwen' }, 'ai-settings-key-0002');
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'VERSION_CONFLICT');
  assert.equal(stale.body.currentVersion, 1);

  const secret = 'AIzaSy-secret-gemini-key-for-test-0123456789';
  process.env.GEMINI_API_KEY = secret;
  t.after(() => { delete process.env.GEMINI_API_KEY; });
  const withKey = await request(`${url}/api/assistant/settings`, { token });
  assert.equal(withKey.body.effective.gemini.keyConfigured, true);
  assert.equal(withKey.body.effective.provider, 'gemini');
  const metrics = await request(`${url}/api/system/metrics`, { token });
  assert.equal(metrics.status, 200);
  for (const text of [withKey.text, metrics.text, first.text]) assert.ok(!text.includes(secret) && !text.includes('127.0.0.1:9'), 'no key or internal address');
});

test('a running turn keeps the settings it started with; the next turn uses the saved ones', async t => {
  cleanEnv(t);
  const ollama = await startOllamaStub();
  const bridge = await startVoiceBridgeStub({ asr: 'whisper' });
  t.after(async () => { await ollama.close(); await bridge.close(); });
  Object.assign(process.env, { AUTH_DB_FILE: ':memory:', AI_PROVIDER: 'ollama', OLLAMA_URL: ollama.url, LOCAL_VOICE_BRIDGE_URL: bridge.url,
    LOCAL_ASR_ENGINE: 'whisper', DEVICE_TOKEN: 'assistant-settings-token-with-24-characters' });
  const auth = new AuthService();
  await auth.ready();
  const database = new DatabaseService(auth), events = new LiveEvents();
  const history = new HistoryStore(database, events);
  const ai = new AiotService();
  const settings = new AssistantSettingsService(database, ai, events, new ServiceProbes());
  await settings.onModuleInit();
  const spokenWith: (AssistantConfig | undefined)[] = [];
  const speak = ai.speak.bind(ai);
  ai.speak = (text, signal, language, config) => { spokenWith.push(config); return speak(text, signal, language, config); };
  const gateway = new AiotGateway(ai, history);
  const http = createServer();
  gateway.attach(http); http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { gateway.onModuleDestroy(); ai.onModuleDestroy(); await new Promise<void>(resolve => http.close(() => resolve())); await auth.onModuleDestroy(); });
  const ws = new WebSocket(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/aiot`, { headers: { Authorization: `Bearer ${process.env.DEVICE_TOKEN}` } });
  const messages: any[] = [];
  ws.on('message', (data, binary) => {
    if (binary) return;
    const message = JSON.parse(data.toString()); messages.push(message);
    if (message.type === 'audio_end') ws.send(JSON.stringify({ type: 'playback_done', id: message.id }));
  });
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'hello', device_id: 'esp-ai', audio: { format: 'pcm_s16le', sample_rate: 16000, channels: 1 } }));
  await until(() => messages.some(m => m.state === 'listening'));
  t.after(() => ws.close());

  // Turn 1 starts on Qwen; while Qwen thinks the owner switches to Gemini (no key, no fallback).
  ollama.configure({ delayMs: 600 });
  const running = gateway.submitDashboardText('esp-ai', 'kể chuyện đi');
  await until(() => ollama.calls.length === 0 && messages.some(m => m.state === 'thinking'));
  await settings.update({ version: 0, provider: 'gemini', voice: 'Kore' });
  const answered = await running;
  assert.equal(answered.reply, 'Dạ em nghe rồi đại ca.');
  const [turn1] = (await history.search('esp-ai', { limit: 1 })).items;
  assert.equal(turn1.provider, 'ollama:qwen2.5:3b', 'the running turn kept Qwen');
  assert.equal(spokenWith[0]?.provider, 'ollama', 'and its speech used the snapshot too');
  assert.equal(spokenWith[0]?.voice, null);
  await until(() => messages.filter(m => m.state === 'listening').length >= 2);

  // Turn 2 starts after the save: Gemini without a key fails, nothing silently goes elsewhere.
  ollama.configure({ delayMs: 0 });
  const calls = ollama.calls.length;
  await assert.rejects(gateway.submitDashboardText('esp-ai', 'kể chuyện nữa đi'), /TURN_FAILED/);
  assert.equal(ollama.calls.length, calls, 'no fallback to Qwen unless the owner allows it');
  assert.match(ai.geminiIssue?.reason ?? '', /GEMINI_API_KEY/);
  await until(() => messages.filter(m => m.state === 'listening').length >= 3);

  // Turn 3 with the fallback on: Gemini unusable, Qwen answers.
  await settings.update({ version: 1, fallbackEnabled: true });
  const viaQwen = await gateway.submitDashboardText('esp-ai', 'kể chuyện lần nữa');
  assert.equal(viaQwen.reply, 'Dạ em nghe rồi đại ca.');
  assert.equal(ollama.calls.length, calls + 1);
});

test('after a restart the next voice turn uses the saved name, ASR threshold and voice', async t => {
  cleanEnv(t);
  const dir = mkdtempSync(join(tmpdir(), 'aiot-ai-restart-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Bridge that hears "Bông ơi bật đèn" at 0.7 and records the voice asked for.
  const voices: (string | undefined)[] = [];
  const bridge = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (req.url === '/transcribe') { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ text: 'Bông ơi bật đèn', confidence: 0.7, language: 'vi' })); return; }
    if (req.url === '/synthesize') { voices.push(JSON.parse(Buffer.concat(chunks).toString('utf8')).voice); res.writeHead(200, { 'x-tts-engine': 'edge' }).end(Buffer.alloc(640)); return; }
    res.writeHead(404).end();
  });
  bridge.listen(0, '127.0.0.1'); await once(bridge, 'listening');
  t.after(() => new Promise<void>(resolve => { bridge.closeAllConnections(); bridge.close(() => resolve()); }));
  Object.assign(process.env, { AUTH_DB_FILE: join(dir, 'aiot.sqlite'), AI_PROVIDER: 'ollama', OLLAMA_URL: 'http://127.0.0.1:9',
    LOCAL_VOICE_BRIDGE_URL: `http://127.0.0.1:${(bridge.address() as AddressInfo).port}`, LOCAL_ASR_ENGINE: 'whisper' });

  const open = async () => {
    const auth = new AuthService();
    await auth.ready();
    const ai = new AiotService();
    const settings = new AssistantSettingsService(new DatabaseService(auth), ai, new LiveEvents(), new ServiceProbes());
    await settings.onModuleInit();
    return { auth, ai, settings };
  };
  const first = await open();
  await first.settings.update({ version: 0, wakeNames: ['Bông'], voice: 'vi-VN-NamMinhNeural', asrMinConfidence: 0.8 });
  await first.auth.onModuleDestroy();

  const { auth, ai } = await open();
  t.after(() => auth.onModuleDestroy());
  const signal = AbortSignal.timeout(5000);
  // 0.7 is above the default (0.45) but below the saved 0.8: the turn asks again instead of guessing.
  const unclear = await ai.analyze(Buffer.alloc(3200), undefined, [], [], signal, false, { wakeRequired: true });
  assert.equal(unclear.transcript, 'bật đèn', 'the saved name "Bông" woke the assistant');
  assert.equal(unclear.reply, 'Dạ em nghe chưa rõ, đại ca nói lại giúp em nhé.');
  assert.equal(unclear.action, undefined);
  await ai.speak('Bông nghe đây', signal);
  assert.deepEqual(voices, ['vi-VN-NamMinhNeural'], 'speech asks the bridge for the saved voice');
});
