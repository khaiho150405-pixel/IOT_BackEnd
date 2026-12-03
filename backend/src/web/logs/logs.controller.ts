import { Controller, Get, Inject, Param, Query, Res, UseGuards } from '@nestjs/common';
import { Require } from '../../auth/auth.guard';
import { LogsService } from './logs.service';
import { OwnerOnlyGuard } from './owner.guard';
import { LOG_LEVELS, MAX_LIMIT, CSV_MAX_ROWS, TAB_SOURCES, parseLogQuery } from './query';

/**
 * Nhật ký (package LG). Owner only: visitors and bad tokens 401 (AuthGuard, `audit:view`), other accounts 403 (OwnerOnlyGuard).
 * Everything returned is redacted (SECURITY.md "Nhật ký").
 */
@Controller()
@UseGuards(OwnerOnlyGuard)
export class LogsController {
  constructor(@Inject(LogsService) private readonly logs: LogsService) {}

  /**
   * GET /api/logs?tab=actions|device|system&level=info,warn,error&source=a,b&deviceId=&from=&to=&q=&cursor=|newer=&limit=
   * → { items, nextCursor, followCursor, more }: newest first; limit 50 (max 100).
   */
  @Get('api/logs')
  @Require('audit:view')
  list(@Query() raw: Record<string, unknown>) {
    return this.logs.list(parseLogQuery(raw ?? {}));
  }

  /** Same filters (no cursor); at most 5000 rows, newest first. UTF-8 with BOM. */
  @Get('api/logs.csv')
  @Require('audit:view')
  async csv(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) response: any) {
    const filter = parseLogQuery(raw ?? {}, { csv: true });
    const body = await this.logs.csv(filter);
    const day = new Date().toISOString().slice(0, 10);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="nhat-ky-${filter.tab}-${day}.csv"`);
    response.setHeader('Cache-Control', 'no-store');
    return body;
  }

  /** Filters the screen offers, limits, and the log files of the configured folder. */
  @Get('api/logs/meta')
  @Require('audit:view')
  async meta() {
    return { tabs: TAB_SOURCES, levels: LOG_LEVELS, maxLimit: MAX_LIMIT, csvMaxRows: CSV_MAX_ROWS, files: await this.logs.files() };
  }

  /** GET /api/logs/files/:name?level=&q=&cursor=&limit= → { name, items, nextCursor, truncated }: last line first. */
  @Get('api/logs/files/:name')
  @Require('audit:view')
  file(@Param('name') name: string, @Query() raw: Record<string, unknown>) {
    return this.logs.readFile(name, raw ?? {});
  }
}
