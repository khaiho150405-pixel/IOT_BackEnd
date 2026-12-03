import { Global, Module } from '@nestjs/common';
import { ServiceProbes } from './probes';
import { SystemController } from './system.controller';
import { SystemService } from './system.service';

/** AI: GET /api/system/metrics. ServiceProbes dùng chung với cài đặt trợ lý (nhà cung cấp thực tế). */
@Global()
@Module({ controllers: [SystemController], providers: [ServiceProbes, SystemService], exports: [ServiceProbes] })
export class SystemModule {}
