import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as webpush from 'web-push';
import { z } from 'zod';
import type { AuthUser } from '../../auth/auth.service';
import { WebClock } from '../clock';
import { DatabaseService } from '../db/database.service';
import { WebError } from '../errors';
import { LogoutHooks } from '../session/logout-hooks';
import type { AlertEventRow } from '../alerts/entities';
import { checkPushEndpoint, PushEndpointError, Resolver } from './endpoint';
import type { PushSubscriptionRow } from './entities';
import { PushAnswer, PushRequest, sendPushRequest } from './sender';
import type { CheckedEndpoint } from './endpoint';

export interface VapidKeys { publicKey: string; privateKey: string }
/** What the API says about a subscription: never the endpoint or its keys. */
export interface SubscriptionView { id: string; status: string; createdAt: string; lastSuccessAt: string | null }

/** Lock-screen text: only that there is a room alert (SPEC 7), details stay inside the app. */
export const LOCK_SCREEN_TITLE = 'Có cảnh báo phòng';
const MAX_PER_USER = 10;
const VAPID_FILE = 'push-vapid.json';

const Body = z.object({
  endpoint: z.string().min(1).max(1024),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}={0,2}$/, 'Khóa p256dh không hợp lệ.'),
    auth: z.string().regex(/^[A-Za-z0-9_-]{16,32}={0,2}$/, 'Khóa auth không hợp lệ.'),
  }).strict(),
}).strict();

/**
 * Web Push (package PS). The VAPID key pair is made once and kept in the data folder (file mode 600,
 * never in the repo, never sent to a client except the public key); in memory/PostgreSQL mode it lives
 * only for the process. Sending goes through checkPushEndpoint() (SSRF guard) and sendPushRequest()
 * (pinned address, no redirects). Logs carry counts and status codes, never an endpoint.
 */
