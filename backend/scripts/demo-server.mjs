#!/usr/bin/env node
/**
 * Demo backend for `npm run demo` (scripts/demo.mjs): the real backend (src/main.ts through tsx)
 * with a simulated ESP32, a fake Ollama and a fake voice bridge, so the web app can be shown on a
 * laptop without the board, Ollama or PhoWhisper.
 * - Its own folder backend/.demo/ (database, TLS, .cache, sample music, log): never reads
 *   backend/.env or backend/data/. The folder survives restarts; `--reset` starts it over.
 * - Fixed ports HTTP 3200 / HTTPS 3543 (the real system uses 3100/3443/1883), MQTT and mDNS off.
 * - AIOT_DEMO=1: src/web/demo writes sample data into the empty demo database and the app shows
 *   the "Chế độ demo" banner. The demo account below exists only in that database.
 *
 * Library: `const demo = await startDemo({ port, httpsPort, dataDir, host })` → { baseUrl, httpsUrl,
 * account, sim, stop() }. Reuses e2e-server.mjs (environment, watchdog, clean stop) and test/support.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, createWriteStream } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { baseEnv, loadTs, waitHealthy } from './e2e-server.mjs';

const BACKEND = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEMO_DIR = join(BACKEND, '.demo');
/** Only for the demo database (also written in README.md). Never use it on the real system. */
export const DEMO_ACCOUNT = Object.freeze({ username: 'demo', password: 'demo1234' });
export const DEMO_PORTS = Object.freeze({ http: 3200, https: 3543 });
const DEMO_DEVICE_ID = 'DEMO:00:00:00:00:01';

export class DemoError extends Error {}

const RATE = 16000;
/** Mono PCM16 WAV at 16 kHz (the format the player accepts) from [frequency Hz, beats] notes. */
function melodyWav(notes, beatSeconds) {
  const pcm = [];
  for (const [frequency, beats] of notes) {
    const samples = Math.round(RATE * beatSeconds * beats);
    for (let i = 0; i < samples; i++) {
      const envelope = Math.min(1, i / 400) * Math.min(1, (samples - i) / 1600);
      const tone = Math.sin(2 * Math.PI * frequency * i / RATE) + 0.3 * Math.sin(4 * Math.PI * frequency * i / RATE);
      pcm.push(frequency ? Math.round(tone * envelope * 2600) : 0);
    }
  }
  const data = Buffer.alloc(pcm.length * 2);
  pcm.forEach((value, i) => data.writeInt16LE(value, i * 2));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const [C4, D4, E4, F4, G4, A4, B4, C5, E5, G5] = [262, 294, 330, 349, 392, 440, 494, 523, 659, 784];
const MUSIC = [
  { id: 'giai-dieu-buoi-sang', title: 'Giai điệu buổi sáng', file: 'giai-dieu-buoi-sang.wav',
    wav: () => melodyWav([[C4, 1], [E4, 1], [G4, 1], [C5, 2], [G4, 1], [A4, 1], [G4, 2], [E4, 1], [F4, 1], [E4, 1], [D4, 1], [C4, 3]], 0.3) },
  { id: 'nhac-nen-thu-gian', title: 'Nhạc nền thư giãn', file: 'nhac-nen-thu-gian.wav',
    wav: () => melodyWav([[A4, 2], [E4, 2], [G4, 2], [D4, 2], [F4, 2], [C4, 2], [E4, 2], [B4, 4]], 0.45) },
  { id: 'chuong-bao-thuc', title: 'Chuông báo thức', file: 'chuong-bao-thuc.wav',
    wav: () => melodyWav([[E5, 1], [G5, 1], [0, 1], [E5, 1], [G5, 1], [0, 1], [C5, 2]], 0.18) },
];

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }

/** Fails with a clear message when another program (or another demo) already uses the port. */
function checkPort(port, host) {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', error => fail(new DemoError(error.code === 'EADDRINUSE' ?
      `Cổng ${port} đang bận (có thể một demo khác đang chạy). Tắt chương trình đó hoặc chọn cổng khác: npm run demo -- --port <cổng HTTP> --https-port <cổng HTTPS>.` :
      `Không mở được cổng ${port}: ${error.message}`)));
    probe.listen(port, host, () => probe.close(() => done()));
  });
}

/**
 * Sample files of the Nhật ký screen (tab Hệ thống, "Tệp log"): the demo reads only .demo/logs,
 * never the real backend/logs. Times are relative to the start so the files always look recent.
 */
