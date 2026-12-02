import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Repository } from 'typeorm';
import { AiotGateway } from '../../aiot/aiot.gateway';
import type { AuthUser } from '../../auth/auth.service';
import { WebClock } from '../clock';
import { DatabaseService } from '../db/database.service';
import { DeviceControlService } from '../device-control/device-control.service';
import { WebError } from '../errors';
import { LiveEvents } from '../live/live-events';
import type { RunResult, ScheduleAction, ScheduleRow, ScheduleRunRow } from './entities';
import { SCHEDULE_TIMEZONE, nextDateFor, nextRun, specProblem } from './next-run';
import type { ScheduleSpec } from './next-run';

/** How often due schedules are looked for. Short, so the e2e clock can be moved without long timers. */
const TICK_MS = 1000;
/** A firing found later than this (stalled process, clock jump) is recorded as missed, not run late. */
const LATE_MS = 60_000;
const MAX_PER_DEVICE = 50;
const RECENT_RUNS = 20;

const ms = (value: Date | string | null | undefined) => value === null || value === undefined ? null : new Date(value).getTime();
const iso = (value: Date | string | null | undefined) => { const t = ms(value); return t === null ? null : new Date(t).toISOString(); };
const daysOf = (row: ScheduleRow) => row.days ? row.days.split(',').map(Number) : [];
const specOf = (row: ScheduleRow): ScheduleSpec => ({ time: row.time, days: daysOf(row), date: row.date });
const ACTIONS: ScheduleAction[] = ['led_on', 'led_off'];
const actionText = (action: ScheduleAction) => action === 'led_on' ? 'bật' : 'tắt';

export type ScheduleView = ReturnType<typeof scheduleView>;

export function scheduleView(row: ScheduleRow) {
  return {
    id: row.id, deviceId: row.deviceId, time: row.time, days: daysOf(row), date: row.date, action: row.action,
    enabled: !!row.enabled, version: Number(row.version), timezone: SCHEDULE_TIMEZONE, nextRunAt: iso(row.nextRunAt),
    lastRunAt: iso(row.lastRunAt), lastResult: row.lastResult, lastDetail: row.lastDetail,
    createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt),
  };
}

function runView(row: ScheduleRunRow) {
  return { id: row.id, scheduleId: row.scheduleId, action: row.action, dueAt: iso(row.dueAt), finishedAt: iso(row.finishedAt),
    result: row.result, detail: row.detail };
}

/**
 * Light schedules (PLAN HG): stored in SQLite, run by this process whether or not a tab is open.
 * - Each firing inserts a run row whose id is "<schedule>@<due time>": that insert is the lock, so a
 *   firing never runs twice (two ticks, a restart, a second instance on the same file).
 * - After a restart, firings that came due while the process was down are recorded "missed".
 * - The LED goes through DeviceControlService with ACK. Offline board: the run fails and is never
 *   replayed. No ACK, or the process stopped between send and ACK: "unconfirmed", and the LED state
 *   is compared with the target as soon as the board reports it.
 */
