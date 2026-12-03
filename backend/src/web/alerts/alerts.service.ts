import { Inject, Injectable, OnApplicationBootstrap, Optional } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Repository } from 'typeorm';
import { DateUtils } from 'typeorm/util/DateUtils';
import { AiotGateway } from '../../aiot/aiot.gateway';
import { SensorMonitor, defaultAlertSettings, validateAlertSettings } from '../../aiot/sensor-monitor';
import type { ActiveAlert, AlertSettings } from '../../aiot/sensor-monitor';
import { WebClock } from '../clock';
import { DatabaseService } from '../db/database.service';
import { LiveEvents } from '../live/live-events';
import type { AlertCloseReason, AlertEventKind, AlertEventRow, AlertSettingsRow } from './entities';
import { NotificationService } from './notification.service';

const SETTINGS_ID = 'room';
export const OFFLINE_MESSAGE = 'ESP32 mất kết nối với máy chủ';

function settingsOf(row: AlertSettingsRow): AlertSettings {
  const { enabled, temperatureHigh, temperatureLow, humidityHigh, humidityLow, holdSeconds } = row;
  return { enabled: !!enabled, temperatureHigh, temperatureLow, humidityHigh, humidityLow, holdSeconds };
}

/**
 * The in-app alert box (package CB). Sensor alerts come from SensorMonitor (its hold time and
 * hysteresis decide; this only records), offline alerts from the gateway's own conclusion
 * (link closed or heartbeat lost), never from a web tab closing. Each change of state is one row
 * update and one live event. Limits live in SQLite, imported once from alert-settings.json.
 */
@Injectable()
export class AlertsService implements OnApplicationBootstrap {
  /** Open alert id per `${deviceId}|${kind}`. */
  private readonly open = new Map<string, string>();
  /** Writes in arrival order: an alert never closes before it was stored. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(SensorMonitor) private readonly monitor: SensorMonitor,
    @Inject(AiotGateway) private readonly gateway: AiotGateway,
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(LiveEvents) private readonly events: LiveEvents,
    @Optional() @Inject(WebClock) private readonly clock?: WebClock,
  ) {}

  async onApplicationBootstrap() {
    await this.loadSettings();
    await this.reopen();
    this.monitor.onAlert((deviceId, alert, raised) => this.enqueue(() => raised ? this.openSensor(deviceId, alert) :
      this.close(deviceId, alert.kind, this.monitor.getSettings().enabled ? 'recovered' : 'disabled', alert.value)));
    this.monitor.onSettings(settings => this.enqueue(() => this.saveSettings(settings)));
    this.gateway.onPresence((deviceId, online) => this.enqueue(() => online ?
      this.close(deviceId, 'offline', 'online', null) : this.openOffline(deviceId)));
  }

  /** Resolves when every alert change received so far is stored (tests). */
  idle(): Promise<unknown> { return this.chain; }

  private enqueue(work: () => Promise<unknown>) {
    this.chain = this.chain.then(work).catch(error => console.warn(`[Alerts] ${(error as Error).message}`));
  }

  private now() { return new Date(this.clock?.now() ?? Date.now()); }
  private async repo(): Promise<Repository<AlertEventRow>> {
    return (await this.database.dataSource()).getRepository<AlertEventRow>('WebAlertEvent');
  }
  private async settingsRepo(): Promise<Repository<AlertSettingsRow>> {
    return (await this.database.dataSource()).getRepository<AlertSettingsRow>('WebAlertSettings');
  }

  // ------------------------------------------------------------ settings

  private async loadSettings() {
    const repo = await this.settingsRepo();
    const row = await repo.findOneBy({ id: SETTINGS_ID });
    if (row) {
      try { this.monitor.applySettings(validateAlertSettings(defaultAlertSettings(), settingsOf(row))); }
      catch (error) { console.warn(`[Alerts] Stored limits rejected, keeping the current ones: ${(error as Error).message}`); }
      return;
    }
    // First start with this table: import alert-settings.json once, through the same validator.
    let settings = defaultAlertSettings(), source = 'default';
    const dir = await this.database.dataDir();
    const file = dir ? join(dir, 'alert-settings.json') : undefined;
    if (file && existsSync(file)) {
      try { settings = validateAlertSettings(defaultAlertSettings(), JSON.parse(readFileSync(file, 'utf8'))); source = 'alert-settings.json'; }
      catch (error) { console.warn(`[Alerts] Not importing ${file}: ${(error as Error).message}`); }
    }
    this.monitor.applySettings(settings);
    await repo.insert({ id: SETTINGS_ID, ...settings, version: 1, source, updatedAt: this.now() });
    console.log(`[Alerts] Limits stored in the database (from ${source}).`);
  }

