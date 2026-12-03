import { Body, Controller, Inject, NotFoundException, Post, Req } from '@nestjs/common';
import { isDirectLocal } from '../../auth/auth.guard';
import { WebClock } from '../clock';
import { WebError } from '../errors';
import { Public } from '../security/security';

/**
 * POST /__test/clock { at?: ISO | ms, advanceMs?: number, reset?: true } → { now, offsetMs }.
 * Registered only when AIOT_E2E=1 (web/index.ts) and only answers requests typed on this
 * machine (loopback socket, Host localhost/127.0.0.1, not relayed by a proxy).
 */
@Controller()
export class TestClockController {
  constructor(@Inject(WebClock) private readonly clock: WebClock) {}

  @Post('__test/clock')
  @Public()
  move(@Req() req: any, @Body() body: any) {
    if (process.env.AIOT_E2E !== '1' || !isDirectLocal(req)) throw new NotFoundException();
    if (body?.reset === true) this.clock.reset();
    if (body?.at !== undefined) {
      const at = typeof body.at === 'number' ? body.at : Date.parse(String(body.at));
      if (!Number.isFinite(at)) throw new WebError('VALIDATION', 'at phải là thời điểm ISO hoặc số ms.');
      this.clock.set(at);
    }
    if (body?.advanceMs !== undefined) {
      if (typeof body.advanceMs !== 'number' || !Number.isFinite(body.advanceMs)) throw new WebError('VALIDATION', 'advanceMs phải là số.');
      this.clock.advance(body.advanceMs);
    }
    return { now: this.clock.date().toISOString(), offsetMs: this.clock.offset() };
  }
}