@Injectable()
export class ScheduleService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private ticking = false;
  /** Unconfirmed runs whose LED state has not been compared yet: run id → device and target. */
  private readonly toReconcile = new Map<string, { deviceId: string; enabled: boolean }>();
  /** Executions in flight (tests wait for them). */
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(WebClock) private readonly clock: WebClock,
    @Inject(DeviceControlService) private readonly control: Pick<DeviceControlService, 'setLed'>,
    @Inject(AiotGateway) private readonly gateway: Pick<AiotGateway, 'dashboardDevices'>,
    @Inject(LiveEvents) private readonly live: Pick<LiveEvents, 'publish'>,
  ) {}

  async onApplicationBootstrap() {
    try { await this.recover(); } catch (error) { console.warn(`[Schedules] Recovery failed: ${(error as Error).message}`); }
    this.timer = setInterval(() => { void this.tick().catch(error => console.warn(`[Schedules] ${(error as Error).message}`)); }, TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() { clearInterval(this.timer); }

  private async repos() {
    const db = await this.database.dataSource();
    return { schedules: db.getRepository('WebSchedule') as Repository<ScheduleRow>, runs: db.getRepository('WebScheduleRun') as Repository<ScheduleRunRow> };
  }

  // ------------------------------------------------------------ CRUD

  async list(deviceId: string) {
    const { schedules, runs } = await this.repos();
    const rows = await schedules.find({ where: { deviceId }, order: { createdAt: 'ASC' } });
    const recent = await runs.find({ where: { deviceId }, order: { dueAt: 'DESC' }, take: RECENT_RUNS });
    return { now: new Date(this.clock.now()).toISOString(), timezone: SCHEDULE_TIMEZONE, schedules: rows.map(scheduleView), runs: recent.map(runView) };
  }

  async create(deviceId: string, body: any, user?: AuthUser | null) {
    const { schedules } = await this.repos();
    const now = this.clock.now();
    const action = this.action(body?.action);
    const days = body?.days ?? [];
    const time = body?.time;
    const date = Array.isArray(days) && days.length ? null : body?.date ?? (typeof time === 'string' ? nextDateFor(time, now) : null);
    const problem = specProblem({ time, days, date });
    if (problem) throw new WebError('VALIDATION', problem);
    if (body?.enabled !== undefined && typeof body.enabled !== 'boolean') throw new WebError('VALIDATION', 'enabled phải là true hoặc false.');
    if (await schedules.count({ where: { deviceId } }) >= MAX_PER_DEVICE)
      throw new WebError('CONFLICT', `Mỗi thiết bị có tối đa ${MAX_PER_DEVICE} lịch.`);
    const spec: ScheduleSpec = { time, days: [...days].sort((a: number, b: number) => a - b), date };
    const next = nextRun(spec, now);
    if (next === null) throw new WebError('VALIDATION', 'Thời điểm này đã qua. Chọn giờ hoặc ngày sau hiện tại.');
    const enabled = body?.enabled ?? true;
    const row: ScheduleRow = {
      id: randomUUID(), deviceId, time: spec.time, days: spec.days.join(','), date: spec.date, action, enabled, version: 1,
      nextRunAt: enabled ? new Date(next) : null, lastRunAt: null, lastResult: null, lastDetail: null,
      createdBy: user?.username?.slice(0, 64) ?? null, createdAt: new Date(now), updatedAt: new Date(now),
    };
    await schedules.insert(row);
    this.publish('schedule.changed', deviceId, row.id);
    return scheduleView(row);
  }

  /** Body carries the `version` the client saw; another version answers 409 VERSION_CONFLICT. */
  async update(deviceId: string, id: string, body: any) {
    const { schedules } = await this.repos();
    const row = await this.find(schedules, deviceId, id);
    if (!Number.isInteger(body?.version)) throw new WebError('VALIDATION', 'Thiếu version của lịch.');
    if (body.version !== Number(row.version))
      throw new WebError('VERSION_CONFLICT', 'Lịch đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.', { current: scheduleView(row) });
    const now = this.clock.now();
    const days = body.days ?? daysOf(row);
    const time = body.time ?? row.time;
    const date = Array.isArray(days) && days.length ? null : body.date ?? (body.time !== undefined || body.days !== undefined ? nextDateFor(time, now) : row.date);
    const problem = specProblem({ time, days, date });
    if (problem) throw new WebError('VALIDATION', problem);
    const action = body.action === undefined ? row.action : this.action(body.action);
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') throw new WebError('VALIDATION', 'enabled phải là true hoặc false.');
    const enabled = body.enabled ?? !!row.enabled;
    const spec: ScheduleSpec = { time, days: [...days].sort((a: number, b: number) => a - b), date };
    const next = nextRun(spec, now);
    if (enabled && next === null) throw new WebError('VALIDATION', 'Thời điểm này đã qua. Chọn giờ hoặc ngày sau hiện tại.');
    const changes: Partial<ScheduleRow> = {
      time: spec.time, days: spec.days.join(','), date: spec.date, action, enabled,
      nextRunAt: enabled && next !== null ? new Date(next) : null, version: Number(row.version) + 1, updatedAt: new Date(now),
    };
    // Compare-and-set on the version, so two saves at once cannot both win.
    const result = await schedules.update({ id, version: row.version }, changes);
    if (result.affected === 0) throw new WebError('VERSION_CONFLICT', 'Lịch đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.');
    this.publish('schedule.changed', deviceId, id);
    return scheduleView({ ...row, ...changes });
  }

  async remove(deviceId: string, id: string) {
    const { schedules, runs } = await this.repos();
    await this.find(schedules, deviceId, id);
    await schedules.delete({ id });
    await runs.delete({ scheduleId: id });
    this.publish('schedule.changed', deviceId, id);
    return { deleted: true, id };
  }

  private async find(schedules: Repository<ScheduleRow>, deviceId: string, id: string) {
    const row = typeof id === 'string' && id.length <= 64 ? await schedules.findOne({ where: { id, deviceId } }) : null;
    if (!row) throw new WebError('NOT_FOUND', 'Không tìm thấy lịch này.');
    return row;
  }

  private action(value: unknown): ScheduleAction {
    if (!ACTIONS.includes(value as ScheduleAction)) throw new WebError('VALIDATION', 'Hành động phải là led_on hoặc led_off.');
    return value as ScheduleAction;
  }

  // ------------------------------------------------------------ runner

  /**
   * At start-up: a run left "running" means the process stopped between sending and the ACK, so it
   * becomes "unconfirmed" (never re-sent); every firing that came due while down is "missed".
   */
  async recover() {
    const { schedules, runs } = await this.repos();
    for (const run of await runs.find({ where: { result: 'running' } })) {
      const detail = 'Máy chủ dừng giữa lúc gửi lệnh và nhận xác nhận: không gửi lại, sẽ đối chiếu trạng thái đèn.';
      await runs.update({ id: run.id }, { result: 'unconfirmed', detail, finishedAt: new Date(this.clock.now()) });
      await schedules.update({ id: run.scheduleId, lastRunAt: run.dueAt }, { lastResult: 'unconfirmed', lastDetail: detail });
      this.toReconcile.set(run.id, { deviceId: run.deviceId, enabled: run.action === 'led_on' });
      this.publish('schedule.ran', run.deviceId, run.scheduleId);
    }
    await this.tick({ restarting: true });
  }

  /** Runs what is due now. Exposed for tests; the app calls it every second. */
  async tick(options: { restarting?: boolean } = {}) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const { schedules } = await this.repos();
      const now = this.clock.now();
      const due = (await schedules.find({ where: { enabled: true } })).filter(row => { const at = ms(row.nextRunAt); return at !== null && at <= now; });
      for (const row of due) await this.fire(row, now, options.restarting === true);
      this.reconcile();
    } finally {
      this.ticking = false;
    }
  }

  /** Waits for executions started by tick() (tests). */
  async settle() { while (this.inFlight.size) await Promise.all([...this.inFlight]); }

  private async fire(row: ScheduleRow, now: number, restarting: boolean) {
    const { schedules, runs } = await this.repos();
    const dueAt = ms(row.nextRunAt)!;
    const missed = restarting || now - dueAt > LATE_MS;
    const detail = missed
      ? (restarting ? 'Bỏ lỡ: máy chủ không chạy lúc đến hạn.' : 'Bỏ lỡ: máy chủ bị trễ quá 1 phút so với giờ hẹn.')
      : null;
    const run: ScheduleRunRow = {
      id: `${row.id}@${new Date(dueAt).toISOString()}`, scheduleId: row.id, deviceId: row.deviceId, action: row.action,
      dueAt: new Date(dueAt), startedAt: new Date(now), finishedAt: missed ? new Date(now) : null,
      result: missed ? 'missed' : 'running', detail,
    };
    let claimed = true;
    try { await runs.insert(run); } catch { claimed = false; } // already ran (or is running) for this firing
    // Past firings are skipped, not caught up: the next one is after now, not after the missed one.
    const next = nextRun(specOf(row), missed ? now : dueAt);
    await schedules.update({ id: row.id }, {
      nextRunAt: next === null ? null : new Date(next), enabled: next === null ? false : !!row.enabled,
      ...(claimed ? { lastRunAt: new Date(dueAt), lastResult: run.result, lastDetail: detail } : {}),
    });
    if (!claimed) return;
    this.publish('schedule.ran', row.deviceId, row.id);
    if (missed) return;
    const execution = this.execute(run).finally(() => this.inFlight.delete(execution));
    this.inFlight.add(execution);
  }

  private async execute(run: ScheduleRunRow) {
    const enabled = run.action === 'led_on';
    let result: RunResult;
    let detail: string;
    try {
      await this.control.setLed(run.deviceId, enabled, { actor: { user: null, source: 'system' }, requestId: run.id });
      result = 'ok';
      detail = `Đã ${actionText(run.action)} đèn, ESP32 đã xác nhận.`;
    } catch (error) {
      const code = (error as WebError)?.code;
      if (code === 'ACK_TIMEOUT') {
        result = 'unconfirmed';
        detail = `Đã gửi lệnh ${actionText(run.action)} đèn nhưng ESP32 chưa xác nhận; không gửi lại.`;
        this.toReconcile.set(run.id, { deviceId: run.deviceId, enabled });
      } else {
        result = 'failed';
        detail = code === 'DEVICE_OFFLINE' ? 'Thất bại: ESP32 offline lúc đến hạn. Lệnh không được phát lại khi ESP32 trở lại.'
          : code === 'DEVICE_BUSY' ? 'Thất bại: ESP32 đang bận (giọng nói hoặc phát nhạc) lúc đến hạn.'
            : `Thất bại: ${((error as Error)?.message ?? 'lỗi không rõ').slice(0, 160)}`;
      }
    }
    await this.finish(run, result, detail);
  }

  private async finish(run: ScheduleRunRow, result: RunResult, detail: string) {
    try {
      const { schedules, runs } = await this.repos();
      await runs.update({ id: run.id }, { result, detail, finishedAt: new Date(this.clock.now()) });
      await schedules.update({ id: run.scheduleId, lastRunAt: run.dueAt }, { lastResult: result, lastDetail: detail });
      this.publish('schedule.ran', run.deviceId, run.scheduleId);
    } catch (error) {
      console.warn(`[Schedules] Could not store run ${run.id}: ${(error as Error).message}`);
    }
  }

  /** Compares unconfirmed runs with the LED state once the board reports one; never re-sends. */
  private reconcile() {
    if (!this.toReconcile.size) return;
    const devices = this.gateway.dashboardDevices() as Array<{ id: string; connected?: boolean; ledEnabled?: boolean }>;
    for (const [runId, pending] of this.toReconcile) {
      const device = devices.find(d => d.id === pending.deviceId);
      if (!device?.connected || typeof device.ledEnabled !== 'boolean') continue;
      this.toReconcile.delete(runId);
      const matches = device.ledEnabled === pending.enabled;
      void this.noteReconciled(runId, `Chưa xác nhận. Đối chiếu sau đó: đèn đang ${device.ledEnabled ? 'bật' : 'tắt'}, ${matches ? 'khớp' : 'không khớp'} với lịch.`);
    }
  }

  private async noteReconciled(runId: string, detail: string) {
    try {
      const { schedules, runs } = await this.repos();
      const run = await runs.findOne({ where: { id: runId } });
      if (!run) return;
      await runs.update({ id: runId }, { detail });
      await schedules.update({ id: run.scheduleId, lastRunAt: run.dueAt }, { lastDetail: detail });
      this.publish('schedule.ran', run.deviceId, run.scheduleId);
    } catch (error) {
      console.warn(`[Schedules] Could not store reconciliation: ${(error as Error).message}`);
    }
  }

  private publish(type: 'schedule.changed' | 'schedule.ran', deviceId: string, refId: string) {
    try { this.live.publish({ type, deviceId, refId }); } catch { /* live is best effort */ }
  }
}