function demoLogFiles(now = Date.now()) {
  const at = minutes => new Date(now - minutes * 60_000).toISOString();
  return {
    'voice-bridge.log': [
      `${at(240)} INFO  bridge: starting (asr=whisper, tts=edge-tts, device=cpu)`,
      `${at(239)} INFO  asr: model loaded in 18.4 s`,
      `${at(180)} WARNING tts: edge-tts answered in 4.2 s (slow network)`,
      `${at(95)} INFO  asr: "bật đèn giúp mình" (1.3 s)`,
      `${at(60)} ERROR tts: edge-tts unreachable, using the prepared voice`,
      `${at(12)} INFO  bridge: restarted after exit code 1`,
    ].join('\n') + '\n',
    'backend-truoc.log': [
      `${at(1500)} [AIoT] Server is listening at http://0.0.0.0:3200 (WEB_APP_ROOT=app)`,
      `${at(1499)} [Ollama] Sẵn sàng (qwen2.5:3b)`,
      `${at(1300)} WARN Heartbeat timeout for ${DEMO_DEVICE_ID}: no pong/message in 15 s`,
      `${at(1299)} Device hello accepted: ${DEMO_DEVICE_ID}`,
      `${at(1100)} ERROR History write failed; response still delivered`,
    ].join('\n') + '\n',
  };
}

