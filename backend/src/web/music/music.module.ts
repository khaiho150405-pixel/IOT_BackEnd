import { Module } from '@nestjs/common';
import { MusicController } from './music.controller';

/** GET/POST /api/devices/:id/music/...; the work is done by DeviceControlService (global). */
@Module({ controllers: [MusicController] })
export class MusicModule {}
