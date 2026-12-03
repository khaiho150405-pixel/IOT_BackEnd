import { EventEmitter } from 'node:events';
import { WebSocket } from 'ws';

/**
 * ESP32 simulator speaking the firmware protocol (src/main.cpp) on /aiot:
 * hello → sensor every ~2 s (rssi, uptime_ms, reset_reason) → ack for LED commands,
 * playback_done after audio_end, error for unsupported messages. Controllable scenarios:
 * - ACK: 'ok' | 'slow' (ackDelayMs) | 'drop' (never) | 'mismatch' (wrong state);
 * - busy: speak() sends a loud utterance so the gateway starts a voice turn;
 * - freeze(): stops every message and pong without closing the socket (heartbeat loss);
 * - close(): normal close; reboot(): reconnect with uptime from 0 and a reset reason;
 *   reconnect(): reconnect with uptime still increasing (not a boot);
 * - millis overflow (uptimeStartMs near 2^32), legacy firmware without reset_reason (resetReason: null);
 * - a sensor fixture played in order (then repeating the last value), or setSensor().
 *
 * Library: `new Esp32Sim({ url, token }).start()`. CLI: `npm --prefix backend run sim:esp32 -- --url ws://127.0.0.1:3100/aiot --token <DEVICE_TOKEN>`.
 */
export type AckMode = 'ok' | 'slow' | 'drop' | 'mismatch';
export interface SensorSample { temperature: number | null; humidity: number | null; valid?: boolean }
export interface Esp32SimOptions {
  url: string;
  token: string;
  deviceId?: string;
  ledEnabled?: boolean;
  sensorIntervalMs?: number;
  sensors?: SensorSample[];
  rssi?: number;
  /** millis() at start; 2**32 - 5000 tests the overflow after 5 s. */
  uptimeStartMs?: number;
  /** ESP-IDF esp_reset_reason_t; null = old firmware that does not send it. */
  resetReason?: number | null;
  ackMode?: AckMode;
  ackDelayMs?: number;
  playbackDelayMs?: number;
  /** Reconnect after an unexpected close (like the firmware). Default true. */
  autoReconnect?: boolean;
  reconnectDelayMs?: number;
}

const U32 = 2 ** 32;

export class Esp32Sim extends EventEmitter {
  readonly deviceId: string;
  ledEnabled: boolean;
  ackMode: AckMode;
  ackDelayMs: number;
  /** Text messages received from the backend, oldest first (capped at 500). */
  readonly received: any[] = [];
  audioBytes = 0;
  sensorsSent = 0;
  private ws?: WebSocket;
  private timer?: NodeJS.Timeout;
  private reconnectTimer?: NodeJS.Timeout;
  private stopped = true;
  private frozen = false;
  private bootAt: number;
  private uptimeBase: number;
  private resetReason: number | null;
  private fixture: SensorSample[];
  private current: SensorSample;
  private playbackId = '';

  constructor(private readonly options: Esp32SimOptions) {
    super();
    this.deviceId = options.deviceId ?? 'SIM:00:00:00:00:01';
    this.ledEnabled = options.ledEnabled ?? false;
    this.ackMode = options.ackMode ?? 'ok';
    this.ackDelayMs = options.ackDelayMs ?? 3000;
    this.uptimeBase = options.uptimeStartMs ?? 5000;
    this.bootAt = Date.now();
    this.resetReason = options.resetReason === undefined ? 1 : options.resetReason;
    this.fixture = [...(options.sensors ?? [])];
    this.current = { temperature: 27.5, humidity: 62, valid: true };
  }