  private async saveSettings(settings: AlertSettings) {
    const repo = await this.settingsRepo();
    const row = await repo.findOneBy({ id: SETTINGS_ID });
    await repo.save({ id: SETTINGS_ID, ...settings, version: (row?.version ?? 0) + 1, source: 'api', updatedAt: this.now() });
    this.events.publish({ type: 'settings.changed', deviceId: null, refId: 'alerts' });
  }

  async settings(): Promise<AlertSettings & { version: number; updatedAt: string; source: string }> {
    const row = await (await this.settingsRepo()).findOneBy({ id: SETTINGS_ID });
    return { ...this.monitor.getSettings(), version: row?.version ?? 0, updatedAt: new Date(row?.updatedAt ?? this.now()).toISOString(),
      source: row?.source ?? 'default' };
  }

  // ------------------------------------------------------------ alert rows

  /**
   * After a restart: offline alerts stay open (the board may still be away; its hello closes them).
   * Sensor alerts are closed with reason "restart": SensorMonitor starts over and opens a new one
   * if the value is still outside the limits after the hold time.
   */
  private async reopen() {
    const repo = await this.repo();
    for (const row of await repo.findBy({ state: 'open' })) {
      if (row.kind === 'offline') { this.open.set(`${row.deviceId}|offline`, row.id); continue; }
      await this.finish(row, 'restart', null);
    }
  }

  private async openSensor(deviceId: string, alert: ActiveAlert) {
    await this.openRow({ deviceId, kind: alert.kind, message: alert.message, value: alert.value, threshold: alert.threshold,
      openedAt: new Date(alert.since) });
  }

  private async openOffline(deviceId: string) {
    await this.openRow({ deviceId, kind: 'offline', message: OFFLINE_MESSAGE, value: null, threshold: null, openedAt: this.now() });
  }

  private async openRow(input: Pick<AlertEventRow, 'deviceId' | 'kind' | 'message' | 'value' | 'threshold' | 'openedAt'>) {
    const key = `${input.deviceId}|${input.kind}`;
    if (this.open.has(key)) return; // already open: one event per change of state
    const row: AlertEventRow = { id: randomUUID(), ...input, state: 'open', closedAt: null, closeValue: null, closeReason: null,
      delivery: null, deliveredAt: null };
    this.open.set(key, row.id);
    await (await this.repo()).insert(row);
    await this.notifications.notify(row, 'opened');
  }

  private async close(deviceId: string, kind: AlertEventKind, reason: AlertCloseReason, value: number | null) {
    const key = `${deviceId}|${kind}`;
    const id = this.open.get(key);
    if (!id) return;
    this.open.delete(key);
    const row = await (await this.repo()).findOneBy({ id });
    if (row) await this.finish(row, reason, value);
  }

  private async finish(row: AlertEventRow, reason: AlertCloseReason, value: number | null) {
    const closedAt = this.now();
    await (await this.repo()).update({ id: row.id }, { state: 'closed', closedAt, closeReason: reason, closeValue: value });
    Object.assign(row, { state: 'closed', closedAt, closeReason: reason, closeValue: value });
    await this.notifications.notify(row, 'closed');
  }

  /**
   * A notice from a rule (package LU): one row, already closed (nothing to recover from), delivered
   * like any alert (in-app box now, Push later) with an alert.opened event.
   */
  async notice(deviceId: string, message: string): Promise<AlertEventRow> {
    const at = this.now();
    const row: AlertEventRow = { id: randomUUID(), deviceId, kind: 'rule', state: 'closed', message: message.slice(0, 400), value: null,
      threshold: null, openedAt: at, closedAt: at, closeValue: null, closeReason: null, delivery: null, deliveredAt: null };
    await (await this.repo()).insert(row);
    await this.notifications.notify(row, 'opened');
    return row;
  }

  /** Open alerts (newest first) and one page of the whole history (newest first, then id). */
  async list(deviceId: string, options: { after?: { at: number; id: string }; limit: number }) {
    await this.chain;
    const repo = await this.repo();
    const postgres = await this.database.dialect() === 'postgres';
    const at = (date: Date) => postgres ? date : DateUtils.mixedDateToUtcDatetimeString(date) as string;
    const active = await repo.find({ where: { deviceId, state: 'open' }, order: { openedAt: 'DESC', id: 'DESC' } });
    const builder = repo.createQueryBuilder('a').where('a.deviceId = :deviceId', { deviceId });
    if (options.after) {
      const cursorAt = at(new Date(options.after.at)), cursorId = options.after.id;
      builder.andWhere('(a.openedAt < :cursorAt OR (a.openedAt = :cursorAt AND a.id < :cursorId))', { cursorAt, cursorId });
    }
    const rows = await builder.orderBy('a.openedAt', 'DESC').addOrderBy('a.id', 'DESC').take(options.limit + 1).getMany();
    return { active, items: rows.slice(0, options.limit), more: rows.length > options.limit };
  }
}
