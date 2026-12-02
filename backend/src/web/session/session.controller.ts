import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { AuthService, Tokens } from '../../auth/auth.service';
import { clientIp, clientSource, httpError } from '../../auth/auth.guard';
import { WebError } from '../errors';
import { isAllowedOrigin, Public } from '../security/security';
import { LogoutHooks } from './logout-hooks';

/**
 * Refresh token cookie of the web app. __Secure- prefix, HttpOnly (scripts never see it), Secure,
 * SameSite=Strict, sent only to /api/auth/web. Browsers accept Secure cookies on https:// and on
 * http://localhost / 127.0.0.1 (a secure context), so the same cookie works for e2e on localhost.
 */
export const REFRESH_COOKIE = '__Secure-aiot_rt';
export const COOKIE_PATH = '/api/auth/web';
/** Window in which the same browser may repeat a refresh it already made (two tabs at once). */
const WEB_REFRESH_GRACE_MS = 5_000;

/**
 * Web session (separate from the token API that the legacy pages and future apps use):
 * POST /api/auth/web/login | refresh | logout. The access token (15 min) is returned in the body
 * and kept in memory by the app; the refresh token never leaves the cookie.
 */
@Controller('api/auth/web')
export class SessionController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(LogoutHooks) private readonly hooks: LogoutHooks) {}

  private checkOrigin(req: any) {
    if (!isAllowedOrigin(req)) throw new WebError('FORBIDDEN', 'Yêu cầu không đến từ trang của hệ thống.');
  }

  private setCookie(response: any, token: string) {
    response.cookie(REFRESH_COOKIE, token, { httpOnly: true, secure: true, sameSite: 'strict', path: COOKIE_PATH,
      maxAge: this.auth.refreshTtlSeconds() * 1000 });
    response.setHeader('Cache-Control', 'no-store');
  }

  private clearCookie(response: any) {
    response.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: true, sameSite: 'strict', path: COOKIE_PATH });
    response.setHeader('Cache-Control', 'no-store');
  }

  private body(tokens: Tokens) {
    return { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn, user: tokens.user };
  }

  @Post('login')
  @Public()
  @HttpCode(200)
  async login(@Req() req: any, @Res({ passthrough: true }) response: any, @Body() body: any) {
    this.checkOrigin(req);
    try {
      const tokens = await this.auth.login(body?.username, body?.password, clientIp(req), req.headers['user-agent']);
      void this.auth.audit({ user: { ...tokens.user }, source: clientSource(req), action: 'auth:login', ip: clientIp(req), detail: 'web' });
      this.setCookie(response, tokens.refreshToken);
      return this.body(tokens);
    } catch (error) {
      void this.auth.audit({ username: String(body?.username ?? '').slice(0, 64), source: clientSource(req),
        action: 'auth:login', result: 'denied', ip: clientIp(req), detail: 'web' });
      httpError(error);
    }
  }

  /** Restores the session after a reload and renews the access token; rotates the cookie. */
  @Post('refresh')
  @Public()
  @HttpCode(200)
  async refresh(@Req() req: any, @Res({ passthrough: true }) response: any) {
    this.checkOrigin(req);
    const token = req.cookies?.[REFRESH_COOKIE];
    if (typeof token !== 'string' || !token) throw new WebError('UNAUTHENTICATED', 'Chưa đăng nhập.');
    try {
      const tokens = await this.auth.refresh(token, req.headers['user-agent'], { graceMs: WEB_REFRESH_GRACE_MS });
      this.setCookie(response, tokens.refreshToken);
      return this.body(tokens);
    } catch (error) {
      this.clearCookie(response);
      httpError(error);
    }
  }

  /** Ends this sign-in: refresh and access tokens, its live sockets, and (PS) its Push subscription. */
  @Post('logout')
  @Public()
  @HttpCode(200)
  async logout(@Req() req: any, @Res({ passthrough: true }) response: any, @Body() body: any) {
    this.checkOrigin(req);
    const token = req.cookies?.[REFRESH_COOKIE];
    const ended = typeof token === 'string' ? await this.auth.logout(token) : undefined;
    this.clearCookie(response);
    if (ended) {
      const pushEndpoint = typeof body?.pushEndpoint === 'string' ? body.pushEndpoint.slice(0, 2000) : undefined;
      await this.hooks.run({ userId: ended.userId, familyId: ended.familyId, pushEndpoint });
      void this.auth.audit({ username: ended.username, source: clientSource(req), action: 'auth:logout', ip: clientIp(req), detail: 'web' });
    }
    return { ok: true };
  }
}
