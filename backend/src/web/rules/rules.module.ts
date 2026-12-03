import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { RulesController } from './rules.controller';
import { RulesService } from './rules.service';

/** LU: if–then rules (one condition, one action) and their runner. */
@Module({ imports: [AlertsModule], controllers: [RulesController], providers: [RulesService] })
export class RulesModule {}
