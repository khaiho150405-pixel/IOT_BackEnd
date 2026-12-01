import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Server } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket, WebSocketServer, RawData } from 'ws';
import { AiotService, Sensor, DecisionValue, TurnOptions } from './aiot.service';
import { LedStyle, spokenDuration, temperatureColor } from './skills';
import { DueEvent, TimerEntry } from './timers';
import { HistoryStore } from './history';
import { applySpeakerVolume, HighPassFilter, UtteranceDetector } from './audio';
import { OledRenderer } from './display';
import { MusicLibrary } from './music';
import { AiotMqttService } from './mqtt.service';

interface Session {
  ws: WebSocket;
  id?: string;
  connectedAt: number;
  sensor?: Sensor;
  micSlot?: number;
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
  /** Last LED style this backend sent (firmware boots green, solid, brightness 40). */
  led: { color: [number, number, number]; effect: 'solid' | 'blink' | 'rainbow' | 'breathe' | 'alert'; brightness: number };
  ledMode: 'manual' | 'temperature';
  ledBeforePomodoro?: LedSnapshot;
  /** false until the firmware reported its real style (old firmware): then every part is (re)sent. */
  ledKnown: boolean;
  musicPlaying?: boolean;
  lastTempColorAt: number;
  /** When the assistant last finished answering: follow-ups within WAKE_WINDOW_MS need no wake word. */
  lastReplyAt: number;
  lastShown?: { text: string; answer?: string };
}

type LedSnapshot = Session['led'] & { enabled?: boolean };
const LED_EFFECTS = ['solid', 'blink', 'rainbow', 'breathe', 'alert'] as const;

