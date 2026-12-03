import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { AuthService } from '../../src/auth/auth.service';
import { AiotService } from '../../src/aiot/aiot.service';
import { HistoryStore } from '../../src/aiot/history';
import { DatabaseService } from '../../src/web/db/database.service';
import { LiveEvents } from '../../src/web/live/live-events';
import { AssistantSettingsService } from '../../src/web/assistant-settings/assistant-settings.service';
import { HostSampler, NO_GPU, NVIDIA_QUERY, parseNvidiaSmi, readGpu, turnStages } from '../../src/web/system/metrics';
import { PROBE_TIMEOUT_MS, ServiceProbes, probeBridge, probeOllama } from '../../src/web/system/probes';
import { SystemService } from '../../src/web/system/system.service';
import { startOllamaStub } from '../support/stubs/ollama';
import { startVoiceBridgeStub } from '../support/stubs/voice-bridge';

const ENV = ['AUTH_DB_FILE', 'DATABASE_URL', 'OWNER_USERNAME', 'AI_PROVIDER', 'OLLAMA_URL', 'LOCAL_VOICE_BRIDGE_URL', 'LOCAL_LLM_MODEL', 'GEMINI_API_KEY'];
function cleanEnv(t: test.TestContext) {
  const saved = Object.fromEntries(ENV.map(name => [name, process.env[name]]));
  for (const name of ENV) delete process.env[name];
  t.after(() => { for (const name of ENV) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; });
}

async function stubs(t: test.TestContext) {
  const ollama = await startOllamaStub(), bridge = await startVoiceBridgeStub({ asr: 'whisper' });
  t.after(async () => { await ollama.close(); await bridge.close(); });
  return { ollama, bridge };
}

test('Ollama probe: service answers, model present, never an inference call; down and HTTP errors are told apart', async t => {
  const { ollama } = await stubs(t);
  const ok = await probeOllama(ollama.url, 'qwen2.5:3b');
  assert.deepEqual([ok.reachable, ok.modelReady, ok.model], [true, true, 'qwen2.5:3b']);
  assert.ok(ok.latencyMs! >= 0 && !Number.isNaN(Date.parse(ok.checkedAt)));
  assert.equal(ollama.calls.length, 0, 'no /api/chat: nothing is generated to draw the dashboard');

  const missing = await probeOllama(ollama.url, 'qwen3:8b');
  assert.deepEqual([missing.reachable, missing.modelReady], [true, false]);
  assert.match(missing.message, /chưa có model qwen3:8b/);

  ollama.configure({ fail: true });
  const failing = await probeOllama(ollama.url, 'qwen2.5:3b');
  assert.deepEqual([failing.reachable, failing.modelReady], [false, null]);
  assert.match(failing.message, /HTTP 500/);

  ollama.configure({ fail: false, down: true });
  const down = await probeOllama(ollama.url, 'qwen2.5:3b');
  assert.equal(down.reachable, false);
  assert.match(down.message, /Ollama không kết nối được/);
  assert.ok(!down.message.includes(ollama.url), 'no internal address in the message');

  ollama.configure({ down: false, delayMs: 400 });
  const slow = await probeOllama(ollama.url, 'qwen2.5:3b', fetch, 100);
  assert.equal(slow.reachable, false);
  assert.match(slow.message, /giây không trả lời/);
  assert.ok(PROBE_TIMEOUT_MS <= 2000);
});

test('voice bridge probe: health, ASR/TTS engines, down', async t => {
  const { bridge } = await stubs(t);
  const ok = await probeBridge(bridge.url);
  assert.deepEqual([ok.reachable, ok.asr, ok.voiceSelect], [true, 'whisper', false]);
  bridge.configure({ down: true });
  const down = await probeBridge(bridge.url);
  assert.equal(down.reachable, false);
  assert.match(down.message, /Cầu nối giọng nói không kết nối được/);
});

test('probes are cached about 5 s (a busy dashboard does not hammer Ollama), then see a stopped service', async t => {
  cleanEnv(t);
  const { ollama, bridge } = await stubs(t);
  Object.assign(process.env, { OLLAMA_URL: ollama.url, LOCAL_VOICE_BRIDGE_URL: bridge.url });
  let requests = 0;
  const probes = new ServiceProbes();
  probes.fetchImpl = (...args) => { requests++; return fetch(...args); };
  await Promise.all([probes.ollama(), probes.ollama(), probes.bridge()]);
  assert.equal(requests, 3, '/api/tags + /api/ps once, /health once');
  ollama.configure({ down: true });
  assert.equal((await probes.ollama()).reachable, true, 'cached answer within 5 s');
  probes.cacheMs = 0;
  assert.equal((await probes.ollama()).reachable, false, 'fresh probe sees it stopped');
});

test('GPU: nvidia-smi output parsed with units; a CPU-only machine says "Không có số liệu GPU" and why', async () => {
  assert.deepEqual(parseNvidiaSmi('NVIDIA GeForce GTX 1650, 37, 2012, 4096\r\n'),
    [{ name: 'NVIDIA GeForce GTX 1650', utilPercent: 37, memoryUsedMiB: 2012, memoryTotalMiB: 4096 }]);
  assert.deepEqual(parseNvidiaSmi('Tesla T4, [N/A], 10, 15360')[0].utilPercent, null);

  let asked: string[] = [];
  const found = await readGpu(async (_file, args) => { asked = args; return 'NVIDIA GeForce GTX 1650, 5, 300, 4096\n'; });
  assert.deepEqual(asked, NVIDIA_QUERY);
  assert.deepEqual([found.available, found.devices.length, found.reason], [true, 1, null]);

  const enoent = Object.assign(new Error('spawn nvidia-smi ENOENT'), { code: 'ENOENT' });
  const cpuOnly = await readGpu(async () => { throw enoent; });
  assert.deepEqual([cpuOnly.available, cpuOnly.devices], [false, []]);
  assert.ok(cpuOnly.reason!.startsWith(NO_GPU));
  assert.match(cpuOnly.reason!, /không tìm thấy nvidia-smi/);
  const hung = await readGpu(async () => { throw Object.assign(new Error('timeout'), { killed: true }); });
  assert.match(hung.reason!, /quá 2 giây/);
  const empty = await readGpu(async () => '');
  assert.match(empty.reason!, /không liệt kê GPU/);
});