  get connected() { return this.ws?.readyState === WebSocket.OPEN; }
  /** uptime_ms as the firmware sends it: millis() wraps at 2^32. */
  uptimeMs() { return (this.uptimeBase + (Date.now() - this.bootAt)) % U32; }

  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
  }

  private connect(): Promise<void> {
    clearTimeout(this.reconnectTimer);
    this.frozen = false;
    const ws = new WebSocket(this.options.url, { headers: { Authorization: `Bearer ${this.options.token}` }, autoPong: false });
    this.ws = ws;
    // Pongs by hand so freeze() can stop them like a stalled Wi-Fi link.
    ws.on('ping', data => { if (!this.frozen) ws.pong(data); });
    return new Promise((resolve, reject) => {
      let ready = false;
      ws.on('open', () => {
        this.send({ type: 'hello', device_id: this.deviceId,
          audio: { format: 'pcm_s16le', sample_rate: 16000, channels: 1 }, max_audio_chunk_bytes: 4096,
          mic_codec: 'pcm', led_enabled: this.ledEnabled, countdown: true,
          led_color: [0, 255, 0], led_effect: 'solid', led_brightness: 40 });
      });
      ws.on('message', (data, binary) => {
        if (this.frozen) return;
        if (binary) { this.audioBytes += (data as Buffer).length; return; }
        let message: any;
        try { message = JSON.parse(data.toString()); } catch { return; }
        this.received.push(message);
        if (this.received.length > 500) this.received.shift();
        this.emit('message', message);
        if (!ready && message.type === 'status' && message.state === 'listening') {
          ready = true;
          this.sendSensor();
          clearInterval(this.timer);
          this.timer = setInterval(() => this.sendSensor(), this.options.sensorIntervalMs ?? 2000);
          this.emit('ready');
          resolve();
        }
        this.handle(message);
      });
      ws.on('close', () => {
        clearInterval(this.timer);
        this.emit('disconnected');
        if (!ready) reject(new Error('ESP32 sim: connection closed before the backend said listening'));
        if (!this.stopped && this.options.autoReconnect !== false && this.ws === ws)
          this.reconnectTimer = setTimeout(() => { void this.connect().catch(() => undefined); }, this.options.reconnectDelayMs ?? 1000);
      });
      ws.on('error', error => { if (!ready) reject(error); });
    });
  }

  private handle(message: any) {
    if (message.type === 'command' && message.device === 'led') {
      const action = String(message.action);
      if (action === 'on') this.ledEnabled = true;
      else if (action === 'off') this.ledEnabled = false;
      else if (['color', 'effect', 'brightness'].includes(action)) this.ledEnabled = true;
      else { this.send({ type: 'error', message: 'unsupported_LED_action' }); return; }
      if (this.ackMode === 'drop') return;
      const enabled = this.ackMode === 'mismatch' ? !this.ledEnabled : this.ledEnabled;
      const ack = () => this.send({ type: 'ack', id: message.id, device: 'led', action, enabled });
      if (this.ackMode === 'slow') setTimeout(ack, this.ackDelayMs); else ack();
    } else if (message.type === 'audio_start') {
      this.playbackId = String(message.id ?? '');
    } else if (message.type === 'audio_end' && message.id === this.playbackId) {
      const id = this.playbackId;
      setTimeout(() => { if (this.playbackId === id) { this.playbackId = ''; this.send({ type: 'playback_done', id }); } },
        this.options.playbackDelayMs ?? 50);
    } else if (message.type === 'audio_stop') {
      this.playbackId = '';
    } else if (message.type === 'command') {
      this.send({ type: 'error', message: 'unsupported_message' });
    }
  }

  private send(message: unknown) {
    if (!this.frozen && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  private nextSample(): SensorSample {
    if (this.fixture.length) this.current = this.fixture.shift()!;
    return this.current;
  }

  sendSensor() {
    const sample = this.nextSample();
    const valid = sample.valid ?? (sample.temperature !== null && sample.humidity !== null);
    this.send({ type: 'sensor', valid, temperature: valid ? sample.temperature : null, humidity: valid ? sample.humidity : null,
      uptime_ms: this.uptimeMs(), mic_slot: 0, mic_scores: [0, 0], loop_max_ms: 12, loop_slow: '',
      rssi: this.options.rssi ?? -58, mic_peak_rms: 0, mic_gate_opens: 0, mic_drops: 0,
      ...(this.resetReason === null ? {} : { reset_reason: this.resetReason }), sensor_skips: 0 });
    this.sensorsSent++;
  }

  setSensor(temperature: number | null, humidity: number | null, valid = temperature !== null && humidity !== null) {
    this.fixture = [];
    this.current = { temperature, humidity, valid };
  }
  queueSensors(samples: SensorSample[]) { this.fixture.push(...samples); }

  /** Sends ~0.4 s of loud audio then 2.1 s of silence: the gateway's VAD starts a voice turn (device busy). */
  speak() {
    const voice = Buffer.alloc(640);
    for (let i = 0; i < 320; i++) voice.writeInt16LE(i % 2 ? 4000 : -4000, i * 2);
    for (let i = 0; i < 20; i++) this.ws?.send(voice);
    for (let i = 0; i < 106; i++) this.ws?.send(Buffer.alloc(640));
  }

  /** Link stalls: nothing is sent or answered (no pong) but the socket stays open. */
  freeze() {
    this.frozen = true;
    clearInterval(this.timer);
  }

  /** Normal close, no reconnect until start() is called again. */
  async close() {
    this.stopped = true;
    clearInterval(this.timer); clearTimeout(this.reconnectTimer);
    const ws = this.ws;
    if (!ws || ws.readyState === WebSocket.CLOSED) return;
    const closed = new Promise<void>(resolve => ws.once('close', () => resolve()));
    if (this.frozen) ws.terminate(); else ws.close(1000, 'bye');
    await closed;
  }

  /** Power cycle: closes, then reconnects with uptime from ~0 and the given reset reason (default power on). */
  async reboot(resetReason: number | null = 1, bootDelayMs = 200) {
    await this.close();
    await new Promise(resolve => setTimeout(resolve, bootDelayMs));
    this.uptimeBase = 0; this.bootAt = Date.now() - bootDelayMs; this.resetReason = resetReason;
    await this.start();
  }

  /** Wi-Fi drop without a reboot: uptime keeps increasing. */
  async reconnect() {
    await this.close();
    await this.start();
  }
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? process.argv[index + 1] : undefined;
}

if (require.main === module) {
  const url = argument('url') ?? process.env.AIOT_SIM_URL ?? `ws://127.0.0.1:${process.env.PORT || 3100}/aiot`;
  const token = argument('token') ?? process.env.DEVICE_TOKEN;
  if (!token) { console.error('Usage: sim:esp32 -- --url ws://127.0.0.1:<PORT>/aiot --token <DEVICE_TOKEN> [--device ID] [--ack ok|slow|drop|mismatch]'); process.exit(2); }
  const sim = new Esp32Sim({ url, token, deviceId: argument('device'), ackMode: (argument('ack') as AckMode) ?? 'ok' });
  sim.on('message', message => { if (message.type !== 'display') console.log('<-', JSON.stringify(message).slice(0, 200)); });
  sim.on('disconnected', () => console.log('[sim] disconnected'));
  sim.start().then(() => console.log(`[sim] ${sim.deviceId} connected to ${url}`), error => { console.error(error.message); process.exitCode = 1; });
  process.on('SIGINT', () => { void sim.close().then(() => process.exit(0)); });
}
