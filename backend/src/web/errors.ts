import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';

/**
 * Stable error codes of the web API (docs/web/CONTRACTS.md). The body keeps Nest's default
 * shape ({ statusCode, message }) so the two legacy pages still read it, plus `code`.
 */
export const ERROR_STATUS = {
  VALIDATION: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  DEVICE_OFFLINE: 404,
  DEVICE_BUSY: 409,
  VERSION_CONFLICT: 409,
  REQUEST_IN_PROGRESS: 409,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  TURN_FAILED: 502,
  DEPENDENCY_UNAVAILABLE: 503,
  ACK_TIMEOUT: 504,
} as const;
export type WebErrorCode = keyof typeof ERROR_STATUS;
export type Dependency = 'ollama' | 'bridge' | 'gemini' | 'tts';

/** Code used when a plain HttpException (Nest built-ins, AuthError mapping) carries none. */
const CODE_BY_STATUS: Record<number, WebErrorCode> = {
  400: 'VALIDATION', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE', 429: 'RATE_LIMITED', 500: 'INTERNAL', 502: 'TURN_FAILED',
  503: 'DEPENDENCY_UNAVAILABLE', 504: 'ACK_TIMEOUT',
};

export interface ErrorBody { statusCode: number; message: unknown; code: string; [extra: string]: unknown }

export class WebError extends HttpException {
  constructor(readonly code: WebErrorCode, message: string, extra: Record<string, unknown> = {}) {
    super({ statusCode: ERROR_STATUS[code], message, code, ...extra }, ERROR_STATUS[code]);
  }
}

/** `dependency` tells the UI which service is down (ollama, bridge, gemini, tts). */
export function dependencyUnavailable(dependency: Dependency, message: string) {
  return new WebError('DEPENDENCY_UNAVAILABLE', message, { dependency });
}

/** Status and body the client receives for any thrown value. */
export function errorBody(exception: unknown): { status: number; body: ErrorBody } {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const response = exception.getResponse();
    const base: Record<string, unknown> = typeof response === 'object' && response !== null ?
      { ...(response as Record<string, unknown>) } : { message: response };
    const code = typeof base.code === 'string' ? base.code : CODE_BY_STATUS[status] ?? `HTTP_${status}`;
    return { status, body: { ...base, statusCode: status, message: base.message ?? exception.message, code } };
  }
  return { status: 500, body: { statusCode: 500, message: 'Internal server error', code: 'INTERNAL' } };
}

/**
 * Gateway errors (thrown as Error messages) mapped to their codes. Status codes stay those
 * of the legacy pages: offline 404, busy 409, AI failure 502; a missing LED ACK is 504.
 */
export function deviceError(error: unknown, busyMessage: string): never {
  const message = (error as Error)?.message;
  if (message === 'DEVICE_OFFLINE') throw new WebError('DEVICE_OFFLINE', 'ESP32 đang ngoại tuyến.');
  if (message === 'DEVICE_BUSY') throw new WebError('DEVICE_BUSY', busyMessage);
  if (message === 'TURN_FAILED') throw new WebError('TURN_FAILED', 'AI chưa xử lý được câu này. Kiểm tra backend/API rồi thử lại.');
  if (message === 'LED acknowledgement timed out') throw new WebError('ACK_TIMEOUT', 'ESP32 chưa xác nhận lệnh đèn.');
  throw error;
}

/** Global filter: every error response carries `code`. Unknown errors are logged, never leaked. */
@Catch()
export class WebExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== 'http') throw exception;
    const response = host.switchToHttp().getResponse();
    if (!(exception instanceof HttpException))
      console.error(`[Web] Unhandled error: ${(exception as Error)?.stack || exception}`);
    if (response.headersSent) return;
    const { status, body } = errorBody(exception);
    response.status(status).json(body);
  }
}
