import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { Require } from '../../auth/auth.guard';
import { WebError } from '../errors';
import { AlertsService } from './alerts.service';
import type { AlertEventRow } from './entities';

const iso = (value: Date | string | null) => (value === null ? null : new Date(value).toISOString());

export function toAlert(row: AlertEventRow) {
  return {
    id: row.id, deviceId: row.deviceId, kind: row.kind, state: row.state, message: row.message,
    value: row.value, threshold: row.threshold, openedAt: iso(row.openedAt), closedAt: iso(row.closedAt),
    closeValue: row.closeValue, closeReason: row.closeReason, delivery: row.delivery, deliveredAt: iso(row.deliveredAt),
  };
}

export function encodeAlertCursor(row: Pick<AlertEventRow, 'openedAt' | 'id'>) {
  return Buffer.from(JSON.stringify([new Date(row.openedAt).getTime(), row.id])).toString('base64url');
}

export function decodeAlertCursor(cursor: string): { at: number; id: string } {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Number.isFinite(at) && typeof id === 'string' && id.length <= 64) return { at, id };
  } catch { /* falls through */ }
  throw new WebError('VALIDATION', 'cursor không hợp lệ.');
}

@Controller()
export class AlertsController {
  constructor(@Inject(AlertsService) private readonly alerts: AlertsService) {}

  /**
   * GET /api/devices/:deviceId/alerts?cursor=&limit= → { active, items, nextCursor, settings }:
   * the open alerts, then the whole history newest first (30 per page, at most 100), and the limits.
   */
  @Get('api/devices/:deviceId/alerts')
  @Require('device:view', 'deviceId')
  async list(@Param('deviceId') deviceId: string, @Query('cursor') cursor?: string, @Query('limit') limitText?: string) {
    const limit = limitText === undefined || limitText === '' ? 30 : Number(limitText);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new WebError('VALIDATION', 'limit phải từ 1 đến 100.');
    if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 200)) throw new WebError('VALIDATION', 'cursor không hợp lệ.');
    const page = await this.alerts.list(deviceId, { after: cursor ? decodeAlertCursor(cursor) : undefined, limit });
    return {
      active: page.active.map(toAlert), items: page.items.map(toAlert),
      nextCursor: page.more && page.items.length ? encodeAlertCursor(page.items[page.items.length - 1]) : null,
      settings: await this.alerts.settings(),
    };
  }
}
