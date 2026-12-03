import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Server } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket, WebSocketServer, RawData } from 'ws';
import { AiotService, Sensor, DecisionValue, TurnOptions, TurnTiming, wakeWordEnabled } from './aiot.service';
import { LedStyle, spokenDuration, temperatureColor } from './skills';
import { DueEvent, TimerEntry } from './timers';
import { HistoryStore } from './history';
import type { ChatOutcome } from './entities/chat-log.entity';
import { applySpeakerVolume, decodeImaAdpcm, HighPassFilter, UtteranceDetector } from './audio';
import { OledRenderer } from './display';
import { MusicLibrary } from './music';
import { AiotMqttService } from './mqtt.service';
import { SensorMonitor } from './sensor-monitor';
import { AuthService } from '../auth/auth.service';
import { routeUpgrade } from '../network/upgrade';
import { laptopAddressFor } from '../network/mdns';
import { DeviceDiagnostics } from '../web/device-control/diagnostics';

interface Session {
  ws: WebSocket;
  id?: string;
  /** TCP peer: 127.0.0.1 when the device comes through the Cloudflare tunnel. */
  peer: string;
  /** Heartbeat periods in a row without any pong or message. */
  missed?: number;
  connectedAt: number;
  sensor?: Sensor;
  micSlot?: number;
  /** Microphone uplink codec announced in hello: raw PCM16 (older firmware) or IMA ADPCM. */
  micCodec?: 'pcm' | 'ima_adpcm';
  ledEnabled?: boolean;
  detector: UtteranceDetector;
  highPass: HighPassFilter;
  busy: boolean;
  controller?: AbortController;
  lastTurn: number;
  pending?: { id: string; action: string; resolve: () => void; reject: (error: Error) => void };
  readyTimer: NodeJS.Timeout;
  rateStart: number;
  rateBytes: number;
  textCount: number;
  alive: boolean;
  playback?: { id: string; resolve: () => void };
  /** Until then a reply may follow without the assistant's name (conversation window). */
  followUntil?: number;
  followTimer?: NodeJS.Timeout;
  /** Last LED style this backend sent (firmware boots green, solid, brightness 40). */
  led: { color: [number, number, number]; effect: 'solid' | 'blink' | 'rainbow' | 'breathe' | 'alert'; brightness: number };
  ledMode: 'manual' | 'temperature';
  ledBeforePomodoro?: LedSnapshot;
  /** false until the firmware reported its real style (old firmware): then every part is (re)sent. */
  ledKnown: boolean;
  supportsCountdown?: boolean;
  musicPlaying?: boolean;
  /** A song started from the app (not by a voice turn): the one "stop" must end. */
  music?: { id: string; trackId: string; title: string };
  /** The last LED command that timed out: an ACK that still arrives later corrects the state. */
  lateAck?: { id: string; action: string };
  lastTempColorAt: number;
}

type LedSnapshot = Session['led'] & { enabled?: boolean };
const LED_EFFECTS = ['solid', 'blink', 'rainbow', 'breathe', 'alert'] as const;


/** Speaker audio frame: 64 ms of PCM16 at 16 kHz (the device accepts up to 4096 bytes). */
const AUDIO_FRAME_BYTES = 2048;

/** ESP-IDF esp_reset_reason_t, reported by the firmware with each sensor message. */
const RESET_REASONS: Record<number, string> = {
  0: 'unknown (e.g. after flashing over USB)', 1: 'power on', 2: 'external pin (RESET button)', 3: 'software restart', 4: 'crash (panic)',
  5: 'interrupt watchdog', 6: 'task watchdog', 7: 'watchdog', 8: 'deep sleep', 9: 'brownout (power dip)', 10: 'SDIO',
};

