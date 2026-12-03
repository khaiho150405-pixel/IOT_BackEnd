import { Inject, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AiotGateway } from '../../aiot/aiot.gateway';
import { AuthService } from '../../auth/auth.service';
import type { AuthUser } from '../../auth/auth.service';
import { DatabaseService } from '../db/database.service';
import { WebError, deviceError } from '../errors';
import { recordLedAck, restoreLedAcks } from './ack-times';
import type { BootEvent, DeviceDiagnosticsState } from './diagnostics';

/** Who is asking, for the audit log, and the request's Idempotency-Key (if any). */
export interface ControlContext {
  actor: { user?: AuthUser | null; source: 'web' | 'app' | 'voice' | 'mqtt' | 'system'; ip?: string };
  requestId?: string;
}

/** Diagnostics are written at most this often per device (a boot is written at once). */
const PERSIST_EVERY_MS = 60_000;

/**
 * The one way REST, schedules and rules drive the board (PLAN 3.1 / DK): LED with ACK, a song,
 * stop, typed text. It adds nothing to the protocol; it only turns gateway failures into stable
 * error codes, writes the audit trail and keeps the diagnostics of every board.
 */
@Injectable()
export class DeviceControlService implements OnApplicationBootstrap {
  private readonly lastSaved = new Map<string, number>();
  /** LED ACK rows are written one after another (an upsert per device). */
  private ledWrites: Promise<void> = Promise.resolve();