const wakeWordEnabled = () => !/^(?:0|off|false|no)$/i.test(process.env.WAKE_WORD?.trim() || 'on');
const wakeWindowMs = () => Number(process.env.WAKE_WINDOW_MS) || 20_000;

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
  private deviceUptime = new Map<string, number>();
  private oled = new OledRenderer();
  private music = new MusicLibrary();
  constructor(
    @Inject(AiotService) private ai: AiotService,
    @Inject(HistoryStore) private history: HistoryStore,
    @Optional() @Inject(AiotMqttService) private mqtt?: AiotMqttService,
  ) {
    this.ai.timers?.onDue(event => { void this.onTimerDue(event); });
    this.ai.timers?.onChange(deviceId => this.pushCountdown(deviceId));
  }

  attach(server: Server) {
    this.mqtt?.setGateway(this);
    this.server = new WebSocketServer({ server, path: '/aiot', maxPayload: 8192, perMessageDeflate: false,
      verifyClient: ({ req }, done) => {
        const accepted = this.sessions.size < 8 &&
          authenticate(req.headers.authorization, process.env.DEVICE_TOKEN!);
        if (!accepted) console.warn(`WebSocket rejected from ${req.socket.remoteAddress}: auth or connection limit`);
        done(accepted, 401, 'Unauthorized');
      },
    });
    this.heartbeat = setInterval(() => {
      for (const s of this.sessions) {
        if (!s.alive) { s.ws.terminate(); continue; }
        s.alive = false;
        s.ws.ping();
      }
    }, 15000);
    this.heartbeat.unref();
    this.server.on('connection', (ws, req) => {
      const peer = req.socket.remoteAddress || 'unknown peer';
      const session: Session = {
        ws, connectedAt: Date.now(), highPass: new HighPassFilter(Number(process.env.MIC_HIGHPASS_HZ || 120)),
        detector: new UtteranceDetector(Number(process.env.VAD_RMS || 500),
          Number(process.env.VAD_SILENCE_MS || 850), Number(process.env.VAD_MAX_MS || 12000)),
        busy: false, lastTurn: 0, rateStart: Date.now(), rateBytes: 0, textCount: 0, alive: true,
        led: { color: [0, 255, 0], effect: 'solid', brightness: 40 }, ledMode: 'manual', lastTempColorAt: 0, lastReplyAt: 0,
        ledKnown: false,
        readyTimer: setTimeout(() => ws.close(1008, 'hello required'), 10000),
      };
      this.sessions.add(session);
      console.log(`WebSocket connected from ${peer}`);
      ws.on('pong', () => { session.alive = true; });
      ws.on('message', (data, binary) => {
        try { this.receive(session, data, binary); }
        catch (error) {
          console.warn(`WebSocket protocol rejected for ${session.id || peer}: ${(error as Error).message}`);
          ws.close(1008, 'invalid message');
        }
      });
      ws.on('close', (code, reason) => {
        console.log(`WebSocket closed for ${session.id || peer}: ${code} ${reason.toString()}`);
        clearTimeout(session.readyTimer);
        session.controller?.abort();
        session.pending?.reject(new Error('Device disconnected'));
        this.sessions.delete(session);
        // A replaced (stale) connection must not report the device offline.
        const replaced = [...this.sessions].some(other => other.id === session.id);
        if (session.id && !replaced) this.mqtt?.publishState(session.id, { connected: false });
      });
      ws.on('error', () => ws.terminate());
    });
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
      if (!s.id || !data.length || data.length % 2 || data.length > 4096) throw new Error('Invalid PCM');
      if (s.busy) return;
      const utterance = s.detector.push(s.highPass.process(data));
      if (utterance) {
        // Set busy synchronously, before any await. One request at a time/device.
        s.busy = true; s.lastTurn = Date.now();
        let energy = 0, peak = 0;
        for (let offset = 0; offset < utterance.length; offset += 2) {
          const sample = utterance.readInt16LE(offset);
          energy += sample * sample;
          peak = Math.max(peak, Math.abs(sample));
        }
        const rms = Math.round(Math.sqrt(energy / (utterance.length / 2)));
        console.log(`Voice capture: duration=${Math.round(utterance.length / 32)}ms rms=${rms} peak=${peak} device=${s.id}`);
        void this.processTurn(s, utterance);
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
      // Do not guess after a backend/device reconnect. New firmware reports its
      // logical LED state in hello; older firmware remains unknown until an ACK.
      s.ledEnabled = typeof message.led_enabled === 'boolean' ? message.led_enabled : undefined;
      const rgb = message.led_color;
      if (Array.isArray(rgb) && rgb.length === 3 && rgb.every((v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 255) &&
          LED_EFFECTS.includes(message.led_effect) && Number.isInteger(message.led_brightness)) {
        s.led = { color: [rgb[0], rgb[1], rgb[2]], effect: message.led_effect, brightness: message.led_brightness };
        s.ledKnown = true;
      }
      clearTimeout(s.readyTimer);
      console.log(`Device hello accepted: ${s.id}`);
      this.send(s, { type: 'status', state: 'listening' });
      const wake = (process.env.WAKE_WORDS?.split(/[|,;]/)[0]?.trim() || 'này em')
        .split(/\s+/).map(word => word.split('/')[0]).join(' ').replace(/^./u, c => c.toLocaleUpperCase('vi'));
      this.show(s, wakeWordEnabled() ? `Dạ em sẵn sàng rồi ạ.\nGọi "${wake}" để ra lệnh.` : 'Dạ em chào đại ca!\nEm sẵn sàng rồi ạ.');
      this.pushCountdown(s.id!);
      this.replayMissed(s.id!);
      this.mqtt?.publishState(s.id!, { connected: true, ledEnabled: s.ledEnabled, busy: false });
      return;
    }
    if (message.type === 'sensor') {
      // Diagnostics only: a falling uptime means the ESP32 rebooted (power dip,
      // reset), and mic_slot shows which I2S slot the firmware found the mic on.
      if (Number.isFinite(message.uptime_ms) && s.id) {
        const previous = this.deviceUptime.get(s.id);
        if (previous !== undefined && message.uptime_ms < previous)
          console.warn(`Device ${s.id} rebooted (uptime ${Math.round(previous / 1000)} s -> ${Math.round(message.uptime_ms / 1000)} s)`);
        this.deviceUptime.set(s.id, message.uptime_ms);
      }
      if (Number.isInteger(message.mic_slot) && message.mic_slot !== s.micSlot) {
        s.micSlot = message.mic_slot;
        console.log(`Device ${s.id} microphone slot ${message.mic_slot} (scores ${JSON.stringify(message.mic_scores)})`);
      }
      const { temperature: t, humidity: h } = message;
      s.sensor = message.valid === true && Number.isFinite(t) && Number.isFinite(h) &&
        t >= -40 && t <= 80 && h >= 0 && h <= 100 ? { temperature: t, humidity: h, receivedAt: Date.now() } : undefined;
      if (s.sensor && s.id) this.mqtt?.publishSensor(s.id!, s.sensor);
      if (s.sensor && s.ledMode === 'temperature') void this.followTemperature(s);
    } else if (message.type === 'ack' && s.pending && message.id === s.pending.id) {
      const expected = s.pending.action === 'on' ? true : s.pending.action === 'off' ? false : message.enabled;
      if (message.device === 'led' && message.action === s.pending.action && typeof message.enabled === 'boolean' &&
          message.enabled === expected) {
        s.ledEnabled = message.enabled;
        if (s.id) this.mqtt?.publishState(s.id!, { connected: true, ledEnabled: s.ledEnabled, busy: s.busy });
        s.pending.resolve();
      }
      else s.pending.reject(new Error('LED acknowledgement mismatch'));
    } else if (message.type === 'playback_done' && s.playback && s.playback.id === message.id) {
      s.playback.resolve();
    } else if (message.type === 'interrupt') {
      s.controller?.abort();
      if (s.controller) s.pending?.reject(new Error('Interrupted'));
      this.send(s, { type: 'audio_stop' });
      s.detector.reset();
      // processTurn's finally releases busy after the old work actually stops.
      if (!s.busy) this.send(s, { type: 'status', state: 'listening' });
    } else if (message.type === 'error') {
      s.pending?.reject(new Error('Device rejected command'));
      if (['audio_buffer_full', 'playback_stalled'].includes(message.message)) s.controller?.abort();
    }
  }

  getFirstOnlineDeviceId(): string | undefined {
    const session = [...this.sessions].find(s => s.id && s.ws.readyState === WebSocket.OPEN);
    return session?.id;
  }

  dashboardDevices() {
    return [...this.sessions].filter(s => s.id).map(s => ({
      id: s.id!,
      connected: s.ws.readyState === WebSocket.OPEN,
      connectedAt: new Date(s.connectedAt).toISOString(),
      busy: s.busy,
      ledEnabled: s.ledEnabled,
      sensor: s.sensor ? {
        temperature: s.sensor.temperature,
        humidity: s.sensor.humidity,
        receivedAt: new Date(s.sensor.receivedAt).toISOString(),
        stale: Date.now() - s.sensor.receivedAt >= 8000,
      } : null,
    }));
  }

  async setDashboardLed(deviceId: string, enabled: boolean) {
    const session = [...this.sessions].find(s => s.id === deviceId && s.ws.readyState === WebSocket.OPEN);
    if (!session) throw new Error('DEVICE_OFFLINE');
    if (session.busy || session.pending) throw new Error('DEVICE_BUSY');
    const controller = new AbortController();
    session.busy = true;
    session.detector.reset();
    try {
      this.send(session, { type: 'status', state: 'thinking' });
      await this.command(session, enabled ? 'on' : 'off', controller.signal);
      return this.dashboardDevices().find(device => device.id === deviceId);
    } finally {
      session.detector.reset();
      session.busy = false;
      if (session.ws.readyState === WebSocket.OPEN) this.send(session, { type: 'status', state: 'listening' });
    }
  }

  private show(s: Session, text: string, answer?: string) {
    s.lastShown = { text, answer };
    const pages = answer === undefined ? this.oled.pages(text) : this.oled.conversation(text, answer);
    const batch = randomUUID();
    pages.forEach((page, index) => this.send(s, {
      type: 'display', batch, index, total: pages.length, bitmap: page.toString('base64'),
    }));
  }

  private async command(s: Session, action: 'on' | 'off' | 'color' | 'effect' | 'brightness', signal: AbortSignal,
    payload: Record<string, unknown> = {}) {
    const id = randomUUID();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('LED acknowledgement timed out')), 3000);
      const aborted = () => finish(new Error('Interrupted'));
      const finish = (error?: Error) => {
        clearTimeout(timer); signal.removeEventListener('abort', aborted);
        s.pending = undefined;
        error ? reject(error) : resolve();
      };
      s.pending = { id, action, resolve: () => finish(), reject: finish };
      signal.addEventListener('abort', aborted, { once: true });
      if (signal.aborted) { aborted(); return; }
      try { this.send(s, { type: 'command', id, device: 'led', action, ...payload }); }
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
      for (let offset = 0; offset < pcm.length; offset += 640) {
        signal.throwIfAborted();
        if (s.ws.readyState !== WebSocket.OPEN || s.ws.bufferedAmount > 32768) throw new Error('Audio network too slow');
        const chunk = pcm.subarray(offset, offset + 640);
        await this.wait(new Promise<void>((resolve, reject) => s.ws.send(chunk, { binary: true }, error => error ? reject(error) : resolve())), signal);
        if (offset === 0) onFirstAudio?.();
        // Never catch up with an unbounded burst after a stalled event loop.
        await sleep(chunk.length / 32, undefined, { signal });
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

  submitDashboardText(deviceId: string, text: string): Promise<{
    transcript: string; reply: string; language: string; intent: DecisionValue['intent'];
  }> {
    const session = [...this.sessions].find(s => s.id === deviceId && s.ws.readyState === WebSocket.OPEN);
    if (!session) throw new Error('DEVICE_OFFLINE');
    if (session.busy || session.pending) throw new Error('DEVICE_BUSY');

    // Reserve the device before starting asynchronous AI work, just like VAD does.
    session.busy = true;
    session.lastTurn = Date.now();
    session.detector.reset();
    return new Promise((resolve, reject) => {
      let reported = false;
      const report = (decision?: DecisionValue) => {
        if (reported) return;
        reported = true;
        if (!decision) { reject(new Error('TURN_FAILED')); return; }
        resolve({ transcript: decision.transcript, reply: decision.reply,
          language: decision.language, intent: decision.intent });
      };
      void this.processTurn(session, { text: text.trim() }, report).catch(() => report());
    });
  }

  private async processTurn(s: Session, input: Buffer | { text: string },
    onReady?: (decision?: DecisionValue) => void): Promise<DecisionValue | undefined> {
    const controller = new AbortController();
    s.controller = controller;
    const signal = controller.signal;
    const started = performance.now();
    let deadlineExpired = false, textDelivered = false, readyReported = false;
    let readyReply: DecisionValue | undefined;
    let recoveryController: AbortController | undefined;
    const deliverText = () => {
      if (!readyReply || textDelivered) return;
      this.send(s, { type: 'transcript', text: readyReply.transcript, language: readyReply.language });
      this.send(s, { type: 'chat', reply: readyReply.reply, language: readyReply.language });
      this.show(s, readyReply.transcript, readyReply.reply);
      if (s.id && readyReply) this.mqtt?.publishChat(s.id, readyReply);
      textDelivered = true;
      readyReported = true;
      onReady?.(readyReply);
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
      clearTimeout(deadline);
      console.log(`Voice latency: audio=${Math.round(performance.now() - started)}ms device=${s.id}`);
    };
    try {
      // Audio needs the wake word unless the assistant just answered (follow-up window).
      const options: TurnOptions = { deviceId: s.id,
        wakeRequired: Buffer.isBuffer(input) && wakeWordEnabled() && Date.now() - s.lastReplyAt > wakeWindowMs() };
      this.send(s, { type: 'status', state: 'thinking' });
      // With the wake word on, most captures are room talk that will be ignored: keep the screen quiet.
      if (!options.wakeRequired) this.show(s, 'Đang nghe, đại ca...');
      const [tracks, recent] = await this.wait(Promise.all([this.music.catalog(), this.history.recent(s.id!)]), signal);
      const analysisTimeout = Number(process.env.ANALYSIS_TIMEOUT_MS) ||
        ((process.env.AI_PROVIDER || 'ollama').toLowerCase() === 'ollama' ? 20000 : 8000);
      const analysisSignal = AbortSignal.any([signal, AbortSignal.timeout(analysisTimeout)]);
      const availableTracks = tracks.map(({ id, title }) => ({ id, title }));
      const analysis = Buffer.isBuffer(input) ?
        this.ai.analyze(input, s.sensor, recent, availableTracks, analysisSignal, s.ledEnabled, options) :
        this.ai.analyzeText(input.text, s.sensor, recent, availableTracks, analysisSignal, s.ledEnabled, options);
      const decision = await this.wait(analysis, analysisSignal);
      signal.throwIfAborted();
      if (decision.intent === 'ignore') return;
      if (options.wakeRequired) this.show(s, 'Đang nghe, đại ca...');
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
      const speechWork = this.ai.speak(decision.reply, signal, decision.language).then(
        value => ({ value, error: undefined }), error => ({ value: undefined, error }));
      let music: Buffer | undefined;
      if (decision.intent === 'led_on' || decision.intent === 'led_off') {
        await this.command(s, decision.intent === 'led_on' ? 'on' : 'off', signal);
      }
      if (decision.action?.pomodoro === 'start' && !s.ledBeforePomodoro) s.ledBeforePomodoro = this.snapshot(s);
      if (decision.action?.led) await this.applyLedStyle(s, decision.action.led, signal);
      if (decision.action?.pomodoro === 'stop') await this.restoreLed(s, signal); else if (decision.intent === 'music_play') music = await this.wait(this.music.read(decision.trackId), signal);
      else if (decision.intent === 'music_stop') this.send(s, { type: 'audio_stop' });
      signal.throwIfAborted();
      readyReply = decision;
      void this.history.add(s.id!, decision.transcript, decision.reply, decision.intent)
        .catch(() => console.error('History write failed; response still delivered'));
      this.send(s, { type: 'status', state: 'thinking' });
      // Show the confirmed result now; either Gemini audio or prepared speech follows quickly.
      deliverText();
      let speech: { value?: Buffer; error?: unknown };
      try {
        const configuredLocalTtsWait = Number(process.env.LOCAL_TTS_TIMEOUT_MS || 22000);
        const localTtsWait = Number.isFinite(configuredLocalTtsWait) ?
          Math.min(30000, Math.max(2200, configuredLocalTtsWait)) : 22000;
        const speechWait = (process.env.AI_PROVIDER || 'ollama').toLowerCase() === 'ollama' ? localTtsWait : 2200;
        speech = await this.wait(speechWork, AbortSignal.any([signal, AbortSignal.timeout(speechWait)]));
        if (speech.error) throw speech.error;
      } catch (error) {
        if (signal.aborted) throw error;
        console.warn(`TTS slow/failed: ${(error as Error).message}`);
        this.send(s, { type: 'notice', code: 'tts_fallback' });
        try {
          const fallbackPhrase = /^en/i.test(decision.language) ?
            'Yes boss, I am right here.' : 'Dạ em nghe rõ rồi đại ca.';
          speech = { value: await this.wait(this.ai.speak(fallbackPhrase, signal, decision.language),
            AbortSignal.any([signal, AbortSignal.timeout(2000)])) };
        } catch (fallbackError) {
          console.warn(`Prepared response voice unavailable: ${(fallbackError as Error).message}`);
          speech = { value: undefined, error: fallbackError };
        }
      }
      if (speech.value) await this.stream(s, speech.value, signal, false, firstAudio);
      if (music) {
        s.musicPlaying = true;
        try { await this.stream(s, music, signal, true, firstAudio); } finally { s.musicPlaying = false; }
      }
    } catch (error) {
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
            const fallback = await this.wait(this.ai.speak(recoveryText, recoveryController.signal),
              AbortSignal.any([recoveryController.signal, AbortSignal.timeout(1500)]));
            await this.stream(s, fallback, recoveryController.signal, false, firstAudio);
          } catch (fallbackError) {
            console.warn(`Prepared timeout voice unavailable: ${(fallbackError as Error).message}`);
          }
        } catch { s.ws.close(1011, 'delivery failed'); }
      }
    } finally {
      clearTimeout(deadline);
      controller.abort();
      recoveryController?.abort();
      if (readyReply && readyReply.intent !== 'ignore') s.lastReplyAt = Date.now();
      s.detector.reset(); s.busy = false; s.controller = undefined;
      if (!readyReported) onReady?.();
      if (s.ws.readyState === WebSocket.OPEN) {
        try {
          this.send(s, { type: 'audio_stop' });
          this.send(s, { type: 'status', state: 'listening' });
        } catch { s.ws.close(1011, 'delivery failed'); }
      }
    }
    return readyReply;
  }
  // ---------------------------------------------------------------------------
  // LED styles (colour, effect, brightness, temperature mode)
  // ---------------------------------------------------------------------------
  private async applyLedStyle(s: Session, style: LedStyle, signal: AbortSignal) {
    if (style.mode === 'temperature') {
      s.ledMode = 'temperature';
      s.lastTempColorAt = 0;
      const color = s.sensor ? temperatureColor(s.sensor.temperature) : s.led.color;
      await this.setLed(s, { color, effect: 'solid' }, signal);
    } else if (style.color || style.effect) s.ledMode = 'manual';
    let brightness: number | undefined;
    if (style.brightness === 'up') brightness = Math.min(255, Math.max(s.led.brightness * 2, s.led.brightness + 40));
    else if (style.brightness === 'down') brightness = Math.max(8, Math.round(s.led.brightness / 2));
    else if (typeof style.brightness === 'number') brightness = style.brightness;
    if (style.mode !== 'temperature') await this.setLed(s, { color: style.color, effect: style.effect, brightness }, signal);
    else if (brightness !== undefined) await this.setLed(s, { brightness }, signal);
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
    // Colour/effect/brightness commands switch the firmware LED on; restore "off" when it was off.
    if (next.enabled === false && s.ledEnabled !== false) await this.command(s, 'off', signal);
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
    if (!s || !this.ai.timers) return;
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
    if (!delivered) {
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
      if (Date.now() > giveUp) { console.warn(`[Timer] ${entry.kind} for ${entry.deviceId} postponed until it reconnects`); return false; }
      // An alarm/timer is more important than a song: stop the music instead of ringing minutes late.
      if (s?.musicPlaying && entry.kind !== 'pomodoro') s.controller?.abort(new Error('Timer due'));
      await sleep(500);
      s = this.online(entry.deviceId);
    }
    const controller = new AbortController();
    s.busy = true; s.controller = controller;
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
      if (options.alert) await this.setLed(s, { color: entry.kind === 'alarm' ? [255, 0, 0] : [255, 90, 0], effect: 'alert' }, signal);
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
      s.lastReplyAt = Date.now(); // "tắt báo thức"/"còn bao lâu" right after works without the wake word
      if (s.ws.readyState === WebSocket.OPEN) {
        try { this.send(s, { type: 'audio_stop' }); this.send(s, { type: 'status', state: 'listening' }); } catch { /* closed */ }
      }
      this.pushCountdown(entry.deviceId);
    }
    return true;
  }
  onModuleDestroy() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const s of this.sessions) { s.controller?.abort(); s.ws.terminate(); }
    this.server?.close();
  }
}
