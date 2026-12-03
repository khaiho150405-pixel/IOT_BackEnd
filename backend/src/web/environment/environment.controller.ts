import { Controller, Get, Inject, Param, Query, Res } from '@nestjs/common';
import { Require } from '../../auth/auth.guard';
import { HISTORY_RANGES, HistoryRange, SensorMonitor } from '../../aiot/sensor-monitor';
import { WebError } from '../errors';
import { historyCsv } from './csv';

@Controller()
export class EnvironmentController {
  constructor(@Inject(SensorMonitor) private readonly monitor: SensorMonitor) {}

  /**
   * GET /api/devices/:deviceId/history.csv?range=24h|7d: the same buckets as
   * GET /api/devices/:deviceId/history (5 min for 24 h, 30 min for 7 d, weighted averages).
   */
  @Get('api/devices/:deviceId/history.csv')
  @Require('device:view', 'deviceId')
  async csv(@Param('deviceId') deviceId: string, @Query('range') range: string | undefined, @Res({ passthrough: true }) response: any) {
    const key = (range || '24h') as HistoryRange;
    if (typeof key !== 'string' || !Object.hasOwn(HISTORY_RANGES, key))
      throw new WebError('VALIDATION', `range phải là một trong: ${Object.keys(HISTORY_RANGES).join(', ')}.`);
    const history = await this.monitor.history(deviceId, key);
    const day = new Date().toISOString().slice(0, 10);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="moi-truong-${key}-${day}.csv"`);
    response.setHeader('Cache-Control', 'no-store');
    return historyCsv(history.points);
  }
}