  constructor(
    @Inject(AiotGateway) private readonly gateway: AiotGateway,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  // ------------------------------------------------------------ commands

  /** Sets the LED to the target state and waits for the board's ACK (504 ACK_TIMEOUT without one). */
  async setLed(deviceId: string, enabled: boolean, context: ControlContext) {
    const entry = this.entry(context, enabled ? 'led:on' : 'led:off', deviceId);
    try {
      // "Lần đổi gần nhất" is stamped by the gateway's LED ACK hook (see onApplicationBootstrap).
      const result = await this.gateway.setDashboardLed(deviceId, enabled);
      void this.auth.audit(entry);
      return result;
    } catch (error) {
      void this.auth.audit({ ...entry, result: 'error', detail: this.detail(context, (error as Error).message) });
      return deviceError(error, 'ESP32 đang xử lý lượt khác (giọng nói hoặc phát nhạc).');
    }
  }

  async listTracks(deviceId: string) {
    const [tracks, devices] = [await this.gateway.musicTracks(), this.gateway.dashboardDevices()];
    return { tracks, playing: devices.find(d => d.id === deviceId)?.playing ?? null };
  }

  async playTrack(deviceId: string, trackId: string, context: ControlContext) {
    const entry = this.entry(context, 'music:play', deviceId, trackId);
    try {
      const result = await this.gateway.playMusic(deviceId, trackId);
      void this.auth.audit(entry);
      return result;
    } catch (error) {
      void this.auth.audit({ ...entry, result: 'error', detail: this.detail(context, `${trackId}: ${(error as Error).message}`) });
      return this.musicError(error);
    }
  }

  /** Ends the song playing now. `stopped: false` is not an error: there was nothing (or nothing newer) to stop. */
  async stopMusic(deviceId: string, context: ControlContext, playbackId?: string) {
    const entry = this.entry(context, 'music:stop', deviceId);
    try {
      const result = this.gateway.stopMusic(deviceId, playbackId);
      void this.auth.audit(entry);
      return result;
    } catch (error) {
      void this.auth.audit({ ...entry, result: 'error', detail: this.detail(context, (error as Error).message) });
      return deviceError(error, 'ESP32 đang bận.');
    }
  }

  /** A typed command: the same path as a spoken one, without ASR. */
  async submitText(deviceId: string, text: string, context: ControlContext) {
    const entry = this.entry(context, 'chat', deviceId);
    try {
      const result = await this.gateway.submitDashboardText(deviceId, text);
      void this.auth.audit({ ...entry, detail: this.detail(context, `${text.slice(0, 200)} -> ${result.intent}`) });
      return result;
    } catch (error) {
      void this.auth.audit({ ...entry, result: 'error', detail: this.detail(context, (error as Error).message) });
      return deviceError(error, 'ESP32 đang xử lý lượt khác (giọng nói hoặc phát nhạc).');
    }
  }

  private musicError(error: unknown): never {
    const message = (error as Error)?.message ?? '';
    if (message === 'TRACK_NOT_FOUND' || message === 'Track not in music catalog') throw new WebError('NOT_FOUND', 'Bài hát không có trong thư viện.');
    if (['DEVICE_OFFLINE', 'DEVICE_BUSY'].includes(message)) return deviceError(error, 'ESP32 đang bận (đang nói hoặc đang phát nhạc).');
    if (/MP4|decode|WAV|Track too large|music path|Convert WAV/i.test(message))
      throw new WebError('INTERNAL', 'Không đọc được bài nhạc này. Kiểm tra tệp trong thư mục nhạc.');
    throw error;
  }

  private entry(context: ControlContext, action: string, deviceId: string, detail?: string) {
    return { user: context.actor.user ?? null, source: context.actor.source, action, deviceId, ip: context.actor.ip,
      ...(detail || context.requestId ? { detail: this.detail(context, detail) } : {}) };
  }

  private detail(context: ControlContext, text?: string) {
    return [text, context.requestId ? `req=${context.requestId.slice(0, 40)}` : undefined].filter(Boolean).join(' ').slice(0, 240);
  }

  // ------------------------------------------------------------ diagnostics persistence

  /** Restores the last diagnostics (so a backend restart is not a "boot") and starts storing new ones. */
  async onApplicationBootstrap() {
    try {
      const db = await this.database.dataSource();
      const rows: Array<{ deviceId: string; sampledAt: Date | string; uptimeMs: number | null; rssiDbm: number | null;
        resetReason: number | null; bootAt: Date | string | null }> = await db.getRepository('WebDeviceDiagnostics').find() as never;
      this.gateway.diagnostics.restore(rows.map(row => ({
        deviceId: row.deviceId, sampledAt: new Date(row.sampledAt).getTime(), uptimeMs: row.uptimeMs === null ? null : Number(row.uptimeMs),
        rssiDbm: row.rssiDbm, resetReasonCode: row.resetReason, bootAt: row.bootAt ? new Date(row.bootAt).getTime() : null,
      })));
    } catch (error) {
      console.warn(`[DeviceControl] Could not restore diagnostics: ${(error as Error).message}`);
    }
    this.gateway.diagnostics.onSample((state, boot) => { void this.persist(state, boot); });
    this.gateway.onLedAck((deviceId, enabled, at) => { recordLedAck(deviceId, at); void this.persistLedAck(deviceId, enabled, at); });
    await this.restoreLedAcks();
  }

  /** LG2: the last LED change of every board survives a backend restart. */
  private async restoreLedAcks() {
    try {
      const db = await this.database.dataSource();
      const rows: Array<{ deviceId: string; ackAt: Date | string }> = await db.getRepository('WebLedAck').find() as never;
      restoreLedAcks(rows.map(row => ({ deviceId: row.deviceId, at: new Date(row.ackAt).getTime() })));
    } catch (error) {
      console.warn(`[DeviceControl] Could not restore LED ACK times: ${(error as Error).message}`);
    }
  }

  private persistLedAck(deviceId: string, enabled: boolean, at: number): Promise<void> {
    this.ledWrites = this.ledWrites.then(async () => {
      const db = await this.database.dataSource();
      await db.getRepository('WebLedAck').save({ deviceId, ackAt: new Date(at), enabled });
    }).catch(error => console.warn(`[DeviceControl] Could not store the LED ACK time: ${(error as Error).message}`));
    return this.ledWrites;
  }

  private async persist(state: DeviceDiagnosticsState, boot: BootEvent | null) {
    const last = this.lastSaved.get(state.deviceId);
    if (!boot && last !== undefined && state.sampledAt - last < PERSIST_EVERY_MS) return;
    this.lastSaved.set(state.deviceId, state.sampledAt);
    try {
      const db = await this.database.dataSource();
      await db.getRepository('WebDeviceDiagnostics').save({
        deviceId: state.deviceId, sampledAt: new Date(state.sampledAt), uptimeMs: state.uptimeMs, rssiDbm: state.rssiDbm,
        resetReason: state.resetReasonCode, bootAt: state.bootAt === null ? null : new Date(state.bootAt),
      });
      if (boot) await db.getRepository('WebDeviceBoot').save({
        id: randomUUID(), deviceId: boot.deviceId, bootAt: new Date(boot.bootAt), resetReason: boot.resetReasonCode,
        previousUptimeMs: boot.previousUptimeMs, observedAt: new Date(boot.observedAt),
      });
    } catch (error) {
      console.warn(`[DeviceControl] Could not store diagnostics: ${(error as Error).message}`);
    }
  }
}
