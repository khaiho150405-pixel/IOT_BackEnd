import { Global, Module } from '@nestjs/common';
import { LogoutHooks } from './logout-hooks';
import { SessionController } from './session.controller';

/** Web session (BM): cookie refresh token, /api/auth/web/*, logout hooks (global so PS can register). */
@Global()
@Module({ controllers: [SessionController], providers: [LogoutHooks], exports: [LogoutHooks] })
export class SessionModule {}
