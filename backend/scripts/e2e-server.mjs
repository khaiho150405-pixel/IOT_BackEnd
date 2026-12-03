#!/usr/bin/env node
/**
 * Isolated backend for e2e tests (docs/web/CONTRACTS.md, "Backend"):
 * - runs `src/main.ts` through tsx with a throw-away working folder under backend/.e2e/
 *   (database, TLS, .cache, music fixture): it never reads backend/.env or backend/data/;
 * - random ports for PORT, HTTPS_PORT and MQTT_PORT (only PORT can be fixed), MDNS off;
 * - fake owner account, fake DEVICE_TOKEN, no Gemini key, AIOT_E2E=1 (POST /__test/clock);
 * - Ollama and the voice bridge are stubs (no model is loaded), then an ESP32 simulator connects.
 *
 * Library: `const server = await startE2eServer({ webAppRoot: 'app' })` → { baseUrl, owner, sim, ollama,
 *   bridge, restart(), stop() }.
 * CLI (Playwright webServer): `node backend/scripts/e2e-server.mjs --port 4870 --control-port 4871`
 *   prints `AIOT_E2E_READY {json}` and serves a control API on 127.0.0.1:<control-port> (see controlServer).
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const BACKEND = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RUNS = join(BACKEND, '.e2e');

// Watchdog, loaded into the backend process with --import: the backend exits when the
// e2e server that started it is gone (killed without cleanup), so no orphan keeps a port.
const parentPid = Number(process.env.AIOT_E2E_PARENT_PID);
if (parentPid && process.env.AIOT_E2E_WATCHDOG === '1') {
  setInterval(() => { try { process.kill(parentPid, 0); } catch { process.exit(0); } }, 1000).unref();
  // restart()/stop() ask for a clean stop over IPC, like Ctrl+C: Nest's shutdown hooks run and the
  // database finishes saving. (On Windows child.kill() ends the process at once, mid-save if unlucky.)
  process.on('message', message => { if (message === 'shutdown') process.emit('SIGTERM', 'SIGTERM'); });
  process.channel?.unref();
}

export const OWNER = Object.freeze({ username: 'chu-e2e', password: 'mat-khau-e2e-123' });

export async function loadTs(path) {
  const { tsImport } = await import('tsx/esm/api');
  const module = await tsImport(pathToFileURL(join(BACKEND, path)).href, import.meta.url);
  return module.default && Object.keys(module).length <= 2 ? { ...module.default, ...module } : module;
}

export function freePort() {
  return new Promise((resolvePort, reject) => {
    const reserve = createServer();
    reserve.once('error', reject);
    reserve.listen(0, '127.0.0.1', () => {
      const { port } = reserve.address();
      reserve.close(() => resolvePort(port));
    });
  });
}

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }

/** Removes run folders left by e2e servers that died without cleaning up. */
function cleanStaleRuns() {
  if (!existsSync(RUNS)) return;
  for (const name of readdirSync(RUNS)) {
    if (!name.startsWith('run-')) continue;
    const dir = join(RUNS, name);
    let pid = 0;
    try { pid = Number(readFileSync(join(dir, 'owner.pid'), 'utf8')); } catch { /* unknown owner */ }
    if (!pid || !alive(pid)) rmSync(dir, { recursive: true, force: true });
  }
}

/** One second of a 440/660 Hz tone as mono PCM16 WAV at 16 kHz (the format the player accepts). */
export function toneWav(frequency, seconds = 1) {
  const rate = 16000, samples = Math.round(rate * seconds);
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) pcm.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * i / rate) * 3000), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export const MUSIC_FIXTURE = Object.freeze([
  { id: 'chuong-thu', title: 'Chuông thử', file: 'chuong-thu.wav' },
  { id: 'nhac-nen', title: 'Nhạc nền', file: 'nhac-nen.wav' },
]);

function prepareSandbox() {
  mkdirSync(RUNS, { recursive: true });
  cleanStaleRuns();
  const dir = join(RUNS, `run-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`);
  for (const sub of ['data', '.cache', 'music', 'appdata']) mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, 'owner.pid'), String(process.pid));
  writeFileSync(join(dir, 'empty.env'), '');
  writeFileSync(join(dir, 'music', 'catalog.json'), JSON.stringify(MUSIC_FIXTURE, null, 2));
  writeFileSync(join(dir, 'music', 'chuong-thu.wav'), toneWav(440));
  writeFileSync(join(dir, 'music', 'nhac-nen.wav'), toneWav(660, 1.5));
  return dir;
}

/** Only the OS variables pass through; every AIoT setting comes from here. */
export function baseEnv() {
  const keep = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'TEMP', 'TMP', 'HOME',
    'USERPROFILE', 'APPDATA', 'HOMEDRIVE', 'HOMEPATH', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'LANG', 'TZ'];
  const env = {};
  for (const key of keep) if (process.env[key] !== undefined) env[key] = process.env[key];
  return env;
}

