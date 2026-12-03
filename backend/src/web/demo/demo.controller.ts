import { Controller, Get, Inject } from '@nestjs/common';
import { Public } from '../security/security';
import { DatabaseService } from '../db/database.service';
import { isDemoMode } from './demo-mode';

/** `{ demo }` for the app's "Chế độ demo" banner; nothing else about the server. */
@Controller('api/public/mode')
export class DemoController {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  @Get()
  @Public()
  async mode() {
    return { demo: isDemoMode(await this.database.dataDir()) };
  }
}