export function authenticate(header: string | undefined, token: string): boolean {
  const supplied = Buffer.from(header || '');
  const expected = Buffer.from(`Bearer ${token}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

@Injectable()
export class AiotGateway implements OnModuleDestroy {
  private server?: WebSocketServer;
  private sessions = new Set<Session>();
  private heartbeat?: NodeJS.Timeout;
  private closing = false;
  private deviceUptime = new Map<string, number>();
  /** Last valid reading per device, kept after the board goes offline ("Mẫu cuối lúc..."). */
  private lastSensors = new Map<string, Sensor>();
  private oled = new OledRenderer();
  private music = new MusicLibrary();
  /** Uptime, RSSI and reset reason of every board; DeviceControlService stores what it emits. */
  readonly diagnostics = new DeviceDiagnostics();
  /** Package CB: told when this gateway concludes a board is online (hello) or offline (link closed or heartbeat lost). */
  private presenceListeners: Array<(deviceId: string, online: boolean) => void> = [];
  /** LG2: told when a board ACKs an LED on/off from any path (button, schedule, rule, voice, typed text, late ACK). */
  private ledAckListeners: Array<(deviceId: string, enabled: boolean, at: number) => void> = [];
  constructor(
    @Inject(AiotService) private ai: AiotService,
    @Inject(HistoryStore) private history: HistoryStore,
    @Optional() @Inject(AiotMqttService) private mqtt?: AiotMqttService,
    @Optional() @Inject(AuthService) private auth?: AuthService,
    @Optional() @Inject(SensorMonitor) private monitor?: SensorMonitor,
  ) {
    this.ai.timers?.onDue(event => { void this.onTimerDue(event); });
    this.ai.timers?.onChange(deviceId => this.pushCountdown(deviceId));
  }

  attach(server: Server) {
    this.mqtt?.setGateway(this);
    // Alerts: MQTT (retained, Home Assistant "Cảnh báo") and a short note on the OLED when idle.
    this.monitor?.onAlert((deviceId, alert, raised) => {
      this.mqtt?.publishAlert(deviceId, this.monitor!.activeAlerts(deviceId));
      const session = [...this.sessions].find(s => s.id === deviceId && s.ws.readyState === WebSocket.OPEN);
      if (raised && session && !session.busy) this.show(session, `Cảnh báo!
${alert.message}`);
    });
    // noServer + routeUpgrade: /aiot shares the HTTP server with the browser /api/live channel.
    this.server = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false,
      verifyClient: ({ req }, done) => {
        const peer = req.socket.remoteAddress;
        if (this.sessions.size >= 8) {
          console.warn(`WebSocket rejected from ${peer}: connection limit (8 sessions)`);
          return done(false, 503, 'Too many connections');
        }
        if (!authenticate(req.headers.authorization, process.env.DEVICE_TOKEN!)) {
          // Never log the token itself; the header length is enough to spot a missing or different token.
          const header = req.headers.authorization;
          console.warn(`WebSocket rejected from ${peer}: wrong device token ` +
            `(${header ? `Authorization header of ${header.length} chars` : 'no Authorization header'}; ` +
            `WS_TOKEN in include/config.h or the token saved on the device must equal DEVICE_TOKEN)`);
          return done(false, 401, 'Unauthorized');
        }
        done(true);
      },
    });
    routeUpgrade(server, '/aiot', this.server);
    this.heartbeat = setInterval(() => {
      for (const s of this.sessions) {
        // Through the Cloudflare tunnel the device's link sometimes stalls for 10-20 s and then
        // recovers; allow 3 silent periods (45 s) there, 1 (15 s) on the LAN.
        if (!s.alive) {
          s.missed = (s.missed ?? 0) + 1;
          const allowed = /^(127\.|::1$|::ffff:127\.)/.test(s.peer) ? Number(process.env.TUNNEL_HEARTBEAT_MISSES || 3) : 1;
          if (s.missed >= allowed) {
            console.warn(`Heartbeat timeout for ${s.id || 'unknown device'}: no pong/message in ${15 * s.missed} s`);
            s.ws.terminate(); continue;
          }
          console.warn(`Device ${s.id || 'unknown'} silent for ${15 * s.missed} s (tunnel); waiting`);
        } else s.missed = 0;
        s.alive = false;
        s.ws.ping();
      }
    }, 15000);
    this.heartbeat.unref();
    this.server.on('connection', (ws, req) => {
      const peer = req.socket.remoteAddress || 'unknown peer';
      const session: Session = {
        ws, peer, connectedAt: Date.now(), highPass: new HighPassFilter(Number(process.env.MIC_HIGHPASS_HZ || 120)),
        detector: new UtteranceDetector(Number(process.env.VAD_RMS || 500),
          Number(process.env.VAD_SILENCE_MS || 1200), Number(process.env.VAD_MAX_MS || 12000)),
        busy: false, lastTurn: 0, rateStart: Date.now(), rateBytes: 0, textCount: 0, alive: true,
        led: { color: [0, 255, 0], effect: 'solid', brightness: 40 }, ledMode: 'manual', lastTempColorAt: 0,
        ledKnown: false,
        readyTimer: setTimeout(() => ws.close(1008, 'hello required'), 10000),
      };
      this.sessions.add(session);
      console.log(`WebSocket connected from ${peer}`);
      ws.on('pong', () => { session.alive = true; });
      ws.on('message', (data, binary) => {
        // Any message proves the link is alive (sensor reports every 2 s): a pong delayed
        // by the public tunnel must not get a healthy device disconnected.
        session.alive = true;
        try { this.receive(session, data, binary); }
        catch (error) {
          console.warn(`WebSocket protocol rejected for ${session.id || peer}: ${(error as Error).message}`);
          ws.close(1008, 'invalid message');
        }
      });
      ws.on('close', (code, reason) => {
        this.stopFollowWindow(session);
        console.log(`WebSocket closed for ${session.id || peer}: ${code} ${reason.toString()} after ${Math.round((Date.now() - session.connectedAt) / 1000)} s`);
        clearTimeout(session.readyTimer);
        session.controller?.abort();
        session.pending?.reject(new Error('Device disconnected'));
        this.sessions.delete(session);
        // A replaced (stale) connection must not report the device offline.
        const replaced = [...this.sessions].some(other => other.id === session.id);
        if (session.id && !replaced) this.mqtt?.publishState(session.id, { connected: false });
        // Not when the backend itself shuts down: the board did not go offline.
        if (session.id && !replaced && !this.closing) this.emitPresence(session.id, false);
      });
      ws.on('error', () => ws.terminate());
    });
  }

  onPresence(listener: (deviceId: string, online: boolean) => void) { this.presenceListeners.push(listener); }
  onLedAck(listener: (deviceId: string, enabled: boolean, at: number) => void) { this.ledAckListeners.push(listener); }
  private emitLedAck(s: Session, action: string, enabled: boolean) {
    if (!s.id || (action !== 'on' && action !== 'off')) return;
    for (const listener of this.ledAckListeners) {
      try { listener(s.id, enabled, Date.now()); } catch (error) { console.warn(`LED ACK listener failed: ${(error as Error).message}`); }
    }
  }
  private emitPresence(deviceId: string, online: boolean) {
    for (const listener of this.presenceListeners) {
      try { listener(deviceId, online); } catch (error) { console.warn(`Presence listener failed: ${(error as Error).message}`); }
    }
  }

  /** MIC_DEBUG=1: once per second, the microphone level the detector sees (compare with VAD_RMS). */
  private micLevels = new WeakMap<Session, { start: number; energy: number; samples: number; peak: number }>();
  private logMicLevel(s: Session, pcm: Buffer) {
    let level = this.micLevels.get(s);
    if (!level) this.micLevels.set(s, level = { start: Date.now(), energy: 0, samples: 0, peak: 0 });
    for (let offset = 0; offset + 1 < pcm.length; offset += 2) {
      const sample = pcm.readInt16LE(offset);
      level.energy += sample * sample; level.samples++;
      level.peak = Math.max(level.peak, Math.abs(sample));
    }
    if (Date.now() - level.start < 1000) return;
    const rms = Math.round(Math.sqrt(level.energy / Math.max(1, level.samples)));
    console.log(`Mic level ${s.id}: rms=${rms} peak=${level.peak} (VAD_RMS=${process.env.VAD_RMS || 500})`);
    this.micLevels.set(s, { start: Date.now(), energy: 0, samples: 0, peak: 0 });
  }

  private send(session: Session, message: unknown) {
    if (session.ws.readyState !== WebSocket.OPEN) throw new Error('Device disconnected');
    if (session.ws.bufferedAmount > 65536) throw new Error('Device network too slow');
    session.ws.send(JSON.stringify(message));
  }

  private receive(s: Session, raw: RawData, binary: boolean) {
    const data = Buffer.isBuffer(raw) ? raw : Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw);
    if (Date.now() - s.rateStart > 1000) {
      s.rateStart = Date.now(); s.rateBytes = 0; s.textCount = 0;
    }
    s.rateBytes += data.length;
    if (s.rateBytes > 96000 || (!binary && ++s.textCount > 64)) throw new Error('Rate limit');
    if (binary) {
      if (!s.id || !data.length || data.length > 4096) throw new Error('Invalid PCM');
      const pcm = s.micCodec === 'ima_adpcm' ? decodeImaAdpcm(data) : data;
      if (pcm.length % 2) throw new Error('Invalid PCM');
      if (s.busy || s.pending) return;
      const filtered = s.highPass.process(pcm);
      if (process.env.MIC_DEBUG === '1') this.logMicLevel(s, filtered);
      const utterance = s.detector.push(filtered);
      if (utterance) {
        // Set busy synchronously, before any await. One request at a time/device.
        s.busy = true; s.lastTurn = Date.now(); this.publishBusy(s);
        this.stopFollowWindow(s);
        let energy = 0, peak = 0;
        for (let offset = 0; offset < utterance.length; offset += 2) {
          const sample = utterance.readInt16LE(offset);
          energy += sample * sample;
          peak = Math.max(peak, Math.abs(sample));
        }
        const rms = Math.round(Math.sqrt(energy / (utterance.length / 2)));
        console.log(`Voice capture: duration=${Math.round(utterance.length / 32)}ms rms=${rms} peak=${peak} device=${s.id}`);
        // Speech that began inside the follow-up window needs no name ("Trợ lý ơi") again.
        const spokeAt = Date.now() - utterance.length / 32;
        const requireWake = !(s.followUntil && spokeAt <= s.followUntil);
        void this.processTurn(s, utterance, undefined, requireWake);
      }
      return;
    }
    const message = JSON.parse(data.toString('utf8'));
    if (!s.id) {
      if (message.type !== 'hello' || typeof message.device_id !== 'string' ||
          !/^[A-Za-z0-9:_-]{1,64}$/.test(message.device_id) ||
          message.audio?.format !== 'pcm_s16le' || message.audio.sample_rate !== 16000 ||
          message.audio.channels !== 1) throw new Error('Invalid hello');
      // A device only reconnects when its previous connection is gone (reboot,
      // Wi-Fi drop), but that TCP socket can linger here for up to two heartbeat
      // periods. Rejecting the new one kept the device offline that long, so the
      // newest connection always wins and the stale one is dropped.
      for (const other of this.sessions) {
        if (other !== s && other.id === message.device_id) {
          console.log(`Replacing stale connection for ${message.device_id}`);
          other.controller?.abort();
          other.ws.terminate();
        }
      }
      s.id = message.device_id;
      s.micCodec = message.mic_codec === 'ima_adpcm' ? 'ima_adpcm' : 'pcm';
      // Do not guess after a backend/device reconnect. New firmware reports its
      // logical LED state in hello; older firmware remains unknown until an ACK.
      s.ledEnabled = typeof message.led_enabled === 'boolean' ? message.led_enabled : undefined;
      const rgb = message.led_color;
      if (Array.isArray(rgb) && rgb.length === 3 && rgb.every((v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 255) &&
          LED_EFFECTS.includes(message.led_effect) && Number.isInteger(message.led_brightness)) {
        s.led = { color: [rgb[0], rgb[1], rgb[2]], effect: message.led_effect, brightness: message.led_brightness };
        s.ledKnown = true;
      }
      s.supportsCountdown = message.countdown === true || s.ledKnown;
      clearTimeout(s.readyTimer);
      console.log(`Device hello accepted: ${s.id}`);
      this.emitPresence(s.id!, true);
      // Register new devices so owners/admins can name them and grant access.
      void this.auth?.touchDevice(s.id!).catch(error => console.warn(`Device registry failed: ${(error as Error).message}`));
      this.sendListening(s);
      this.show(s, 'Dạ em chào đại ca!\nEm sẵn sàng rồi ạ.');
      this.pushCountdown(s.id!);
      this.replayMissed(s.id!);
      this.mqtt?.publishState(s.id!, { connected: true, ledEnabled: s.ledEnabled, busy: false });
      this.mqtt?.publishAlert(s.id!, this.monitor?.activeAlerts(s.id!) ?? []);
      this.sendLanHint(s, message);
      return;
    }
    if (message.type === 'sensor') {
      // Diagnostics only: a falling uptime means the ESP32 rebooted (power dip,
      // reset), and mic_slot shows which I2S slot the firmware found the mic on.
      if (Number.isFinite(message.uptime_ms) && s.id) {
        const previous = this.deviceUptime.get(s.id);
        if (previous !== undefined && message.uptime_ms < previous)
          console.warn(`Device ${s.id} rebooted (uptime ${Math.round(previous / 1000)} s -> ${Math.round(message.uptime_ms / 1000)} s` +
            `${Number.isInteger(message.reset_reason) ? `, reason: ${RESET_REASONS[message.reset_reason] ?? message.reset_reason}` : ''})`);
        this.deviceUptime.set(s.id, message.uptime_ms);
      }
      if (s.id) this.diagnostics.observe(s.id, {
        uptimeMs: Number.isFinite(message.uptime_ms) ? message.uptime_ms : null,
        rssiDbm: Number.isFinite(message.rssi) ? Math.round(message.rssi) : null,
        resetReasonCode: Number.isInteger(message.reset_reason) ? message.reset_reason : null,
        at: Date.now(),
      });
      if (Number.isInteger(message.mic_slot) && message.mic_slot !== s.micSlot) {
        s.micSlot = message.mic_slot;
        console.log(`Device ${s.id} microphone slot ${message.mic_slot} (scores ${JSON.stringify(message.mic_scores)})`);
      }
      // A slow firmware network loop delays LED acks, sensor reports and heartbeats.
      if (Number.isFinite(message.loop_max_ms) &&
          (message.loop_max_ms >= 300 || process.env.DEVICE_DEBUG === '1'))
        console.warn(`Device ${s.id} loop ${message.loop_max_ms} ms (slowest: ${message.loop_slow || '?'}, rssi ${message.rssi} dBm, mic peak ${message.mic_peak_rms ?? '?'}, gate opens ${message.mic_gate_opens ?? '?'}, dropped ${message.mic_drops ?? '?'})`);
      const { temperature: t, humidity: h } = message;
      s.sensor = message.valid === true && Number.isFinite(t) && Number.isFinite(h) &&
        t >= -40 && t <= 80 && h >= 0 && h <= 100 ? { temperature: t, humidity: h, receivedAt: Date.now() } : undefined;
      if (s.sensor && s.id) {
        this.lastSensors.set(s.id, s.sensor);
        this.mqtt?.publishSensor(s.id!, s.sensor);
        this.monitor?.record(s.id, s.sensor.temperature, s.sensor.humidity, s.sensor.receivedAt);
      }
      if (s.sensor && s.ledMode === 'temperature') void this.followTemperature(s);
    } else if (message.type === 'ack' && s.pending && message.id === s.pending.id) {
      const expected = s.pending.action === 'on' ? true : s.pending.action === 'off' ? false : message.enabled;
      if (message.device === 'led' && message.action === s.pending.action && typeof message.enabled === 'boolean' &&
          message.enabled === expected) {
        s.ledEnabled = message.enabled;
        if (s.id) this.mqtt?.publishState(s.id!, { connected: true, ledEnabled: s.ledEnabled, busy: s.busy });
        this.emitLedAck(s, s.pending.action, message.enabled);
        s.pending.resolve();
      }
      else s.pending.reject(new Error('LED acknowledgement mismatch'));
    } else if (message.type === 'ack' && !s.pending && s.lateAck && message.id === s.lateAck.id) {
      // The ACK came after the timeout: the board did run the command, so fix the state we show.
      if (message.device === 'led' && message.action === s.lateAck.action && typeof message.enabled === 'boolean') {
        s.ledEnabled = message.enabled;
        if (s.id) this.mqtt?.publishState(s.id!, { connected: true, ledEnabled: s.ledEnabled, busy: s.busy });
        this.emitLedAck(s, s.lateAck.action, message.enabled);
      }
      s.lateAck = undefined;
    } else if (message.type === 'playback_done' && s.playback && s.playback.id === message.id) {
      s.playback.resolve();
    } else if (message.type === 'interrupt') {
      s.controller?.abort();
      if (s.controller) s.pending?.reject(new Error('Interrupted'));
      this.send(s, { type: 'audio_stop' });
      s.detector.reset();
      // processTurn's finally releases busy after the old work actually stops.
      if (!s.busy) this.sendListening(s);
    } else if (message.type === 'error') {
      s.pending?.reject(new Error('Device rejected command'));
      if (['audio_buffer_full', 'playback_stalled'].includes(message.message)) s.controller?.abort();
    }
  }

  getFirstOnlineDeviceId(): string | undefined {
    const session = [...this.sessions].find(s => s.id && s.ws.readyState === WebSocket.OPEN);
    return session?.id;
  }

  /** The last valid reading of a device that is not connected now (never used while it is online). */
  lastSensor(deviceId: string): Sensor | undefined {
    return this.lastSensors.get(deviceId);
  }

  dashboardDevices() {
    return [...this.sessions].filter(s => s.id).map(s => ({
      id: s.id!,
      connected: s.ws.readyState === WebSocket.OPEN,
      connectedAt: new Date(s.connectedAt).toISOString(),
      busy: s.busy,
      ledEnabled: s.ledEnabled,
      // Song started from the app, or a voice turn's song (no id): shown to signed-in accounts only.
      playing: s.music ? { playbackId: s.music.id, trackId: s.music.trackId, title: s.music.title } : s.musicPlaying ? { playbackId: null, trackId: null, title: null } : null,
      sensor: s.sensor ? {
        temperature: s.sensor.temperature,
        humidity: s.sensor.humidity,
        receivedAt: new Date(s.sensor.receivedAt).toISOString(),
        stale: Date.now() - s.sensor.receivedAt >= 8000,
      } : null,
      alerts: this.monitor?.activeAlerts(s.id!) ?? [],
    }));
  }

  async setDashboardLed(deviceId: string, enabled: boolean) {
    const session = [...this.sessions].find(s => s.id === deviceId && s.ws.readyState === WebSocket.OPEN);
    if (!session) throw new Error('DEVICE_OFFLINE');
    if (session.busy || session.pending) throw new Error('DEVICE_BUSY');
    const controller = new AbortController();
    session.busy = true; this.publishBusy(session);
    session.detector.reset();
    try {
      this.send(session, { type: 'status', state: 'thinking' });
      await this.command(session, enabled ? 'on' : 'off', controller.signal);
      return this.dashboardDevices().find(device => device.id === deviceId);
    } finally {
      session.detector.reset();
      session.busy = false; this.publishBusy(session);
      if (session.ws.readyState === WebSocket.OPEN) this.sendListening(session);
    }
  }

  /**
   * A device that came through the tunnel (wss) but sits on the same Wi-Fi as this laptop is
   * told the laptop's LAN address, so it can switch to a direct ws:// link (milliseconds instead
   * of a Cloudflare round trip; TLS writes through the tunnel stalled the device loop for
   * seconds). The device falls back to wss by itself if the direct link does not connect.
   */
  private sendLanHint(s: Session, hello: any) {
    if (process.env.LAN_HINT === 'false' || !/^(127\.|::1$|::ffff:127\.)/.test(s.peer)) return;
    if (typeof hello.ip !== 'string' || typeof hello.netmask !== 'string') return;
    const host = laptopAddressFor(hello.ip, hello.netmask);
    if (!host) return;
    console.log(`Device ${s.id} is on the laptop's network (${hello.ip}): suggesting ws://${host}:${process.env.PORT || 3100}`);
    this.send(s, { type: 'lan_hint', host, port: Number(process.env.PORT || 3100) });
  }

  private show(s: Session, text: string, answer?: string) {
    const pages = answer === undefined ? this.oled.pages(text) : this.oled.conversation(text, answer);
    const batch = randomUUID();
    pages.forEach((page, index) => this.send(s, {
      type: 'display', batch, index, total: pages.length, bitmap: page.toString('base64'),
    }));
  }

  /**
   * Sends an LED command and waits for the device ACK. LED commands are idempotent, so a command
   * whose frame or ACK was delayed (Wi-Fi retry, busy device loop) is simply re-sent with the
   * same id; the first matching ACK wins and later duplicates are ignored.
   */
  private async command(s: Session, action: 'on' | 'off' | 'color' | 'effect' | 'brightness', signal: AbortSignal,
    payload: Record<string, unknown> = {}) {
    if (s.pending) throw new Error('DEVICE_BUSY');
    const id = randomUUID();
    const started = performance.now();
    const resendMs = Number(process.env.LED_ACK_RESEND_MS || 1500);
    const timeoutMs = Number(process.env.LED_ACK_TIMEOUT_MS || 6000);
    const message = { type: 'command', id, device: 'led', action, ...payload };
    let attempts = 1;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('LED acknowledgement timed out')), timeoutMs);
      const resend = setInterval(() => {
        try { this.send(s, message); attempts++; } catch (error) { finish(error as Error); }
      }, resendMs);
      const aborted = () => finish(new Error('Interrupted'));
      const finish = (error?: Error) => {
        clearTimeout(timer); clearInterval(resend); signal.removeEventListener('abort', aborted);
        if (s.pending?.id === id) s.pending = undefined;
        if (error?.message === 'LED acknowledgement timed out') s.lateAck = { id, action };
        const elapsed = Math.round(performance.now() - started);
        if (error || elapsed > 1000 || process.env.DEVICE_DEBUG === '1')
          console[error ? 'warn' : 'log'](`LED ${action} ${error ? 'failed' : 'ack'} after ${elapsed} ms (${attempts} send${attempts > 1 ? 's' : ''}) device=${s.id}`);
        error ? reject(error) : resolve();
      };
      s.pending = { id, action, resolve: () => finish(), reject: finish };
      signal.addEventListener('abort', aborted, { once: true });
      if (signal.aborted) { aborted(); return; }
      try { this.send(s, message); }
      catch (error) { finish(error as Error); }
    });
  }

  private async stream(s: Session, pcm: Buffer, signal: AbortSignal, music = false, onFirstAudio?: () => void) {
    signal.throwIfAborted();
    pcm = applySpeakerVolume(pcm);
    const id = randomUUID();
    const finished = new Promise<void>(resolve => { s.playback = { id, resolve }; });
    this.send(s, { type: 'audio_start', id, duration_ms: Math.ceil(pcm.length / 32), mode: music ? 'music' : 'speech' });
    try {
      // Paced by the clock with a lead: the device holds up to 2 s, so the first LEAD_MS go out
      // at once and the rest stays LEAD_MS ahead of playback. Sending exactly in real time
      // (20 ms, then sleep 20 ms) drifted behind by the send time of every frame and Wi-Fi
      // jitter emptied the device buffer: choppy speech with clicks.
      const leadMs = Number(process.env.SPEAKER_LEAD_MS || 700);
      const started = performance.now();
      for (let offset = 0; offset < pcm.length; offset += AUDIO_FRAME_BYTES) {
        signal.throwIfAborted();
        if (s.ws.readyState !== WebSocket.OPEN || s.ws.bufferedAmount > 32768) throw new Error('Audio network too slow');
        const ahead = offset / 32 - (performance.now() - started);
        if (ahead > leadMs) await sleep(ahead - leadMs, undefined, { signal });
        const chunk = pcm.subarray(offset, offset + AUDIO_FRAME_BYTES);
        await this.wait(new Promise<void>((resolve, reject) => s.ws.send(chunk, { binary: true }, error => error ? reject(error) : resolve())), signal);
        if (offset === 0) onFirstAudio?.();
      }
      this.send(s, { type: 'audio_end', id });
      await this.wait(finished, AbortSignal.any([signal, AbortSignal.timeout(4000)]));
    } catch (error) {
      if (s.ws.readyState === WebSocket.OPEN) this.send(s, { type: 'audio_stop' });
      throw error;
    } finally {
      s.playback = undefined;
    }
  }

  // Also bounds local file/database work and providers that ignore AbortSignal.
  private wait<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
      const aborted = () => reject(signal.reason || new Error('Interrupted'));
      signal.addEventListener('abort', aborted, { once: true });
      work.then(value => { signal.removeEventListener('abort', aborted); resolve(value); },
        error => { signal.removeEventListener('abort', aborted); reject(error); });
      if (signal.aborted) { signal.removeEventListener('abort', aborted); aborted(); }
    });
  }

  /** Songs the app may start (same library as the voice assistant). */
  async musicTracks(): Promise<Array<{ id: string; title: string }>> {
    return (await this.music.catalog()).map(({ id, title }) => ({ id, title }));
  }

  /**
   * Starts a song on the board, like a voice "phát nhạc" but without the AI. The device is busy
   * for the whole song, so a second play (or an LED command) gets DEVICE_BUSY.
   */
  async playMusic(deviceId: string, trackId: string): Promise<{ playbackId: string; trackId: string; title: string }> {
    const session = [...this.sessions].find(s => s.id === deviceId && s.ws.readyState === WebSocket.OPEN);
    if (!session) throw new Error('DEVICE_OFFLINE');
    if (session.busy || session.pending) throw new Error('DEVICE_BUSY');
    const track = (await this.music.catalog()).find(row => row.id === trackId);
    if (!track) throw new Error('TRACK_NOT_FOUND');
    if (session.busy || session.pending || session.ws.readyState !== WebSocket.OPEN) throw new Error('DEVICE_BUSY');
    const controller = new AbortController();
    session.busy = true; session.controller = controller; session.detector.reset();
    this.publishBusy(session);
    let pcm: Buffer;
    try { pcm = await this.music.read(trackId); }
    catch (error) {
      session.busy = false; session.controller = undefined; this.publishBusy(session);
      throw error;
    }
    const music = { id: randomUUID(), trackId, title: track.title };
    session.music = music; session.musicPlaying = true;
    void (async () => {
      try {
        this.send(session, { type: 'status', state: 'thinking' });
        await this.stream(session, pcm, controller.signal, true);
      } catch (error) {
        if (!controller.signal.aborted) console.warn(`Music ${trackId} stopped early on ${deviceId}: ${(error as Error).message}`);
      } finally {
        controller.abort();
        session.music = undefined; session.musicPlaying = false; session.controller = undefined;
        session.detector.reset(); session.busy = false; this.publishBusy(session);
        if (session.ws.readyState === WebSocket.OPEN) {
          try { this.send(session, { type: 'audio_stop' }); this.sendListening(session); } catch { session.ws.close(1011, 'delivery failed'); }
        }
      }
    })();
    return { playbackId: music.id, trackId, title: track.title };
  }

  /**
   * Ends the song playing right now (from the app or from a voice turn). With `playbackId` it only
   * acts on that very playback, so a late click on an old screen cannot cut a newer song.
   */
  stopMusic(deviceId: string, playbackId?: string): { stopped: boolean; playbackId?: string } {
    const session = [...this.sessions].find(s => s.id === deviceId && s.ws.readyState === WebSocket.OPEN);
    if (!session) throw new Error('DEVICE_OFFLINE');
    if (!session.music && !session.musicPlaying) return { stopped: false };
    if (playbackId && session.music && session.music.id !== playbackId) return { stopped: false, playbackId: session.music.id };
    const current = session.music?.id;
    session.controller?.abort(new Error('Stopped'));
    try { this.send(session, { type: 'audio_stop' }); } catch { /* the stream's own cleanup closes */ }
    return { stopped: true, playbackId: current };
  }

  submitDashboardText(deviceId: string, text: string): Promise<{
    transcript: string; reply: string; language: string; intent: DecisionValue['intent'];
    /** The saved turn (GET /api/devices/:id/conversations), for the link under the answer. */
    conversationId: string | null;
  }> {
    const session = [...this.sessions].find(s => s.id === deviceId && s.ws.readyState === WebSocket.OPEN);
    if (!session) throw new Error('DEVICE_OFFLINE');
    if (session.busy || session.pending) throw new Error('DEVICE_BUSY');

    // Reserve the device before starting asynchronous AI work, just like VAD does.
    session.busy = true; this.publishBusy(session);
    session.lastTurn = Date.now();
    session.detector.reset();
    return new Promise((resolve, reject) => {
      let reported = false;
      const report = (decision?: DecisionValue, conversationId?: string) => {
        if (reported) return;
        reported = true;
        if (!decision) { reject(new Error('TURN_FAILED')); return; }
        resolve({ transcript: decision.transcript, reply: decision.reply,
          language: decision.language, intent: decision.intent, conversationId: conversationId ?? null });
      };
      void this.processTurn(session, { text: text.trim() }, report).catch(() => report());
    });
  }

  private async processTurn(s: Session, input: Buffer | { text: string },
    onReady?: (decision?: DecisionValue, conversationId?: string) => void, requireWake = false): Promise<DecisionValue | undefined> {
    const controller = new AbortController();
    s.controller = controller;
    const signal = controller.signal;
    const started = performance.now();
    let deadlineExpired = false, textDelivered = false, readyReported = false;
    let readyReply: DecisionValue | undefined;
    let recoveryController: AbortController | undefined;
    // Conversation log (package HT): source, provider, outcome and per-stage times (SPEC 6),
    // all counted from `started` = end of capture or command received.
    const source = Buffer.isBuffer(input) ? 'mic' as const : 'keyboard' as const;
    const timing: TurnTiming = {};
    // Gói AI: cài đặt trợ lý chụp một lần lúc bắt đầu lượt; lưu cài đặt giữa chừng chỉ áp dụng từ lượt sau.
    const config = this.ai.turnConfig?.();
    const localTurn = config ? config.provider === 'ollama' || config.fallback : (process.env.AI_PROVIDER || 'ollama').toLowerCase() === 'ollama';
    let decided: DecisionValue | undefined, turnId: string | undefined, outcome: ChatOutcome = 'ok';
    let ttsMs: number | null = null, firstAudioMs: number | null = null, saved: Promise<unknown> | undefined;
    const since = () => Math.round(performance.now() - started);
    const deliverText = () => {
      if (!readyReply || textDelivered) return;
      this.send(s, { type: 'transcript', text: readyReply.transcript, language: readyReply.language });
      this.send(s, { type: 'chat', reply: readyReply.reply, language: readyReply.language });
      this.show(s, readyReply.transcript, readyReply.reply);
      if (s.id && readyReply) this.mqtt?.publishChat(s.id, readyReply);
      textDelivered = true;
      readyReported = true;
      onReady?.(readyReply, turnId);
      // The deadline is for the first user-visible result. Once the OLED/chat has
      // the confirmed answer, give TTS its own bounded window instead of aborting it.
      clearTimeout(deadline);
      console.log(`Voice latency: text=${Math.round(performance.now() - started)}ms device=${s.id}`);
    };
    const responseTimeout = Number(process.env.RESPONSE_TIMEOUT_MS || 30000);
    const deadline = setTimeout(() => {
      deadlineExpired = true; controller.abort(new Error('Response deadline exceeded'));
    }, responseTimeout);
    const firstAudio = () => {
      if (firstAudioMs === null) firstAudioMs = since();
      clearTimeout(deadline);
      console.log(`Voice latency: audio=${Math.round(performance.now() - started)}ms device=${s.id}`);
    };
    try {
      const options: TurnOptions = { deviceId: s.id, wakeRequired: requireWake && this.wakeRequired() };
      // Not enumerable: the options keep their old shape for logs and existing tests.
      Object.defineProperty(options, 'timing', { value: timing, enumerable: false });
      if (config) Object.defineProperty(options, 'config', { value: config, enumerable: false });
      this.send(s, { type: 'status', state: 'thinking' });
      // With the wake word on, most captures are room talk that will be ignored: keep the screen quiet.
      if (!options.wakeRequired) this.show(s, 'Đang nghe, đại ca...');
      const [tracks, recent] = await this.wait(Promise.all([this.music.catalog(), this.history.recent(s.id!)]), signal);
      const analysisTimeout = Number(process.env.ANALYSIS_TIMEOUT_MS) || (localTurn ? 20000 : 8000);
      const analysisSignal = AbortSignal.any([signal, AbortSignal.timeout(analysisTimeout)]);
      const availableTracks = tracks.map(({ id, title }) => ({ id, title }));
      const analysis = Buffer.isBuffer(input) ?
        this.ai.analyze(input, s.sensor, recent, availableTracks, analysisSignal, s.ledEnabled, options) :
        this.ai.analyzeText(input.text, s.sensor, recent, availableTracks, analysisSignal, s.ledEnabled, options);
      const decision = await this.wait(analysis, analysisSignal);
      signal.throwIfAborted();
      if (decision.intent === 'ignore') return;
      decided = decision;
      console.log(`[AI Decision] Transcript: "${decision.transcript}" | Intent: "${decision.intent}" | Reply: "${decision.reply}"`);
      if (process.env.DEMO_FAST_CONFIRMATIONS === 'true') {
        if (decision.intent === 'led_on') decision.reply = 'Em đã bật đèn, đại ca.';
        else if (decision.intent === 'led_off') decision.reply = 'Em đã tắt đèn, đại ca.';
      }
      if (decision.intent === 'environment' && (process.env.DEMO_FAST_CONFIRMATIONS === 'true' || !/\d+/.test(decision.reply))) {
        const sensor = s.sensor;
        if (sensor && Date.now() - sensor.receivedAt < 8000) {
          decision.reply = /^en/i.test(decision.language) ?
            `The room temperature is ${sensor.temperature.toFixed(1)} degrees Celsius, humidity is ${sensor.humidity.toFixed(0)} percent, boss.` :
            `Em đo được ${sensor.temperature.toFixed(1).replace('.', ',')} độ C, độ ẩm ${sensor.humidity.toFixed(1).replace('.', ',')} phần trăm, đại ca.`;
        }
      }
      // Generate speech while waiting for the device ACK. Only deliver after ACK.
      // TTS runs in parallel with the LED ACK: its time is recorded on its own, never added to the others.
      const ttsStarted = performance.now();
      const speechWork = this.ai.speak(decision.reply, signal, decision.language, config).then(
        value => ({ value, error: undefined, ms: Math.round(performance.now() - ttsStarted) }),
        error => ({ value: undefined, error, ms: null }));
      let music: Buffer | undefined;
      if (decision.intent === 'led_on' || decision.intent === 'led_off') {
        await this.command(s, decision.intent === 'led_on' ? 'on' : 'off', signal);
        // Spoken commands come from someone in the room; they are logged but not account-bound.
        if (Buffer.isBuffer(input)) void this.auth?.audit({ username: 'voice', source: 'voice',
          action: decision.intent === 'led_on' ? 'led:on' : 'led:off', deviceId: s.id, detail: decision.transcript });
      }
      if (decision.action?.pomodoro === 'start' && !s.ledBeforePomodoro) s.ledBeforePomodoro = this.snapshot(s);
      if (decision.action?.led) await this.applyLedStyle(s, decision.action.led, signal);
      if (decision.action?.pomodoro === 'stop') await this.restoreLed(s, signal);
      if (decision.intent === 'music_play') music = await this.wait(this.music.read(decision.trackId), signal);
      else if (decision.intent === 'music_stop') this.send(s, { type: 'audio_stop' });
      signal.throwIfAborted();
      readyReply = decision;
      turnId = randomUUID();
      saved = this.history.add(s.id!, decision.transcript, decision.reply, decision.intent, {
        id: turnId, source, provider: timing.provider ?? null, outcome: 'ok',
        asrMs: timing.asrMs ?? null, llmMs: timing.llmMs ?? null, totalMs: since(),
      }).catch(() => console.error('History write failed; response still delivered'));
      this.send(s, { type: 'status', state: 'thinking' });
      // Show the confirmed result now; either Gemini audio or prepared speech follows quickly.
      deliverText();
      let speech: { value?: Buffer; error?: unknown };
      try {
        const configuredLocalTtsWait = Number(process.env.LOCAL_TTS_TIMEOUT_MS || 22000);
        const localTtsWait = Number.isFinite(configuredLocalTtsWait) ?
          Math.min(30000, Math.max(2200, configuredLocalTtsWait)) : 22000;
        const speechWait = localTurn ? localTtsWait : 2200;
        const spoken = await this.wait(speechWork, AbortSignal.any([signal, AbortSignal.timeout(speechWait)]));
        speech = spoken;
        if (spoken.error) throw spoken.error;
        ttsMs = spoken.ms;
      } catch (error) {
        if (signal.aborted) throw error;
        console.warn(`TTS slow/failed: ${(error as Error).message}`);
        this.send(s, { type: 'notice', code: 'tts_fallback' });
        outcome = 'tts_fallback';
        try {
          const fallbackPhrase = /^en/i.test(decision.language) ?
            'Yes boss, I am right here.' : 'Dạ em nghe rõ rồi đại ca.';
          speech = { value: await this.wait(this.ai.speak(fallbackPhrase, signal, decision.language, config),
            AbortSignal.any([signal, AbortSignal.timeout(2000)])) };
        } catch (fallbackError) {
          console.warn(`Prepared response voice unavailable: ${(fallbackError as Error).message}`);
          speech = { value: undefined, error: fallbackError };
          outcome = 'no_voice';
        }
      }
      if (speech.value) await this.stream(s, speech.value, signal, false, firstAudio);
      if (music) {
        s.musicPlaying = true;
        try { await this.stream(s, music, signal, true, firstAudio); } finally { s.musicPlaying = false; }
      }
    } catch (error) {
      if (turnId) outcome = 'interrupted';
      // No answer: a typed command, or a spoken one already understood (e.g. LED without ACK), is
      // still logged as failed. Unanswered room talk is not.
      else if (s.id && (source === 'keyboard' || decided) && (!signal.aborted || deadlineExpired)) {
        const late = deadlineExpired || (error as Error).name === 'TimeoutError';
        void this.history.add(s.id, decided?.transcript ?? (input as { text: string }).text, '', decided?.intent ?? '', {
          source, provider: timing.provider ?? null, outcome: late ? 'timeout' : 'failed',
          asrMs: timing.asrMs ?? null, llmMs: timing.llmMs ?? null,
        }).catch(() => console.error('History write failed'));
      }
      if ((!signal.aborted || deadlineExpired) && s.ws.readyState === WebSocket.OPEN) {
        const timedOut = deadlineExpired || (error as Error).name === 'TimeoutError';
        console[timedOut ? 'warn' : 'error'](timedOut ? 'Voice turn timed out:' : 'Turn failed:', (error as Error).message);
        try {
          deliverText();
          this.send(s, { type: 'notice', code: timedOut ? 'response_timeout' : 'turn_failed' });
          clearTimeout(deadline);
          if (!textDelivered) this.show(s, timedOut ? 'Mạng phản hồi chậm.\nĐại ca thử lại nhé!' :
            'Dạ em chưa nghe rõ.\nĐại ca nói lại giúp em nhé.');
          recoveryController = new AbortController();
          s.controller = recoveryController;
          try {
            // Say what actually happened: "chậm phản hồi" only for real timeouts.
            const recoveryText = timedOut ? 'Em đang chậm phản hồi, đại ca nói lại giúp em nhé.' :
              'Dạ em nghe chưa rõ, đại ca nói lại giúp em nhé.';
            const fallback = await this.wait(this.ai.speak(recoveryText, recoveryController.signal, undefined, config),
              AbortSignal.any([recoveryController.signal, AbortSignal.timeout(1500)]));
            await this.stream(s, fallback, recoveryController.signal, false, firstAudio);
          } catch (fallbackError) {
            console.warn(`Prepared timeout voice unavailable: ${(fallbackError as Error).message}`);
          }
        } catch { s.ws.close(1011, 'delivery failed'); }
      }
    } finally {
      // After the insert, which runs in the background so it never delays the answer.
      if (turnId) void saved?.then(() => this.history.finish(turnId!, { outcome, ttsMs, firstAudioMs }))
        .catch(() => console.error('History update failed'));
      clearTimeout(deadline);
      controller.abort();
      recoveryController?.abort();
      s.detector.reset(); s.busy = false; s.controller = undefined; this.publishBusy(s);
      if (!readyReported) onReady?.();
      if (s.ws.readyState === WebSocket.OPEN) {
        try {
          this.send(s, { type: 'audio_stop' });
          // After an answer the user may go on talking without the name for a while.
          if (readyReply) this.startFollowWindow(s);
          this.sendListening(s);
        } catch { s.ws.close(1011, 'delivery failed'); }
      }
    }
    return readyReply;
  }
  /** Keeps MQTT's retained state (busy, LED) in step with every turn start and end. */
  private publishBusy(s: Session) {
    if (s.id && s.ws.readyState === WebSocket.OPEN)
      this.mqtt?.publishState(s.id, { connected: true, ledEnabled: s.ledEnabled, busy: s.busy });
  }
  private wakeRequired(): boolean {
    // Cài đặt trên web (gói AI) có thể bật/tắt tên gọi; không có thì theo WAKE_WORD.
    return this.ai.wakeRequired ? this.ai.wakeRequired() : wakeWordEnabled();
  }
  /**
   * Tells the device it may record again, whether the assistant name is needed, and how long
   * the no-name window still lasts: the OLED status bar counts it down ("NGHE LENH 9s").
   */
  private sendListening(s: Session) {
    const followMs = s.followUntil ? Math.max(0, Math.round(s.followUntil - Date.now())) : 0;
    this.send(s, { type: 'status', state: 'listening', wake: this.wakeRequired(), follow_ms: followMs });
  }
  /**
   * Opens the no-name-needed window (WAKE_FOLLOWUP_MS, default 10 s). The device counts it
   * down on its status bar; when it ends, the content area shows the "call my name" hint.
   * A new turn (busy) or a disconnect cancels the end-of-window hint.
   */
  private startFollowWindow(s: Session) {
    const configured = Number(process.env.WAKE_FOLLOWUP_MS ?? process.env.WAKE_WINDOW_MS ?? 10000);
    const windowMs = Number.isFinite(configured) && configured >= 0 ? Math.min(configured, 2 ** 31 - 1) : 10000;
    this.stopFollowWindow(s);
    s.followUntil = this.wakeRequired() && windowMs > 0 ? Date.now() + windowMs : undefined;
    if (!s.followUntil || windowMs < 1000) return;
    s.followTimer = setTimeout(() => {
      s.followTimer = undefined;
      if (s.busy || s.ws.readyState !== WebSocket.OPEN) return;
      try { this.show(s, 'Gọi "Trợ lý ơi"\nđể ra lệnh nhé.'); } catch { /* device gone */ }
    }, windowMs);
  }
  private stopFollowWindow(s: Session) {
    clearTimeout(s.followTimer); s.followTimer = undefined;
  }

  // ---------------------------------------------------------------------------
  // LED styles (colour, effect, brightness, temperature mode)
  // ---------------------------------------------------------------------------
  private async applyLedStyle(s: Session, style: LedStyle, signal: AbortSignal) {
    if (style.mode === 'temperature') {
      const color = s.sensor ? temperatureColor(s.sensor.temperature) : s.led.color;
      await this.setLed(s, { color, effect: 'solid' }, signal);
    }
    let brightness: number | undefined;
    if (style.brightness === 'up') brightness = Math.min(255, Math.max(s.led.brightness * 2, s.led.brightness + 40));
    else if (style.brightness === 'down') brightness = Math.max(8, Math.round(s.led.brightness / 2));
    else if (typeof style.brightness === 'number') brightness = style.brightness;
    if (style.mode !== 'temperature') await this.setLed(s, { color: style.color, effect: style.effect, brightness }, signal);
    else if (brightness !== undefined) await this.setLed(s, { brightness }, signal);
    if (style.mode === 'temperature') {
      s.ledMode = 'temperature';
      s.lastTempColorAt = 0;
    } else if (style.color || style.effect) s.ledMode = 'manual';
  }

  /** Sends only what changes; each part is acknowledged by the firmware. */
  private snapshot(s: Session): LedSnapshot { return { ...s.led, color: [...s.led.color], enabled: s.ledEnabled }; }

  private async setLed(s: Session, next: Partial<LedSnapshot>, signal: AbortSignal) {
    const force = !s.ledKnown;
    if (next.color && (force || next.color.join() !== s.led.color.join())) {
      const [r, g, b] = next.color;
      await this.command(s, 'color', signal, { r, g, b });
      s.led.color = [r, g, b];
    }
    if (next.effect && (force || next.effect !== s.led.effect)) {
      await this.command(s, 'effect', signal, { effect: next.effect });
      s.led.effect = next.effect;
    }
    if (next.brightness !== undefined && (force || next.brightness !== s.led.brightness)) {
      await this.command(s, 'brightness', signal, { value: next.brightness });
      s.led.brightness = next.brightness;
    }
    if (next.color && next.effect && next.brightness !== undefined) s.ledKnown = true;
    if (next.enabled !== undefined && s.ledEnabled !== next.enabled) {
      await this.command(s, next.enabled ? 'on' : 'off', signal);
    }
  }

  private async restoreLed(s: Session, signal: AbortSignal) {
    const before = s.ledBeforePomodoro;
    s.ledBeforePomodoro = undefined;
    if (before) await this.setLed(s, before, signal);
  }

  /** Temperature mode: re-colour at most every 15 s, only when idle and the colour really changes. */
  private async followTemperature(s: Session) {
    if (!s.sensor || s.busy || s.pending || s.ledEnabled === false || Date.now() - s.lastTempColorAt < 15_000) return;
    const color = temperatureColor(s.sensor.temperature);
    s.lastTempColorAt = Date.now();
    if (color.every((value, i) => Math.abs(value - s.led.color[i]) < 12)) return;
    try { await this.setLed(s, { color }, AbortSignal.timeout(4000)); }
    catch (error) { console.warn(`Temperature LED update failed: ${(error as Error).message}`); }
  }

  // ---------------------------------------------------------------------------
  // Timers, alarms, Pomodoro
  // ---------------------------------------------------------------------------
  private online(deviceId: string) {
    return [...this.sessions].find(s => s.id === deviceId && s.ws.readyState === WebSocket.OPEN);
  }

  /** OLED countdown for the device's nearest timer/Pomodoro phase (alarms only in their last hour). */
  private countdownRefresh = new Map<string, NodeJS.Timeout>();
  private missed = new Map<string, { entry: TimerEntry; event: DueEvent; at: number }[]>();

  private pushCountdown(deviceId: string) {
    clearTimeout(this.countdownRefresh.get(deviceId));
    this.countdownRefresh.delete(deviceId);
    const s = this.online(deviceId);
    if (!s?.supportsCountdown || !this.ai.timers) return;
    const now = Date.now();
    const alarm = this.ai.timers.list(deviceId).find(e => e.kind === 'alarm' && e.dueAt - now > 3_600_000);
    if (alarm) {
      const refresh = setTimeout(() => this.pushCountdown(deviceId), Math.min(2 ** 31 - 1, alarm.dueAt - now - 3_600_000 + 500));
      refresh.unref?.();
      this.countdownRefresh.set(deviceId, refresh);
    }
    const next = this.ai.timers.list(deviceId).find(e => e.kind !== 'alarm' || e.dueAt - now <= 3_600_000);
    const label = !next ? '' : next.kind === 'alarm' ? 'BAO THUC' : next.kind === 'timer' ? 'HEN GIO' :
      next.pomodoro?.phase === 'break' ? 'NGHI' : 'TAP TRUNG';
    try { this.send(s, { type: 'countdown', ms: next ? Math.max(1, next.dueAt - now) : 0, label }); } catch { /* offline */ }
  }

  /** Announcements that could not be delivered (device offline) are replayed on its next hello, within 1 h. */
  private replayMissed(deviceId: string) {
    const queued = this.missed.get(deviceId);
    this.missed.delete(deviceId);
    for (const item of queued ?? []) if (Date.now() - item.at < 3_600_000) void this.onTimerDue(item.event);
  }

  private async onTimerDue({ entry, next }: DueEvent) {
    const p = entry.pomodoro;
    let text: string, repeat = 1, alert = false;
    let after: Partial<Session['led']> | 'restore' | undefined;
    if (entry.kind === 'timer') {
      text = entry.label ? `Reng reng! Hết ${spokenDuration(entry.durationMs ?? 0)} rồi, đại ca nhớ ${entry.label} nhé!` :
        `Reng reng! Hết ${spokenDuration(entry.durationMs ?? 0)} hẹn giờ rồi đại ca ơi!`;
      repeat = 2; alert = true;
    } else if (entry.kind === 'alarm') {
      text = entry.label ? `Đến giờ rồi đại ca ơi! Em nhắc đại ca ${entry.label}.` : 'Reng reng! Đến giờ báo thức rồi, đại ca dậy thôi!';
      repeat = 3; alert = true;
    } else if (p?.phase === 'focus' && next) {
      text = `Hết ${p.focusMin} phút tập trung rồi! Đại ca nghỉ ${p.breakMin} phút nhé.`;
      after = { color: [0, 255, 0], effect: 'breathe' };
    } else if (p?.phase === 'focus') {
      text = `Hoàn thành ${p.cycles} lượt Pomodoro rồi, đại ca giỏi quá!`;
      after = 'restore';
    } else {
      text = `Hết giờ nghỉ rồi, vào lượt tập trung thứ ${next?.pomodoro?.cycle ?? (p?.cycle ?? 0) + 1} trong ${p?.focusMin ?? 25} phút nào!`;
      after = { color: [255, 0, 0], effect: 'solid' };
    }
    console.log(`[Timer] ${entry.kind} due for ${entry.deviceId}: ${text}`);
    const delivered = await this.announce(entry, text, { repeat, alert, after });
    if (!delivered && !this.closing) {
      const queue = this.missed.get(entry.deviceId) ?? [];
      queue.push({ entry, event: { entry, next }, at: Date.now() });
      this.missed.set(entry.deviceId, queue.slice(-5));
    }
  }

  /**
   * Speaks a timer/alarm message on the device: waits (up to 10 min) for the
   * device to be online and idle, blinks the LED for alerts, repeats the
   * message, and stops early on the BOOT-button interrupt.
   */
  private async announce(entry: TimerEntry, text: string,
    options: { repeat: number; alert: boolean; after?: Partial<Session['led']> | 'restore' }): Promise<boolean> {
    const giveUp = Date.now() + 10 * 60_000;
    let s = this.online(entry.deviceId);
    while (!s || s.busy || s.pending) {
      if (this.closing) return false;
      if (Date.now() > giveUp) { console.warn(`[Timer] ${entry.kind} for ${entry.deviceId} postponed until it reconnects`); return false; }
      // An alarm/timer is more important than a song: stop the music instead of ringing minutes late.
      if (s?.musicPlaying && entry.kind !== 'pomodoro') s.controller?.abort(new Error('Timer due'));
      await sleep(500, undefined, { ref: false });
      s = this.online(entry.deviceId);
    }
    const controller = new AbortController();
    s.busy = true; s.controller = controller;
    this.publishBusy(s);
    this.stopFollowWindow(s);
    s.detector.reset();
    const signal = controller.signal;
    const before = this.snapshot(s);
    const hour = this.ai.world.parts().hour;
    // Prepare the morning briefing while the alarm rings (weather fetch + TTS take seconds).
    const briefWork = entry.kind === 'alarm' && !entry.label && hour >= 4 && hour < 11 ?
      this.ai.briefing(s.sensor, s.id, signal).then(async text => ({ text, pcm: await this.ai.speak(text, signal) })) : undefined;
    briefWork?.catch(() => undefined);
    try {
      this.show(s, text);
      if (options.alert) {
        try {
          await this.setLed(s, { color: entry.kind === 'alarm' ? [255, 0, 0] : [255, 90, 0], effect: 'alert' }, signal);
        } catch (error) {
          if (signal.aborted) throw error;
          console.warn(`[Timer] LED alert unavailable: ${(error as Error).message}`);
        }
      }
      let pcm: Buffer | undefined;
      try { pcm = await this.wait(this.ai.speak(text, signal), AbortSignal.any([signal, AbortSignal.timeout(12_000)])); }
      catch (error) { if (signal.aborted) throw error; console.warn(`[Timer] voice unavailable: ${(error as Error).message}`); }
      for (let i = 0; pcm && i < options.repeat; i++) {
        if (i) await sleep(1200, undefined, { signal });
        await this.stream(s, pcm, signal);
      }
      // A morning alarm continues with the briefing.
      if (briefWork) {
        // Keeps the firmware's 15 s "server stuck" watchdog fed while the briefing finishes.
        this.send(s, { type: 'status', state: 'thinking' });
        const brief = await this.wait(briefWork, AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
        this.show(s, brief.text);
        await this.stream(s, brief.pcm, signal);
      }
    } catch (error) {
      if (!signal.aborted) console.warn(`[Timer] announcement failed: ${(error as Error).message}`);
    } finally {
      // Restore the LED even after an interrupt, then apply the next Pomodoro colour.
      s.controller = undefined; // a second BOOT press must not cancel the restore
      const restore = AbortSignal.timeout(6000);
      try {
        if (options.alert) await this.setLed(s, before, restore);
        if (options.after === 'restore') await this.restoreLed(s, restore);
        else if (options.after) await this.setLed(s, options.after, restore);
      } catch (error) { console.warn(`[Timer] LED restore failed: ${(error as Error).message}`); }
      s.busy = false; s.controller = undefined; s.detector.reset();
      this.publishBusy(s);
      if (s.ws.readyState === WebSocket.OPEN) {
        try {
          this.send(s, { type: 'audio_stop' });
          this.startFollowWindow(s);
          this.sendListening(s);
        } catch { /* closed */ }
      }
      this.pushCountdown(entry.deviceId);
    }
    return true;
  }
  onModuleDestroy() {
    this.closing = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const timer of this.countdownRefresh.values()) clearTimeout(timer);
    this.countdownRefresh.clear();
    for (const s of this.sessions) { this.stopFollowWindow(s); s.controller?.abort(); s.ws.terminate(); }
    this.server?.close();
  }

  // ------------------------------------------------------------ package LU: rule action "nói"

  /**
   * Says one sentence on the board: OLED text, then speech once. It never waits or queues: the
   * board must be online and idle now, otherwise `delivered: false` with the reason. The BOOT
   * button stops it like any other speech. Turns and timers are untouched.
   */
  async sayText(deviceId: string, text: string): Promise<{ delivered: boolean; reason?: 'offline' | 'busy' | 'no_voice' | 'interrupted' }> {
    const s = this.online(deviceId);
    if (!s) return { delivered: false, reason: 'offline' };
    if (s.busy || s.pending) return { delivered: false, reason: 'busy' };
    const controller = new AbortController();
    s.busy = true; s.controller = controller;
    this.publishBusy(s);
    this.stopFollowWindow(s);
    s.detector.reset();
    try {
      this.show(s, text);
      const pcm = await this.wait(this.ai.speak(text, controller.signal), AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]));
      await this.stream(s, pcm, controller.signal);
      return { delivered: true };
    } catch (error) {
      console.warn(`[Say] not spoken on ${deviceId}: ${(error as Error).message}`);
      return { delivered: false, reason: controller.signal.aborted ? 'interrupted' : 'no_voice' };
    } finally {
      s.controller = undefined; s.detector.reset(); s.busy = false;
      this.publishBusy(s);
      if (s.ws.readyState === WebSocket.OPEN) {
        try { this.send(s, { type: 'audio_stop' }); this.sendListening(s); } catch { s.ws.close(1011, 'delivery failed'); }
      }
    }
  }
}
