import { Injectable } from '@nestjs/common';

/**
 * Time for schedules, rules and alerts. Normally Date.now(); e2e tests move it with
 * POST /__test/clock (only when AIOT_E2E=1). Code that must follow the e2e clock uses
 * WebClock.now() instead of Date.now() and checks due work by polling, not long timers.
 */
@Injectable()
export class WebClock {
  private offsetMs = 0;

  now(): number { return Date.now() + this.offsetMs; }
  date(): Date { return new Date(this.now()); }
  offset(): number { return this.offsetMs; }

  set(at: number) { this.offsetMs = at - Date.now(); }
  advance(ms: number) { this.offsetMs += ms; }
  reset() { this.offsetMs = 0; }
}
