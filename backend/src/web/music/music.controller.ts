import { BadRequestException, Body, Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import { Require, clientIp, clientSource, currentUser } from '../../auth/auth.guard';
import { Idempotent } from '../db/idempotency';
import { WebError } from '../errors';
import { DeviceControlService } from '../device-control/device-control.service';
import type { ControlContext } from '../device-control/device-control.service';

const context = (req: any): ControlContext => ({
  actor: { user: currentUser(req), source: clientSource(req), ip: clientIp(req) },
  requestId: typeof req.headers?.['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined,
});

/** Local music for the board, started from the app. Same library and gateway as the voice assistant. */
@Controller('api/devices/:deviceId/music')
export class MusicController {
  constructor(@Inject(DeviceControlService) private readonly control: DeviceControlService) {}

  /** Songs to pick from, and which one is playing now (`playing: null` when none). */
  @Get('tracks')
  @Require('device:view', 'deviceId')
  tracks(@Param('deviceId') deviceId: string) {
    return this.control.listTracks(deviceId);
  }

  /** Body `{ trackId }`. A second play while one runs gets 409 DEVICE_BUSY; the same key replays the first answer. */
  @Post('play')
  @Require('device:control', 'deviceId')
  @Idempotent({ required: true })
  play(@Req() req: any, @Param('deviceId') deviceId: string, @Body() body: any) {
    if (typeof body?.trackId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(body.trackId))
      throw new WebError('VALIDATION', 'trackId không hợp lệ.');
    return this.control.playTrack(deviceId, body.trackId, context(req));
  }

  /** Body `{ playbackId? }`: stops the current playback; with an id, only if it is still that one. */
  @Post('stop')
  @Require('device:control', 'deviceId')
  @Idempotent({ required: true })
  stop(@Req() req: any, @Param('deviceId') deviceId: string, @Body() body: any) {
    if (body?.playbackId !== undefined && typeof body.playbackId !== 'string') throw new BadRequestException('playbackId không hợp lệ.');
    return this.control.stopMusic(deviceId, context(req), body?.playbackId);
  }
}
