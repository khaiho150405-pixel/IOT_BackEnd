import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MoreThanOrEqual, Not, type Repository } from 'typeorm';
import { AiotGateway } from '../../aiot/aiot.gateway';
import type { AuthUser } from '../../auth/auth.service';
import { AlertsService } from '../alerts/alerts.service';
import { WebClock } from '../clock';
import { DatabaseService } from '../db/database.service';
import { DeviceControlService } from '../device-control/device-control.service';
import { WebError } from '../errors';
import { LiveEvents } from '../live/live-events';
import { nextRun } from '../schedules/next-run';
import type { RuleRow, RuleRunResult, RuleRunRow } from './entities';
import { DEFAULT_COOLDOWN_S, DEFAULT_MAX_PER_HOUR, RuleInput, RulePatch, describeAction, describeCondition, firstProblem } from './schema';
import type { RuleAction, RuleCondition } from './schema';

/** How often conditions are evaluated. Short, so the e2e clock can be moved without long timers. */
const TICK_MS = 1000;
/** A time condition found later than this (stalled process, clock jump) is recorded as missed, not run late. */
const LATE_MS = 60_000;
/**
 * A board link change during a rule's own LED or speech action, or this long after it, does not
 * trigger that rule again (a failed delivery can drop the link). Notices cannot affect the board.
 */
const OWN_EVENT_MS = 10_000;
const HOUR_MS = 3_600_000;
export const MAX_RULES_PER_DEVICE = 20;
const RECENT_RUNS = 20;
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

const ms = (value: Date | string | null | undefined) => value === null || value === undefined ? null : new Date(value).getTime();
const iso = (value: Date | string | null | undefined) => { const t = ms(value); return t === null ? null : new Date(t).toISOString(); };
const comma = (value: number) => String(Math.round(value * 10) / 10).replace('.', ',');

function parse<T>(value: string): T { return JSON.parse(value) as T; }

export function ruleView(row: RuleRow) {
  const condition = parse<RuleCondition>(row.condition);
  const action = parse<RuleAction>(row.action);
  return {
    id: row.id, deviceId: row.deviceId, name: row.name, enabled: !!row.enabled, condition, action,
    summary: `Nếu ${describeCondition(condition).replace(/^\p{Lu}/u, c => c.toLowerCase())} thì ${describeAction(action).replace(/^\p{Lu}/u, c => c.toLowerCase())}`,
    cooldownSeconds: Number(row.cooldownSeconds), maxPerHour: Number(row.maxPerHour), version: Number(row.version),
    lastRunAt: iso(row.lastRunAt), lastResult: row.lastResult, lastDetail: row.lastDetail,
    createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt),
  };
}

function runView(row: RuleRunRow) {
  return { id: row.id, ruleId: row.ruleId, trigger: row.trigger, triggeredAt: iso(row.triggeredAt), finishedAt: iso(row.finishedAt),
    result: row.result, detail: row.detail, ledConfirmed: row.ledConfirmed === null || row.ledConfirmed === undefined ? null : !!row.ledConfirmed };
}

/** What the runner remembers about one rule between ticks (in RAM; rebuilt after a restart). */
interface RuleState {
  version: number;
  /** Sensor: since when the condition has held; null while it does not. */
  since: number | null;
  /** Sensor: already triggered for this stretch of "true". */
  fired: boolean;
  /** Time: next due instant. */
  nextAt: number | null;
}

interface Trigger { key: string; text: string; at: number }

/**
 * If–then rules (PLAN LU): one condition, one action, stored in SQLite and run by this process.
 * - A rule runs only when its condition turns true: a sensor value past the threshold for the hold
 *   time (once per stretch), a time of day, or the board going offline / coming back.
 * - Each trigger inserts a run row "<rule>@<trigger key>": that insert is the lock, so one trigger
 *   runs at most once. The result is ok, unconfirmed (LED sent, no ACK), failed or skipped.
 * - Skipped, with the reason: within the cooldown after the last run, over the hourly limit, or an
 *   event caused by the rule's own action (so a rule never feeds itself).
 */
