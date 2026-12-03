import { CanActivate, ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import { clientIp, clientSource } from '../../auth/auth.guard';
import { AuthService } from '../../auth/auth.service';
import { WebError } from '../errors';

/**
 * Nhật ký is for the owner account only (role "owner"). Runs after the global AuthGuard, which
 * already answered 401 to visitors and bad tokens; other accounts (role "admin") get 403 FORBIDDEN.
 */
@Injectable()
export class OwnerOnlyGuard implements CanActivate {
  constructor(@Optional() @Inject(AuthService) private readonly auth?: AuthService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    if (req.user?.role === 'owner') return true;
    if (req.user) void this.auth?.audit({ user: req.user, source: clientSource(req), action: 'audit:view', result: 'denied',
      ip: clientIp(req), detail: `${req.method} ${String(req.url).split('?')[0]}` });
    throw new WebError('FORBIDDEN', 'Chỉ tài khoản chủ xem được Nhật ký.');
  }
}