/** The demo folder: database and keys in data/, timers in .cache/, sample music and log files. */
function prepareFolder(dataDir, reset) {
  const pidFile = join(dataDir, 'demo.pid');
  if (existsSync(pidFile)) {
    const pid = Number(readFileSync(pidFile, 'utf8'));
    if (pid && pid !== process.pid && alive(pid)) throw new DemoError(`Một demo khác đang dùng ${dataDir} (tiến trình ${pid}). Tắt nó trước (Ctrl+C trong cửa sổ đó).`);
  }
  if (reset) for (const sub of ['data', '.cache', 'appdata']) rmSync(join(dataDir, sub), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  for (const sub of ['data', '.cache', 'music', 'appdata', 'logs']) mkdirSync(join(dataDir, sub), { recursive: true });
  for (const [name, text] of Object.entries(demoLogFiles())) writeFileSync(join(dataDir, 'logs', name), text);
  writeFileSync(pidFile, String(process.pid));
  writeFileSync(join(dataDir, 'empty.env'), '');
  writeFileSync(join(dataDir, 'music', 'catalog.json'), JSON.stringify(MUSIC.map(({ id, title, file }) => ({ id, title, file })), null, 2));
  for (const track of MUSIC) if (!existsSync(join(dataDir, 'music', track.file))) writeFileSync(join(dataDir, 'music', track.file), track.wav());
  return pidFile;
}

/**
 * @param {{ port?: number, httpsPort?: number, dataDir?: string, host?: string, reset?: boolean,
 *   log?: boolean, onLog?: (text: string) => void }} options
 */
export async function startDemo(options = {}) {
  const port = Number(options.port ?? DEMO_PORTS.http), httpsPort = Number(options.httpsPort ?? DEMO_PORTS.https);
  const host = options.host ?? '0.0.0.0';
  const dataDir = resolve(options.dataDir ?? DEMO_DIR);
  // The database must sit in a folder named ".demo": the backend only seeds and shows the banner there.
  if (!dataDir.split(/[\\/]/).includes('.demo')) throw new DemoError(`Thư mục demo phải tên là ".demo" (đang là ${dataDir}).`);
  await checkPort(port, host);
  await checkPort(httpsPort, host);
  const pidFile = prepareFolder(dataDir, options.reset);

  const [{ startOllamaStub }, { startVoiceBridgeStub }, { Esp32Sim }] = await Promise.all([
    loadTs('test/support/stubs/ollama.ts'), loadTs('test/support/stubs/voice-bridge.ts'), loadTs('test/support/esp32-sim.ts')]);
  const ollama = await startOllamaStub();
  const bridge = await startVoiceBridgeStub({ asr: 'whisper' });
  const deviceToken = `demo-${randomBytes(24).toString('hex')}`;
  const baseUrl = `http://127.0.0.1:${port}`;
  const logFile = createWriteStream(join(dataDir, 'backend.log'), { flags: 'w' });
  let lines = [];
  const log = {
    write(chunk) {
      const text = String(chunk);
      logFile.write(text);
      lines.push(...text.split(/\r?\n/).filter(Boolean));
      if (lines.length > 200) lines = lines.slice(-200);
      if (options.log) process.stderr.write(text);
      options.onLog?.(text);
    },
    tail: (n = 40) => lines.slice(-n).join('\n'),
  };

  const env = {
    ...baseEnv(),
    DOTENV_CONFIG_PATH: join(dataDir, 'empty.env'),
    TSX_TSCONFIG_PATH: join(BACKEND, 'tsconfig.json'),
    AIOT_DEMO: '1', AIOT_E2E_WATCHDOG: '1', AIOT_E2E_PARENT_PID: String(process.pid),
    AIOT_PUBLIC_DIR: join(BACKEND, 'public'), WEB_APP_ROOT: 'app',
    HOST: host, PORT: String(port), HTTPS_PORT: String(httpsPort), HTTPS_ENABLED: 'true', TLS_DIR: join(dataDir, 'data', 'tls'),
    MDNS_ENABLED: 'false', MQTT_ENABLED: 'false', MQTT_WS_ENABLED: 'false', HA_DISCOVERY: 'false', LAN_HINT: 'false',
    AUTH_DB_FILE: join(dataDir, 'data', 'aiot.sqlite'), OWNER_USERNAME: DEMO_ACCOUNT.username, OWNER_PASSWORD: DEMO_ACCOUNT.password,
    DEVICE_TOKEN: deviceToken, AI_PROVIDER: 'ollama', OLLAMA_URL: ollama.url, LOCAL_VOICE_BRIDGE_URL: bridge.url,
    LOCAL_ASR_ENGINE: 'whisper', LOCALAPPDATA: join(dataDir, 'appdata'),
    // Nhật ký: log files of the demo only (src/web/logs also forces .demo/logs in demo mode).
    AIOT_LOG_DIR: join(dataDir, 'logs'),
    // A humid room (see the simulator below) opens a real "Độ ẩm cao" alert after 15 s.
    ALERT_HOLD_S: '15',
  };
  const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), '--import', new URL('./e2e-server.mjs', import.meta.url).href,
    join(BACKEND, 'src', 'main.ts')], { cwd: dataDir, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
  child.stdout.on('data', chunk => log.write(chunk));
  child.stderr.on('data', chunk => log.write(chunk));

  let sim, drive, stopping = false;
  const cleanup = async () => {
    clearInterval(drive);
    await sim?.close().catch(() => undefined);
    await Promise.all([ollama.close(), bridge.close()]);
    logFile.end();
    try { if (Number(readFileSync(pidFile, 'utf8')) === process.pid) rmSync(pidFile, { force: true }); } catch { /* already gone */ }
  };
  try {
    await waitHealthy(baseUrl, child, log, 180_000);
    // The simulated board: about 30 °C and humid air (above the 85 % limit), drifting slowly.
    sim = new Esp32Sim({ url: `ws://127.0.0.1:${port}/aiot`, token: deviceToken, deviceId: DEMO_DEVICE_ID, rssi: -55, playbackDelayMs: 300 });
    const started = Date.now();
    const sample = () => {
      const t = (Date.now() - started) / 60_000;
      const noise = () => (Math.random() - 0.5) * 0.2;
      sim.setSensor(Math.round((30.2 + 0.8 * Math.sin(t / 3) + noise()) * 10) / 10, Math.round((87.5 + 1.2 * Math.cos(t / 4) + noise()) * 10) / 10);
    };
    sample();
    await sim.start();
    drive = setInterval(sample, 2000);
  } catch (error) {
    if (child.exitCode === null) child.kill();
    await cleanup();
    throw error;
  }

  return {
    baseUrl, httpsUrl: `https://localhost:${httpsPort}`, port, httpsPort, dataDir, account: { ...DEMO_ACCOUNT }, deviceId: DEMO_DEVICE_ID,
    sim, child, logTail: log.tail,
    /** Clean stop like Ctrl+C: the backend finishes saving the database (atomic save) before it exits. */
    async stop() {
      if (stopping) return;
      stopping = true;
      clearInterval(drive);
      // The backend first: closing the board's link first would record an "ESP32 offline" alert.
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise(done => child.once('exit', () => done(true)));
        try { if (child.connected) child.send('shutdown'); } catch { /* already stopping (Ctrl+C reached it too) */ }
        if (!await Promise.race([exited, sleep(15_000).then(() => false)])) { child.kill(); await Promise.race([exited, sleep(5000)]); }
      }
      await cleanup();
    },
  };
}
