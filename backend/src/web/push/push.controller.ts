import { Body, Controller, Delete, Get, Inject, Param, Post, Req } from '@nestjs/common';
import { Require, bearer, clientIp, clientSource, currentUser } from '../../auth/auth.guard';
import { AuthService } from '../../auth/auth.service';
import { Idempotent } from '../db/idempotency';
import { PushService } from './push.service';

/** Web Push (PS). Guests are refused on every route; nothing here returns an endpoint or a key of a subscription. */
@Controller('api/push')
export class PushController {
  constructor(@Inject(PushService) private readonly push: PushService, @Inject(AuthService) private readonly auth: AuthService) {}

  /** Public VAPID key (applicationServerKey); the private key never leaves the server. */
  @Get('public-key')
  @Require('authenticated')
  publicKey() { return this.push.publicKey(); }

  /** Body: PushSubscription.toJSON() of this browser → { id, status, createdAt, lastSuccessAt }. */
  @Post('subscriptions')
  @Require('authenticated')
  @Idempotent({ required: true })
  async subscribe(@Req() req: any, @Body() body: unknown) {
    const user = currentUser(req);
    const origin = String(req.headers?.origin ?? `${req.protocol ?? 'http'}://${req.headers?.host ?? ''}`);
    const entry = { user, source: clientSource(req), action: 'push:subscribe', ip: clientIp(req) };
    try {
      const view = await this.push.subscribe(user, this.auth.sessionOf(bearer(req))?.familyId, origin, body);
      void this.auth.audit({ ...entry, detail: view.id });
      return view;
    } catch (error) {
      void this.auth.audit({ ...entry, result: 'error', detail: String((error as Error).message).slice(0, 200) });
      throw error;
    }
  }

  @Get('subscriptions/:id')
  @Require('authenticated')
  get(@Req() req: any, @Param('id') id: string) { return this.push.get(currentUser(req), id); }

  /** Removes one of the caller's own subscriptions; another account's id answers 404 like an unknown one. */
  @Delete('subscriptions/:id')
  @Require('authenticated')
  @Idempotent({ required: true })
  async remove(@Req() req: any, @Param('id') id: string) {
    const user = currentUser(req);
    const result = await this.push.remove(user, id);
    void this.auth.audit({ user, source: clientSource(req), action: 'push:unsubscribe', ip: clientIp(req), detail: String(id).slice(0, 64) });
    return result;
  }
}
