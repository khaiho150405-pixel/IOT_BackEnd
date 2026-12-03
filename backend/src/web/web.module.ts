import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { WebClock } from './clock';
import { DatabaseService } from './db/database.service';
import { IdempotencyInterceptor, IdempotencyStore } from './db/idempotency';
import { WebExceptionFilter } from './errors';
import { LiveEvents } from './live/live-events';
import { LiveEventsController } from './live/live-events.controller';
import { TestClockController } from './testing/test-clock.controller';

/** Shared web services, injectable from every feature module without importing anything. */
@Global()
@Module({
  controllers: [LiveEventsController],
  providers: [WebClock, DatabaseService, IdempotencyStore, LiveEvents,
    { provide: APP_FILTER, useClass: WebExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor }],
  exports: [WebClock, DatabaseService, IdempotencyStore, LiveEvents],
})
export class WebCoreModule {}

/** Only registered when AIOT_E2E=1 (web/index.ts). */
@Module({ controllers: [TestClockController] })
export class WebTestingModule {}
