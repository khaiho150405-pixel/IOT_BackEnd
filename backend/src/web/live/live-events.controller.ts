import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { Require, currentUser } from '../../auth/auth.guard';
import { AuthService } from '../../auth/auth.service';
import { WebError } from '../errors';
import { LiveEvents, canReceive } from './live-events';

@Controller()
export class LiveEventsController {
  constructor(@Inject(LiveEvents) private readonly events: LiveEvents, @Inject(AuthService) private readonly auth: AuthService) {}

  /** Owner events after a cursor; { reset: true } means reload the snapshot and continue from `cursor`. */
  @Get('api/live/events')
  @Require('authenticated')
  async list(@Req() req: any, @Query('after') after?: unknown) {
    if (after !== undefined && (typeof after !== 'string' || after.length > 64))
      throw new WebError('VALIDATION', 'after phải là eventId.');
    const user = currentUser(req);
    const access = await this.auth.deviceAccess(user);
    return this.events.since(after, event => canReceive(event, user.role) && (event.deviceId === null || !!access.get(event.deviceId)?.view));
  }
}
