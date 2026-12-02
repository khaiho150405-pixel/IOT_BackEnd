import { Inject, Module, OnApplicationBootstrap } from '@nestjs/common';
import { AiotService } from '../../aiot/aiot.service';
import { LiveEvents } from '../live/live-events';
import { SchedulesController, TimersController } from './schedules.controller';
import { ScheduleService } from './schedules.service';

/** Countdown timers (TimerStore) and light schedules with their runner (PLAN HG). */
@Module({ controllers: [SchedulesController, TimersController], providers: [ScheduleService] })
export class SchedulesModule implements OnApplicationBootstrap {
  constructor(@Inject(AiotService) private readonly ai: AiotService, @Inject(LiveEvents) private readonly live: LiveEvents) {}

  /** Timers set or cancelled by voice or by the app: open screens reload their list. */
  onApplicationBootstrap() {
    this.ai.timers.onChange(deviceId => {
      try { this.live.publish({ type: 'schedule.changed', deviceId, refId: 'timers' }); } catch { /* best effort */ }
    });
  }
}