@Injectable()
export class RulesService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private ticking = false;
  private lastTick: number | null = null;
  private readonly states = new Map<string, RuleState>();
  /** Rule id → until when events on its device count as its own (Infinity while the action runs). */
  private readonly ownUntil = new Map<string, number>();
  private readonly inFlight = new Set<Promise<void>>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(WebClock) private readonly clock: WebClock,
    @Inject(DeviceControlService) private readonly control: Pick<DeviceControlService, 'setLed'>,
    @Inject(AiotGateway) private readonly gateway: Pick<AiotGateway, 'dashboardDevices' | 'onPresence' | 'sayText'>,
    @Inject(AlertsService) private readonly alerts: Pick<AlertsService, 'notice'>,
    @Inject(LiveEvents) private readonly live: Pick<LiveEvents, 'publish'>,
  ) {}

  async onApplicationBootstrap() {
    try { await this.recover(); } catch (error) { console.warn(`[Rules] Recovery failed: ${(error as Error).message}`); }
    this.gateway.onPresence((deviceId, online) => { this.enqueue(() => this.presence(deviceId, online)); });
    this.timer = setInterval(() => { this.enqueue(() => this.tick()); }, TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() { clearInterval(this.timer); }

  private enqueue(work: () => Promise<void>) {
    this.chain = this.chain.then(work).catch(error => console.warn(`[Rules] ${(error as Error).message}`));
  }

  private async repos() {
    const db = await this.database.dataSource();
    return { rules: db.getRepository('WebRule') as Repository<RuleRow>, runs: db.getRepository('WebRuleRun') as Repository<RuleRunRow> };
  }

  // ------------------------------------------------------------ CRUD

  async list(deviceId: string) {
    const { rules, runs } = await this.repos();
    const rows = await rules.find({ where: { deviceId }, order: { createdAt: 'ASC' } });
    const recent = await runs.find({ where: { deviceId }, order: { triggeredAt: 'DESC' }, take: RECENT_RUNS });
    return {
      now: new Date(this.clock.now()).toISOString(), rules: rows.map(ruleView), runs: recent.map(runView),
      limits: { maxRules: MAX_RULES_PER_DEVICE, defaultCooldownSeconds: DEFAULT_COOLDOWN_S, defaultMaxPerHour: DEFAULT_MAX_PER_HOUR },
    };
  }

  async create(deviceId: string, body: unknown, user?: AuthUser | null) {
    const parsed = RuleInput.safeParse(body);
    if (!parsed.success) throw new WebError('VALIDATION', firstProblem(parsed.error));
    const input = parsed.data;
    const { rules } = await this.repos();
    if (await rules.count({ where: { deviceId } }) >= MAX_RULES_PER_DEVICE)
      throw new WebError('CONFLICT', `Mỗi thiết bị có tối đa ${MAX_RULES_PER_DEVICE} luật.`);
    const now = new Date(this.clock.now());
    const row: RuleRow = {
      id: randomUUID(), deviceId, name: input.name || describeCondition(input.condition).slice(0, 60), enabled: input.enabled ?? true,
      condition: JSON.stringify(input.condition), action: JSON.stringify(input.action),
      cooldownSeconds: input.cooldownSeconds ?? DEFAULT_COOLDOWN_S, maxPerHour: input.maxPerHour ?? DEFAULT_MAX_PER_HOUR, version: 1,
      lastRunAt: null, lastResult: null, lastDetail: null, createdBy: user?.username?.slice(0, 64) ?? null, createdAt: now, updatedAt: now,
    };
    await rules.insert(row);
    return ruleView(row);
  }

  /** Body carries the `version` the client saw; another version answers 409 VERSION_CONFLICT. */
  async update(deviceId: string, id: string, body: unknown) {
    const parsed = RulePatch.safeParse(body);
    if (!parsed.success) throw new WebError('VALIDATION', firstProblem(parsed.error));
    const patch = parsed.data;
    const { rules } = await this.repos();
    const row = await this.find(rules, deviceId, id);
    if (patch.version !== Number(row.version))
      throw new WebError('VERSION_CONFLICT', 'Luật đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.', { current: ruleView(row) });
    const changes: Partial<RuleRow> = {
      ...(patch.name !== undefined ? { name: patch.name || describeCondition(patch.condition ?? parse(row.condition)).slice(0, 60) } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.condition ? { condition: JSON.stringify(patch.condition) } : {}),
      ...(patch.action ? { action: JSON.stringify(patch.action) } : {}),
      ...(patch.cooldownSeconds !== undefined ? { cooldownSeconds: patch.cooldownSeconds } : {}),
      ...(patch.maxPerHour !== undefined ? { maxPerHour: patch.maxPerHour } : {}),
      version: Number(row.version) + 1, updatedAt: new Date(this.clock.now()),
    };
    // Compare-and-set on the version, so two saves at once cannot both win.
    const result = await rules.update({ id, version: row.version }, changes);
    if (result.affected === 0) throw new WebError('VERSION_CONFLICT', 'Luật đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.');
    this.states.delete(id);
    return ruleView({ ...row, ...changes });
  }

  async remove(deviceId: string, id: string) {
    const { rules, runs } = await this.repos();
    await this.find(rules, deviceId, id);
    await rules.delete({ id });
    await runs.delete({ ruleId: id });
    this.states.delete(id);
    return { deleted: true, id };
  }

  private async find(rules: Repository<RuleRow>, deviceId: string, id: string) {
    const row = typeof id === 'string' && id.length <= 64 ? await rules.findOne({ where: { id, deviceId } }) : null;
    if (!row) throw new WebError('NOT_FOUND', 'Không tìm thấy luật này.');
    return row;
  }

  // ------------------------------------------------------------ runner

  /** A run left "running" means the process stopped during its action: never repeated, marked unconfirmed. */
  async recover() {
    const { rules, runs } = await this.repos();
    const detail = 'Máy chủ dừng giữa lúc chạy hành động: không chạy lại, kết quả chưa xác nhận.';
    for (const run of await runs.find({ where: { result: 'running' } })) {
      await runs.update({ id: run.id }, { result: 'unconfirmed', detail, finishedAt: new Date(this.clock.now()) });
      await rules.update({ id: run.ruleId, lastRunAt: run.triggeredAt }, { lastResult: 'unconfirmed', lastDetail: detail });
    }
  }

  /** Evaluates sensor and time conditions. Exposed for tests; the app calls it every second. */
  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const { rules } = await this.repos();
      const now = this.clock.now();
      // The e2e clock moved back: due times computed before are no longer meaningful.
      if (this.lastTick !== null && now < this.lastTick - TICK_MS) for (const state of this.states.values()) state.nextAt = null;
      this.lastTick = now;
      const devices = this.gateway.dashboardDevices() as Array<{ id: string; connected?: boolean; sensor?: { temperature: number; humidity: number; stale?: boolean } | null }>;
      const enabled = await rules.find({ where: { enabled: true } });
      const live = new Set(enabled.map(row => row.id));
      for (const id of this.states.keys()) if (!live.has(id)) this.states.delete(id);
      for (const row of enabled) {
        const condition = parse<RuleCondition>(row.condition);
        const state = this.state(row);
        if (condition.type === 'sensor') {
          const device = devices.find(d => d.id === row.deviceId);
          const value = device?.connected && device.sensor && !device.sensor.stale ? device.sensor[condition.quantity] : null;
          const holds = typeof value === 'number' && (condition.operator === '>' ? value > condition.threshold : value < condition.threshold);
          if (!holds) { state.since = null; state.fired = false; continue; }
          state.since ??= now;
          if (state.fired || now - state.since < condition.holdSeconds * 1000) continue;
          state.fired = true;
          const unit = condition.quantity === 'temperature' ? '°C' : '%';
          const text = `${condition.quantity === 'temperature' ? 'Nhiệt độ' : 'Độ ẩm'} ${comma(value)} ${unit} ${condition.operator} ${comma(condition.threshold)} ${unit}` +
            (condition.holdSeconds ? ` liên tục ${condition.holdSeconds} giây` : '');
          await this.trigger(row, { key: `sensor:${new Date(state.since).toISOString()}`, text, at: now });
        } else if (condition.type === 'time') {
          const spec = { time: condition.time, days: condition.days.length ? condition.days : ALL_DAYS, date: null };
          if (state.nextAt === null) { state.nextAt = nextRun(spec, now - TICK_MS); continue; }
          if (state.nextAt > now) continue;
          const due = state.nextAt;
          state.nextAt = nextRun(spec, now);
          const late = now - due > LATE_MS;
          await this.trigger(row, { key: `time:${new Date(due).toISOString()}`, text: `Đến giờ ${condition.time}`, at: now },
            late ? 'Bỏ lỡ: máy chủ trễ quá 1 phút so với giờ hẹn.' : undefined);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  /** The gateway's conclusion that a board went offline or came back. */
  async presence(deviceId: string, online: boolean) {
    const { rules } = await this.repos();
    const now = this.clock.now();
    const to = online ? 'online' : 'offline';
    for (const row of await rules.find({ where: { deviceId, enabled: true } })) {
      const condition = parse<RuleCondition>(row.condition);
      if (condition.type !== 'presence' || condition.to !== to) continue;
      await this.trigger(row, { key: `presence:${to}:${new Date(now).toISOString()}`, text: online ? 'ESP32 kết nối lại' : 'ESP32 mất kết nối', at: now });
    }
  }

  /** Waits for queued evaluations and actions in flight (tests). */
  async settle() {
    for (;;) {
      await this.chain;
      if (!this.inFlight.size) return;
      await Promise.all([...this.inFlight]);
    }
  }

  private state(row: RuleRow): RuleState {
    let state = this.states.get(row.id);
    if (!state || state.version !== Number(row.version)) {
      state = { version: Number(row.version), since: null, fired: false, nextAt: null };
      this.states.set(row.id, state);
    }
    return state;
  }

  /** Records one trigger (the insert is the lock), decides whether to skip it, and starts the action. */
  private async trigger(row: RuleRow, trigger: Trigger, missed?: string) {
    const { rules, runs } = await this.repos();
    const skip = missed ?? await this.skipReason(row, runs, trigger);
    const run: RuleRunRow = {
      id: `${row.id}@${trigger.key}`.slice(0, 120), ruleId: row.id, deviceId: row.deviceId, trigger: trigger.text.slice(0, 240),
      triggeredAt: new Date(trigger.at), finishedAt: skip ? new Date(trigger.at) : null, result: skip ? 'skipped' : 'running',
      detail: skip ?? null, ledConfirmed: null,
    };
    try { await runs.insert(run); } catch { return; } // this trigger was already handled
    await rules.update({ id: row.id }, { lastRunAt: run.triggeredAt, lastResult: run.result, lastDetail: run.detail });
    this.publish(row.deviceId, row.id);
    if (skip) return;
    this.ownUntil.set(row.id, Infinity);
    const execution = this.execute(run, parse<RuleAction>(row.action))
      .finally(() => { this.ownUntil.set(row.id, this.clock.now() + OWN_EVENT_MS); this.inFlight.delete(execution); });
    this.inFlight.add(execution);
  }

  private async skipReason(row: RuleRow, runs: Repository<RuleRunRow>, trigger: Trigger): Promise<string | null> {
    const now = trigger.at;
    const touchesBoard = parse<RuleAction>(row.action).type !== 'notify';
    if (trigger.key.startsWith('presence:') && touchesBoard && (this.ownUntil.get(row.id) ?? -Infinity) > now)
      return 'Bỏ qua: sự kiện do chính hành động của luật này gây ra.';
    const executed = { ruleId: row.id, result: Not('skipped' as RuleRunResult) };
    const last = await runs.findOne({ where: executed, order: { triggeredAt: 'DESC' } });
    const cooldown = Number(row.cooldownSeconds) * 1000;
    const lastAt = ms(last?.triggeredAt);
    if (lastAt !== null && cooldown > 0 && now - lastAt < cooldown)
      return `Bỏ qua: còn trong thời gian chờ ${row.cooldownSeconds} giây sau lần chạy trước.`;
    const inHour = await runs.count({ where: { ...executed, triggeredAt: MoreThanOrEqual(new Date(now - HOUR_MS)) } });
    if (inHour >= Number(row.maxPerHour)) return `Bỏ qua: đã chạy ${row.maxPerHour} lần trong một giờ qua (giới hạn).`;
    return null;
  }

  private async execute(run: RuleRunRow, action: RuleAction) {
    let result: RuleRunResult = 'failed';
    let detail: string;
    let ledConfirmed: boolean | null = null;
    try {
      if (action.type === 'led') {
        const verb = action.enabled ? 'bật' : 'tắt';
        try {
          await this.control.setLed(run.deviceId, action.enabled, { actor: { user: null, source: 'system' }, requestId: run.id });
          result = 'ok'; ledConfirmed = true;
          detail = `Đã ${verb} đèn, ESP32 đã xác nhận.`;
        } catch (error) {
          const code = (error as WebError)?.code;
          ledConfirmed = false;
          if (code === 'ACK_TIMEOUT') { result = 'unconfirmed'; detail = `Đã gửi lệnh ${verb} đèn nhưng ESP32 chưa xác nhận; không gửi lại.`; }
          else detail = code === 'DEVICE_OFFLINE' ? `Thất bại: ESP32 offline, không ${verb} được đèn.`
            : code === 'DEVICE_BUSY' ? 'Thất bại: ESP32 đang bận (giọng nói hoặc phát nhạc).'
              : `Thất bại: ${((error as Error)?.message ?? 'lỗi không rõ').slice(0, 160)}`;
        }
      } else if (action.type === 'speak') {
        const spoken = await this.gateway.sayText(run.deviceId, action.text);
        if (spoken.delivered) { result = 'ok'; detail = 'Đã nói trên ESP32.'; }
        else detail = spoken.reason === 'offline' ? 'Thất bại: ESP32 offline, không nói được.'
          : spoken.reason === 'busy' ? 'Thất bại: ESP32 đang bận (đang nghe, nói hoặc phát nhạc).'
            : spoken.reason === 'interrupted' ? 'Thất bại: câu nói bị ngắt giữa chừng.' : 'Thất bại: không tạo được giọng nói.';
      } else {
        await this.alerts.notice(run.deviceId, action.message);
        result = 'ok'; detail = 'Đã gửi thông báo vào hộp Cảnh báo.';
      }
    } catch (error) {
      result = 'failed';
      detail = `Thất bại: ${((error as Error)?.message ?? 'lỗi không rõ').slice(0, 160)}`;
    }
    await this.finish(run, result, detail, ledConfirmed);
  }

  private async finish(run: RuleRunRow, result: RuleRunResult, detail: string, ledConfirmed: boolean | null) {
    try {
      const { rules, runs } = await this.repos();
      await runs.update({ id: run.id }, { result, detail, ledConfirmed, finishedAt: new Date(this.clock.now()) });
      await rules.update({ id: run.ruleId, lastRunAt: run.triggeredAt }, { lastResult: result, lastDetail: detail });
      this.publish(run.deviceId, run.ruleId);
    } catch (error) {
      console.warn(`[Rules] Could not store run ${run.id}: ${(error as Error).message}`);
    }
  }

  private publish(deviceId: string, refId: string) {
    try { this.live.publish({ type: 'rule.ran', deviceId, refId }); } catch { /* live is best effort */ }
  }
}
