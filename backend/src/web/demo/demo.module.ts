import { Module } from '@nestjs/common';
import { DemoController } from './demo.controller';
import { DemoSeeder } from './demo-seeder';

/** `npm run demo`: GET /api/public/mode and the sample data. Inactive outside demo mode (demo-mode.ts). */
@Module({ controllers: [DemoController], providers: [DemoSeeder] })
export class DemoModule {}
