import { SetMetadata } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';

/**
 * Stubs that package BM fills (docs/web/PLAN.md, BM): Origin/CSRF checks for the cookie
 * endpoints and the allowed origins of the /api/live WebSocket. Until then every origin passes.
 */
export const PUBLIC_ROUTE = 'aiot:public';

/** Declares a route public on purpose (no @Require). BM's route inventory reads this mark. */
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);

/** Origin/CSRF check for endpoints that use the refresh cookie. Stub: always true. */
export function isAllowedOrigin(_req: IncomingMessage): boolean {
  return true;
}

/** Origin check for the browser WebSocket /api/live (not the ESP32 channel /aiot). Stub: always true. */
export function isAllowedWsOrigin(_req: IncomingMessage): boolean {
  return true;
}
