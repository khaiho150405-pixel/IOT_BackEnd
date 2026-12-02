import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { Require, currentUser } from '../../auth/auth.guard';
import { AiotService } from '../../aiot/aiot.service';
import type { TimerEntry } from '../../aiot/timers';
import { Idempotent } from '../db/idempotency';
import { WebError } from '../errors';
import { ScheduleService } from './schedules.service';

const MAX_TIMER_MS = 24 * 3_600_000;

const timerView = (entry: TimerEntry) => ({
  id: entry.id, kind: entry.kind, label: entry.label, dueAt: new Date(entry.dueAt).toISOString(),
  createdAt: new Date(entry.createdAt).toISOString(), durationMs: entry.durationMs ?? null,
  phase: entry.pomodoro?.phase ?? null,
});

/**
 * Light schedules: body { time: "HH:MM", days: [0..6] (empty = once), date?: "YYYY-MM-DD",
 * action: "led_on" | "led_off", enabled? }. PATCH also needs the `version` last read.
 */
@Controller('api/devices/:deviceId/schedules')
export class SchedulesController {
  constructor(@Inject(ScheduleService) private readonly schedules: ScheduleService) {}

  /** `{ now, timezone, schedules, runs }`: `now` is the server clock, for previews of the next run. */
  @Get()
  @Require('device:view', 'deviceId')
  list(@Param('deviceId') deviceId: string) {
    return this.schedules.list(deviceId);
  }

  @Post()
  @Require('device:control', 'deviceId')
  @Idempotent({ required: true })
  create(@Req() req: any, @Param('deviceId') deviceId: string, @Body() body: any) {
    return this.schedules.create(deviceId, body, currentUser(req));
  }

  @Patch(':scheduleId')
  @Require('device:control', 'deviceId')
  @Idempotent({ required: true })
  update(@Param('deviceId') deviceId: string, @Param('scheduleId') scheduleId: string, @Body() body: any) {
    return this.schedules.update(deviceId, scheduleId, body);
  }

  @Delete(':scheduleId')
  @Require('device:control', 'deviceId')
  @Idempotent({ required: true })
  remove(@Param('deviceId') deviceId: string, @Param('scheduleId') scheduleId: string) {
    return this.schedules.remove(deviceId, scheduleId);
  }
}

/**
 * Countdown timers of the voice assistant (TimerStore and its .cache/timers.json), now also set
 * and cancelled from the app. When one ends the board speaks it, as for a spoken timer; a timer
 * missed while the backend was down keeps TimerStore's catch-up rule.
 */
@Controller('api/devices/:deviceId/timers')
export class TimersController {
  constructor(@Inject(AiotService) private readonly ai: AiotService) {}

  /** `{ now, timers }`, soonest first. Alarms and Pomodoro set by voice are listed too. */
  @Get()
  @Require('device:view', 'deviceId')
  list(@Param('deviceId') deviceId: string) {
    return { now: new Date().toISOString(), timers: this.ai.timers.list(deviceId).map(timerView) };
  }

  /** Body `{ seconds, label? }`: 1 second to 24 hours. */
  @Post()
  @Require('device:control', 'deviceId')
  @Idempotent({ required: true })
  create(@Param('deviceId') deviceId: string, @Body() body: any) {
    const seconds = body?.seconds;
    if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 1 || seconds * 1000 > MAX_TIMER_MS)
      throw new WebError('VALIDATION', 'Thời gian hẹn phải từ 1 giây đến 24 giờ.');
    const label = body?.label ?? '';
    if (typeof label !== 'string' || [...label].length > 60) throw new WebError('VALIDATION', 'Ghi chú tối đa 60 ký tự.');
    try {
      const durationMs = seconds * 1000;
      return timerView(this.ai.timers.add({ deviceId, kind: 'timer', label: label.trim(), dueAt: Date.now() + durationMs, durationMs }));
    } catch (error) {
      if ((error as Error).message === 'TOO_MANY_TIMERS') throw new WebError('CONFLICT', 'Thiết bị đã có 20 hẹn. Hủy bớt rồi đặt lại.');
      throw error;
    }
  }

  @Delete(':timerId')
  @Require('device:control', 'deviceId')
  @Idempotent({ required: true })
  remove(@Param('deviceId') deviceId: string, @Param('timerId') timerId: string) {
    const removed = this.ai.timers.cancelOne(deviceId, timerId);
    if (!removed) throw new WebError('NOT_FOUND', 'Hẹn này không còn (đã hết giờ hoặc đã hủy).');
    return { deleted: true, id: removed.id };
  }
}
