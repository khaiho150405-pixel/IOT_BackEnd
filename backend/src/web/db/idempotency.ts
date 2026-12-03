import {
  CallHandler, ExecutionContext, HttpException, Inject, Injectable, NestInterceptor, OnModuleInit, Optional, SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { LessThan } from 'typeorm';
import { from, lastValueFrom, Observable } from 'rxjs';
import { clientIp } from '../../auth/auth.guard';
import { WebClock } from '../clock';
import { errorBody, WebError } from '../errors';
import { DatabaseService } from './database.service';
import type { IdempotencyRecord } from './entities';

export const IDEMPOTENCY_TTL_MS = 24 * 3_600_000;
const KEY = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_BODY_CHARS = 64_000;

export interface IdempotencyScope { key: string; userId: string; route: string; requestHash: string }
export type IdempotencyStart = { kind: 'new' } | { kind: 'replay'; status: number; body: unknown };

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Stored outcomes of state-changing requests sent with an Idempotency-Key:
 * - same key, same account, same route: the saved response is returned, the work does not run again;
 * - the first request is still running: 409 REQUEST_IN_PROGRESS;
 * - same key with a different body: 400 VALIDATION;
 * - kept 24 h. Responses < 500 are kept; on 5xx or a crash the key is freed so a retry runs again.
 */
@Injectable()
export class IdempotencyStore implements OnModuleInit {
  private running = new Set<string>();
  private lastPrune = 0;

  constructor(@Inject(DatabaseService) private readonly database: DatabaseService,
    @Optional() @Inject(WebClock) private readonly clock?: WebClock) {}

  /** Requests cut off by a restart left 'running' rows; their outcome is unknown, so a retry may run. */
  async onModuleInit() { await (await this.repo()).delete({ state: 'running' }); }

  private now() { return this.clock?.now() ?? Date.now(); }
  private async repo() { return (await this.database.dataSource()).getRepository<IdempotencyRecord>('WebIdempotency'); }
  private id(scope: IdempotencyScope) { return sha256(`${scope.userId}\n${scope.route}\n${scope.key}`); }

  async begin(scope: IdempotencyScope): Promise<IdempotencyStart> {
    if (!KEY.test(scope.key)) throw new WebError('VALIDATION', 'Idempotency-Key phải là UUID (8–128 ký tự chữ, số, - hoặc _).');
    const id = this.id(scope);
    if (this.running.has(id)) throw new WebError('REQUEST_IN_PROGRESS', 'Lệnh trước với cùng mã vẫn đang chạy.');
    this.running.add(id);
    try {
      const repo = await this.repo();
      await this.prune();
      const row = await repo.findOneBy({ id });
      if (row && new Date(row.expiresAt).getTime() > this.now()) {
        if (row.requestHash !== scope.requestHash) throw new WebError('VALIDATION', 'Idempotency-Key này đã dùng cho một yêu cầu khác.');
        if (row.state === 'running') throw new WebError('REQUEST_IN_PROGRESS', 'Lệnh trước với cùng mã vẫn đang chạy.');
        this.running.delete(id);
        return { kind: 'replay', status: row.status ?? 200, body: row.body === null ? undefined : JSON.parse(row.body) };
      }
      const now = new Date(this.now());
      await repo.save({ id, userId: scope.userId.slice(0, 64), route: scope.route.slice(0, 200), key: scope.key,
        requestHash: scope.requestHash, state: 'running', status: null, body: null,
        createdAt: now, expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS) });
      return { kind: 'new' };
    } catch (error) {
      this.running.delete(id);
      throw error;
    }
  }

  async finish(scope: IdempotencyScope, status: number, body: unknown) {
    const id = this.id(scope);
    try {
      const text = body === undefined ? null : JSON.stringify(body);
      await (await this.repo()).update({ id }, { state: 'done', status,
        body: text !== null && text.length > MAX_BODY_CHARS ? JSON.stringify({ stored: false }) : text });
    } finally { this.running.delete(id); }
  }

  async forget(scope: IdempotencyScope) {
    const id = this.id(scope);
    try { await (await this.repo()).delete({ id }); } finally { this.running.delete(id); }
  }

  private async prune() {
    if (this.now() - this.lastPrune < 10 * 60_000) return;
    this.lastPrune = this.now();
    await (await this.repo()).delete({ expiresAt: LessThan(new Date(this.now())) });
  }
}

const IDEMPOTENT = 'aiot:idempotent';
export interface IdempotentOptions {
  /** true for new app endpoints: requests without Idempotency-Key get 400. Legacy endpoints: false. */
  required?: boolean;
}
/** Opt a route into Idempotency-Key handling. Not for handlers that use @Res(). */
export const Idempotent = (options: IdempotentOptions = {}) => SetMetadata(IDEMPOTENT, options);

/** Global interceptor: does nothing for routes without @Idempotent(). Runs after the auth guard. */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(@Inject(Reflector) private readonly reflector: Reflector, @Inject(IdempotencyStore) private readonly store: IdempotencyStore) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const options = this.reflector.get<IdempotentOptions | undefined>(IDEMPOTENT, context.getHandler());
    if (!options || context.getType() !== 'http') return next.handle();
    return from(this.run(context, next, options));
  }

  private async run(context: ExecutionContext, next: CallHandler, options: IdempotentOptions): Promise<unknown> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const header = req.headers?.['idempotency-key'];
    if (header === undefined) {
      if (options.required) throw new WebError('VALIDATION', 'Thiếu header Idempotency-Key.');
      return lastValueFrom(next.handle(), { defaultValue: undefined });
    }
    const scope: IdempotencyScope = {
      key: String(header), userId: req.user?.id ?? `anon:${clientIp(req)}`,
      route: `${req.method} ${req.baseUrl || ''}${req.path}`, requestHash: sha256(JSON.stringify(req.body ?? null)),
    };
    const start = await this.store.begin(scope);
    if (start.kind === 'replay') {
      res.setHeader('Idempotent-Replayed', 'true');
      if (start.status >= 400) throw new HttpException(start.body as object, start.status);
      res.status(start.status);
      return start.body;
    }
    try {
      const body = await lastValueFrom(next.handle(), { defaultValue: undefined });
      const status = this.reflector.get<number | undefined>('__httpCode__', context.getHandler()) ?? (req.method === 'POST' ? 201 : 200);
      await this.store.finish(scope, status, body);
      return body;
    } catch (error) {
      const { status, body } = errorBody(error);
      if (status < 500) await this.store.finish(scope, status, body);
      else await this.store.forget(scope);
      throw error;
    }
  }
}
