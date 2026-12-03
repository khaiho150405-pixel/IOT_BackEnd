import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { Require } from '../../auth/auth.guard';
import { HistoryStore } from '../../aiot/history';
import { encodeCursor, parseConversationQuery, toItem } from './query';

@Controller()
export class ConversationsController {
  constructor(@Inject(HistoryStore) private readonly history: HistoryStore) {}

  /**
   * GET /api/devices/:deviceId/conversations?q=&intent=&source=mic|keyboard&from=&to=&cursor=&limit=
   * → { items, nextCursor }: newest first, stable on equal times (time, then id); limit 30 (max 100).
   */
  @Get('api/devices/:deviceId/conversations')
  @Require('device:chat', 'deviceId')
  async list(@Param('deviceId') deviceId: string, @Query() raw: Record<string, unknown>) {
    const query = parseConversationQuery(raw ?? {});
    const { items, more } = await this.history.search(deviceId, query);
    return { items: items.map(toItem), nextCursor: more && items.length ? encodeCursor(items[items.length - 1]) : null };
  }
}
