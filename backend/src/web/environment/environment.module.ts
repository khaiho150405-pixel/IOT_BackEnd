import { Module } from '@nestjs/common';
import { EnvironmentController } from './environment.controller';
import { EnvironmentFixtureLoader } from './fixture-loader';

/** MT: environment chart data comes from GET /api/devices/:id/history (main.ts); this adds the CSV export. */
@Module({ controllers: [EnvironmentController], providers: [EnvironmentFixtureLoader] })
export class EnvironmentModule {}
