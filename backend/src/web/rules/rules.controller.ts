import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { Require, currentUser } from '../../auth/auth.guard';
import { Idempotent } from '../db/idempotency';
import { RulesService } from './rules.service';

/**
 * If–then rules: body { name?, enabled?, condition, action, cooldownSeconds?, maxPerHour? }
 * (web/rules/schema.ts; unknown kinds or fields are a 400). PATCH also needs the `version` last read.
 */
@Controller('api/devices/:deviceId/rules')
export class RulesController {
  constructor(@Inject(RulesService) private readonly rules: RulesService) {}

  /** `{ now, rules, runs, limits }`: the last runs of every rule, newest first. */
  @Get()
  @Require('device:view', 'deviceId')
  list(@Param('deviceId') deviceId: string) {
    return this.rules.list(deviceId);
  }

  @Post()
  @Require('device:control', 'deviceId')
  @Idempotent({ required: true })
  create(@Req() req: any, @Param('deviceId') deviceId: string, @Body() body: unknown) {
    return this.rules.create(deviceId, body, currentUser(req));
  }

  @Patch(':ruleId')
  @Require('device:control', 'deviceId')
  @Idempotent({ required: true })
  update(@Param('deviceId') deviceId: string, @Param('ruleId') ruleId: string, @Body() body: unknown) {
    return this.rules.update(deviceId, ruleId, body);
  }

  @Delete(':ruleId')
  @Require('device:control', 'deviceId')
  @Idempotent({ required: true })
  remove(@Param('deviceId') deviceId: string, @Param('ruleId') ruleId: string) {
    return this.rules.remove(deviceId, ruleId);
  }
}
