import { Global, Module } from '@nestjs/common';
import { DeviceControlService } from './device-control.service';

/**
 * DeviceControlService: the only way REST, schedules and rules drive the board (LED with ACK,
 * music, typed text). Global so the legacy routes in main.ts and other web modules can inject it.
 */
@Global()
@Module({ providers: [DeviceControlService], exports: [DeviceControlService] })
export class DeviceControlModule {}