export async function waitHealthy(baseUrl, child, log, timeoutMs = 120_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) throw new Error(`Backend exited (${child.exitCode}).\n${log.tail()}`);
    try {
      const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch { /* still starting */ }
    await sleep(200);
  }
  throw new Error(`Backend not healthy after ${timeoutMs / 1000} s.\n${log.tail()}`);
}

/**
 * Starts stubs, the backend and (unless sim === false) one ESP32 simulator.
 * @param {{ port?: number, webAppRoot?: 'legacy' | 'app', sim?: boolean | object, env?: Record<string, string>,
 *   keepSandbox?: boolean, log?: boolean, https?: boolean }} options
 */
export async function startE2eServer(options = {}) {
  const sandbox = prepareSandbox();
  const [{ startOllamaStub }, { startVoiceBridgeStub }, { Esp32Sim }] = await Promise.all([
    loadTs('test/support/stubs/ollama.ts'), loadTs('test/support/stubs/voice-bridge.ts'), loadTs('test/support/esp32-sim.ts')]);
  const ollama = await startOllamaStub();
  const bridge = await startVoiceBridgeStub({ asr: 'whisper' });
  const port = Number(options.port || process.env.AIOT_E2E_PORT || await freePort());
  const httpsPort = await freePort(), mqttPort = await freePort();
  const deviceToken = `e2e-${randomBytes(24).toString('hex')}`;
  const baseUrl = `http://127.0.0.1:${port}`;
  const logFile = join(sandbox, 'backend.log');
  let lines = [];
  const log = {
    write(chunk) {
      const text = String(chunk);
      appendFileSync(logFile, text);
      lines.push(...text.split(/\r?\n/).filter(Boolean));
      if (lines.length > 200) lines = lines.slice(-200);
      if (options.log || process.env.AIOT_E2E_LOG === '1') process.stderr.write(text);
    },
    tail: (n = 40) => lines.slice(-n).join('\n'),
  };
  // Unset: the backend's own default (app) applies, so tests see what a plain start does.
  let webAppRoot = options.webAppRoot;
  let extraEnv = { ...(options.env ?? {}) };
  let child;

  const env = () => ({
    ...baseEnv(),
    DOTENV_CONFIG_PATH: join(sandbox, 'empty.env'),
    TSX_TSCONFIG_PATH: join(BACKEND, 'tsconfig.json'),
    AIOT_E2E: '1', AIOT_E2E_WATCHDOG: '1', AIOT_E2E_PARENT_PID: String(process.pid),
    AIOT_PUBLIC_DIR: join(BACKEND, 'public'),
    HOST: '127.0.0.1', PORT: String(port), HTTPS_PORT: String(httpsPort), HTTPS_ENABLED: options.https === false ? 'false' : 'true',
    TLS_DIR: join(sandbox, 'data', 'tls'), MDNS_ENABLED: 'false', MQTT_ENABLED: 'true', MQTT_PORT: String(mqttPort),
    AUTH_DB_FILE: join(sandbox, 'data', 'aiot.sqlite'), OWNER_USERNAME: OWNER.username, OWNER_PASSWORD: OWNER.password,
    DEVICE_TOKEN: deviceToken, AI_PROVIDER: 'ollama', OLLAMA_URL: ollama.url, LOCAL_VOICE_BRIDGE_URL: bridge.url,
    LOCAL_ASR_ENGINE: 'whisper', LOCALAPPDATA: join(sandbox, 'appdata'), ...(webAppRoot ? { WEB_APP_ROOT: webAppRoot } : {}),
    LAN_HINT: 'false', HA_DISCOVERY: 'false',
    ...extraEnv,
  });

  async function launch() {
    child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), '--import', import.meta.url, join(BACKEND, 'src', 'main.ts')],
      { cwd: sandbox, env: env(), stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    child.stdout.on('data', chunk => log.write(chunk));
    child.stderr.on('data', chunk => log.write(chunk));
    await waitHealthy(baseUrl, child, log);
  }
  async function kill() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(done => child.once('exit', () => done(true)));
    // A clean stop first (see the 'shutdown' message above); a hard kill only if it does not end.
    if (child.connected) {
      child.send('shutdown');
      if (await Promise.race([exited, sleep(10_000).then(() => false)])) return;
    }
    child.kill();
    await Promise.race([exited, sleep(10_000)]);
  }

  await launch();
  const simOptions = options.sim === false ? undefined : (typeof options.sim === 'object' ? options.sim : {});
  const sim = simOptions ? new Esp32Sim({ url: `ws://127.0.0.1:${port}/aiot`, token: deviceToken, ...simOptions }) : undefined;
  if (sim) await sim.start();

  const handle = {
    baseUrl, httpsUrl: `https://127.0.0.1:${httpsPort}`, port, httpsPort, mqttPort,
    deviceWsUrl: `ws://127.0.0.1:${port}/aiot`, liveWsUrl: `ws://127.0.0.1:${port}/api/live`,
    deviceToken, owner: { ...OWNER }, sandbox, logFile, ollama, bridge, sim, Esp32Sim,
    get webAppRoot() { return webAppRoot ?? 'app'; },
    logTail: log.tail,
    /** Signs in the owner with the token API (BM adds the cookie session). */
    async login() {
      const response = await fetch(`${baseUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(OWNER) });
      if (!response.ok) throw new Error(`login failed: ${response.status}`);
      return response.json();
    },
    /** Same database, ports and simulator; optionally another WEB_APP_ROOT or env. */
    async restart(change = {}) {
      if (change.webAppRoot) webAppRoot = change.webAppRoot;
      if (change.env) extraEnv = { ...extraEnv, ...change.env };
      await kill();
      await launch();
      if (sim && !sim.connected) await new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error('ESP32 sim did not reconnect')), 20_000);
        sim.once('ready', () => { clearTimeout(timer); done(); });
      });
    },
    async stop() {
      await sim?.close().catch(() => undefined);
      await kill();
      await Promise.all([ollama.close(), bridge.close()]);
      if (!options.keepSandbox) rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
  return handle;
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

/**
 * Control API for tests running in another process (Playwright), all POST except /info:
 *   GET /info · /sim/connect · /sim/close · /sim/freeze · /sim/reboot {resetReason} · /sim/reconnect
 *   /sim/ack {mode: ok|slow|drop|mismatch, delayMs} · /sim/sensor {temperature, humidity, valid} · /sim/speak
 *   /ollama {delayMs, fail, down} · /bridge {transcript, delayMs, fail, down}
 *   /restart {webAppRoot, env} · /stop
 */
export function controlServer(server, port) {
  const info = () => ({ baseUrl: server.baseUrl, httpsUrl: server.httpsUrl, port: server.port, httpsPort: server.httpsPort,
    mqttPort: server.mqttPort, deviceWsUrl: server.deviceWsUrl, liveWsUrl: server.liveWsUrl, owner: server.owner,
    deviceId: server.sim?.deviceId ?? null, webAppRoot: server.webAppRoot, controlUrl: `http://127.0.0.1:${port}`,
    simConnected: !!server.sim?.connected, ledEnabled: server.sim?.ledEnabled ?? null });
  const actions = {
    'GET /info': async () => info(),
    'POST /sim/connect': async () => { if (!server.sim.connected) await server.sim.start(); },
    'POST /sim/close': async () => server.sim.close(),
    'POST /sim/freeze': async () => server.sim.freeze(),
    'POST /sim/reboot': async body => server.sim.reboot(body.resetReason === undefined ? 1 : body.resetReason),
    'POST /sim/reconnect': async () => server.sim.reconnect(),
    'POST /sim/ack': async body => { server.sim.ackMode = body.mode ?? 'ok'; if (body.delayMs !== undefined) server.sim.ackDelayMs = body.delayMs; },
    'POST /sim/sensor': async body => { server.sim.setSensor(body.temperature ?? null, body.humidity ?? null, body.valid); server.sim.sendSensor(); },
    'POST /sim/speak': async () => server.sim.speak(),
    'POST /ollama': async body => server.ollama.configure(body),
    'POST /bridge': async body => server.bridge.configure(body),
    'POST /restart': async body => server.restart(body),
  };
  const http = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://control').pathname;
    try {
      if (req.method === 'POST' && path === '/stop') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
        setTimeout(() => process.kill(process.pid, 'SIGTERM'), 50);
        return;
      }
      const action = actions[`${req.method} ${path}`];
      if (!action) { res.writeHead(404).end(); return; }
      if (path.startsWith('/sim/') && !server.sim) throw new Error('started without simulator');
      const result = await action(req.method === 'POST' ? await readJson(req) : {});
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result ?? info()));
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: error.message }));
    }
  });
  return new Promise(done => http.listen(port, '127.0.0.1', () => done(http)));
}

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? process.argv[index + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const controlPort = Number(argument('control-port') || process.env.AIOT_E2E_CONTROL_PORT || await freePort());
  const server = await startE2eServer({
    port: Number(argument('port') || process.env.AIOT_E2E_PORT || 0) || undefined,
    webAppRoot: argument('web-app-root') || process.env.WEB_APP_ROOT || undefined,
    sim: !process.argv.includes('--no-sim'), keepSandbox: process.argv.includes('--keep-sandbox'),
    log: process.argv.includes('--log'),
  });
  const control = await controlServer(server, controlPort);
  const info = { baseUrl: server.baseUrl, httpsUrl: server.httpsUrl, controlUrl: `http://127.0.0.1:${controlPort}`,
    deviceId: server.sim?.deviceId ?? null, owner: server.owner, webAppRoot: server.webAppRoot, sandbox: server.sandbox };
  const infoFile = argument('info-file') || process.env.AIOT_E2E_INFO_FILE;
  if (infoFile) writeFileSync(infoFile, JSON.stringify(info, null, 2));
  console.log(`AIOT_E2E_READY ${JSON.stringify(info)}`);
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    control.close();
    await server.stop().catch(error => console.error(error.message));
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