@Injectable()
export class PushService implements OnModuleInit, OnModuleDestroy {
  private keys?: Promise<VapidKeys>;
  private unregister?: () => void;
  /** Test seams: DNS and the HTTP request to the push service. */
  resolver?: Resolver;
  transport: (target: CheckedEndpoint, message: PushRequest) => Promise<PushAnswer> = sendPushRequest;

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Optional() @Inject(LogoutHooks) private readonly logoutHooks?: LogoutHooks,
    @Optional() @Inject(WebClock) private readonly clock?: WebClock,
  ) {}

  onModuleInit() {
    this.unregister = this.logoutHooks?.register(context => this.removeForLogout(context.userId, context.familyId, context.pushEndpoint));
  }
  onModuleDestroy() { this.unregister?.(); }

  private now() { return new Date(this.clock?.now() ?? Date.now()); }
  private async repo() { return (await this.database.dataSource()).getRepository<PushSubscriptionRow>('WebPushSubscription'); }
  private hash(endpoint: string) { return createHash('sha256').update(endpoint).digest('hex'); }
  private view(row: PushSubscriptionRow): SubscriptionView {
    return { id: row.id, status: row.status, createdAt: new Date(row.createdAt).toISOString(),
      lastSuccessAt: row.lastSuccessAt ? new Date(row.lastSuccessAt).toISOString() : null };
  }

  /** VAPID keys: loaded from (or created once in) <data>/push-vapid.json. */
  vapidKeys(): Promise<VapidKeys> {
    this.keys ??= (async () => {
      const dir = await this.database.dataDir();
      const file = dir ? join(dir, VAPID_FILE) : undefined;
      if (file && existsSync(file)) {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<VapidKeys>;
        if (typeof saved.publicKey === 'string' && typeof saved.privateKey === 'string') return { publicKey: saved.publicKey, privateKey: saved.privateKey };
        throw new Error(`${VAPID_FILE} is damaged; remove it to create a new key pair (every browser must then subscribe again).`);
      }
      const created = webpush.generateVAPIDKeys();
      if (file) {
        mkdirSync(dir!, { recursive: true });
        // flag 'wx': two starts at once never overwrite each other's keys.
        writeFileSync(file, JSON.stringify({ ...created, createdAt: this.now().toISOString() }, null, 2), { mode: 0o600, flag: 'wx' });
        console.log('[Push] VAPID key pair created in the data folder');
      }
      return created;
    })();
    this.keys.catch(() => { this.keys = undefined; });
    return this.keys;
  }

  async publicKey() { return { publicKey: (await this.vapidKeys()).publicKey }; }

  /** Saves (or refreshes) this browser's subscription for `user`; the same endpoint moves to the newest sign-in. */
  async subscribe(user: AuthUser, familyId: string | undefined, origin: string, body: unknown): Promise<SubscriptionView> {
    const parsed = Body.safeParse(body);
    if (!parsed.success) throw new WebError('VALIDATION', parsed.error.issues[0]?.message ?? 'Đăng ký Push không hợp lệ.');
    try { await checkPushEndpoint(parsed.data.endpoint, { resolve: this.resolver }); } catch (error) {
      if (error instanceof PushEndpointError) throw new WebError('VALIDATION', error.message);
      throw error;
    }
    const repo = await this.repo();
    const endpointHash = this.hash(parsed.data.endpoint);
    const existing = await repo.findOneBy({ endpointHash });
    const row: PushSubscriptionRow = {
      id: existing?.id ?? randomUUID(), userId: user.id, familyId: familyId ?? null, origin: origin.slice(0, 200),
      endpoint: parsed.data.endpoint, endpointHash, p256dh: parsed.data.keys.p256dh, auth: parsed.data.keys.auth,
      status: 'active', failures: 0, createdAt: existing?.createdAt ?? this.now(), lastSuccessAt: existing?.lastSuccessAt ?? null,
    };
    await repo.save(row);
    // A few phones per account: the oldest extra subscriptions go.
    const mine = await repo.find({ where: { userId: user.id }, order: { createdAt: 'DESC' } });
    if (mine.length > MAX_PER_USER) await repo.delete(mine.slice(MAX_PER_USER).map(old => old.id));
    return this.view(row);
  }

  /** Only the owner of the subscription sees it; anyone else gets the same 404 as an unknown id. */
  async get(user: AuthUser, id: string): Promise<SubscriptionView> {
    const row = await (await this.repo()).findOneBy({ id: String(id).slice(0, 64), userId: user.id });
    if (!row) throw new WebError('NOT_FOUND', 'Không có đăng ký này.');
    return this.view(row);
  }

  async remove(user: AuthUser, id: string): Promise<{ ok: true }> {
    const result = await (await this.repo()).delete({ id: String(id).slice(0, 64), userId: user.id });
    if (!result.affected) throw new WebError('NOT_FOUND', 'Không có đăng ký này.');
    return { ok: true };
  }

  /** Logout hook: the subscriptions made by that sign-in, and this browser's endpoint if the app sent it. */
  async removeForLogout(userId: string, familyId: string, endpoint?: string) {
    const repo = await this.repo();
    let removed = (await repo.delete({ userId, familyId })).affected ?? 0;
    if (endpoint) removed += (await repo.delete({ userId, endpointHash: this.hash(endpoint) })).affected ?? 0;
    if (removed) console.log(`[Push] logout removed ${removed} subscription(s)`);
  }

  /** Sends the alert to every subscription; returns how many push services accepted it. */
  async sendAlert(alert: AlertEventRow): Promise<number> {
    const rows = await (await this.repo()).find();
    if (!rows.length) return 0;
    const payload = JSON.stringify({ title: LOCK_SCREEN_TITLE, body: 'Mở ứng dụng để xem chi tiết.', url: '/app/canh-bao', tag: `alert-${alert.id}` });
    const results = await Promise.all(rows.map(row => this.sendOne(row, payload)));
    const sent = results.filter(Boolean).length;
    console.log(`[Push] alert ${alert.id}: ${sent}/${rows.length} delivered`);
    return sent;
  }

  private async sendOne(row: PushSubscriptionRow, payload: string): Promise<boolean> {
    const repo = await this.repo();
    try {
      const target = await checkPushEndpoint(row.endpoint, { resolve: this.resolver });
      const keys = await this.vapidKeys();
      const details = webpush.generateRequestDetails({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload, {
        vapidDetails: { subject: process.env.VAPID_SUBJECT?.trim() || 'mailto:aiot-smart-room@example.com', ...keys },
        TTL: 3600, urgency: 'high', contentEncoding: 'aes128gcm',
      });
      const answer = await this.transport(target, { method: details.method, headers: details.headers as Record<string, string | number>,
        body: details.body ? Buffer.from(details.body as Uint8Array) : null });
      if (answer.status === 404 || answer.status === 410) {
        await repo.delete({ id: row.id });
        console.log(`[Push] subscription ${row.id} expired (HTTP ${answer.status}), removed`);
        return false;
      }
      if (answer.status < 200 || answer.status >= 300) throw new Error(`push service HTTP ${answer.status}`);
      await repo.update({ id: row.id }, { status: 'active', failures: 0, lastSuccessAt: this.now() });
      return true;
    } catch (error) {
      await repo.update({ id: row.id }, { status: 'failing', failures: row.failures + 1 });
      const reason = error instanceof PushEndpointError ? 'endpoint refused' : (error as Error).message;
      console.warn(`[Push] subscription ${row.id} not delivered: ${reason}`);
      return false;
    }
  }
}
