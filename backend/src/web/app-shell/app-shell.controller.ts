import { Controller, Get, Req, Res } from '@nestjs/common';
import { Public } from '../security/security';
import { serveApp } from './app-shell';

/** The web app build (backend/public/app) at /app/. */
@Controller()
export class AppShellController {
  @Get(['app', 'app/*path'])
  @Public()
  app(@Req() req: any, @Res() response: any) { return serveApp(req, response); }
}