test('CPU/RAM: machine and process are separate, percentages in range, bytes positive', async () => {
  const sampler = new HostSampler();
  await new Promise(resolve => setTimeout(resolve, 600));
  const reading = sampler.read();
  for (const value of [reading.machine.cpuPercent, reading.process.cpuPercent, reading.machine.memoryPercent]) {
    assert.ok(value !== null && value >= 0 && value <= 100, `percent ${value}`);
  }
  assert.ok(reading.machine.cores >= 1);
  assert.ok(reading.machine.memoryUsedBytes > 0 && reading.machine.memoryUsedBytes <= reading.machine.memoryTotalBytes);
  assert.ok(reading.process.rssBytes > 0 && reading.process.rssBytes < reading.machine.memoryTotalBytes);
});

test('latest turn stages: "Không đo riêng" for Gemini and rules, "Không áp dụng" for typed, "Chưa đo" for old rows', () => {
  const base = { asrMs: null, llmMs: null, ttsMs: null, totalMs: 900, outcome: 'ok' as const };
  const geminiMic = turnStages({ ...base, source: 'mic', provider: 'gemini:gemini-3.8-flash', ttsMs: 400 });
  assert.match(geminiMic.asr.note!, /^Không đo riêng/);
  assert.match(geminiMic.llm.note!, /^Không đo riêng/);
  assert.deepEqual([geminiMic.tts.ms, geminiMic.total.ms], [400, 900]);
  const rules = turnStages({ ...base, source: 'mic', provider: 'rules', asrMs: 210 });
  assert.deepEqual(rules.asr, { ms: 210, note: null });
  assert.match(rules.llm.note!, /Không đo riêng \(xử lý bằng luật/);
  const typed = turnStages({ ...base, source: 'keyboard', provider: 'ollama:qwen2.5:3b', llmMs: 650 });
  assert.match(typed.asr.note!, /^Không áp dụng/);
  assert.deepEqual(typed.llm, { ms: 650, note: null });
  const old = turnStages({ ...base, totalMs: null, outcome: null, source: null, provider: null });
  assert.deepEqual([old.asr.note, old.llm.note, old.tts.note, old.total.note], ['Chưa đo', 'Chưa đo', 'Chưa đo', 'Chưa đo']);
  assert.match(turnStages({ ...base, source: 'mic', provider: 'ollama:q', outcome: 'no_voice' }).tts.note!, /Không có tiếng/);
});

test('GET /system/metrics data: services, effective provider, missing key and GPU explained, latest turn from the conversation log', async t => {
  cleanEnv(t);
  const { ollama, bridge } = await stubs(t);
  Object.assign(process.env, { AUTH_DB_FILE: ':memory:', OLLAMA_URL: ollama.url, LOCAL_VOICE_BRIDGE_URL: bridge.url });
  const auth = new AuthService();
  await auth.ready();
  t.after(() => auth.onModuleDestroy());
  const database = new DatabaseService(auth), events = new LiveEvents(), ai = new AiotService(), probes = new ServiceProbes();
  probes.cacheMs = 0;
  const settings = new AssistantSettingsService(database, ai, events, probes);
  await settings.onModuleInit();
  const history = new HistoryStore(database, events);
  const system = new SystemService(probes, settings, history, auth);
  system.gpuReader = () => readGpu(async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); });

  let metrics = await system.metrics();
  assert.deepEqual([metrics.services.ollama.state, metrics.services.bridge.state, metrics.services.gemini.state], ['ok', 'ok', 'missing_key']);
  assert.equal(metrics.assistant.effective.provider, 'qwen');
  assert.equal(metrics.lastTurn, null);
  assert.match(metrics.gpu.reason!, /^Không có số liệu GPU/);
  assert.ok(!Number.isNaN(Date.parse(metrics.at)));

  await auth.touchDevice('esp-sys');
  await history.add('esp-sys', 'mấy giờ rồi', 'Bảy giờ.', 'time', { source: 'mic', provider: 'rules', outcome: 'ok', asrMs: 180, totalMs: 260 });
  await new Promise(resolve => setTimeout(resolve, 5)); // the next turn is strictly newer
  await history.add('esp-sys', 'kể chuyện', 'Dạ.', 'chat', { source: 'keyboard', provider: 'ollama:qwen2.5:3b', outcome: 'ok', llmMs: 700, totalMs: 720 });
  ollama.configure({ down: true });
  bridge.configure({ down: true });
  metrics = await system.metrics();
  assert.deepEqual([metrics.services.ollama.state, metrics.services.bridge.state], ['down', 'down']);
  assert.equal(metrics.assistant.effective.provider, 'rules');
  assert.match(metrics.assistant.voiceNote!, /Cầu nối giọng nói không trả lời/);
  assert.equal(metrics.lastTurn?.intent, 'chat');
  assert.equal(metrics.lastTurn?.stages.llm.ms, 700);
  assert.match(metrics.lastTurn!.stages.asr.note!, /^Không áp dụng/);
});
