import { describe, expect, it } from 'vitest';
import { ApiError, mapError } from './errors';

describe('mapError', () => {
  it('uses the stable code from the body when present', () => {
    const error = mapError(409, { statusCode: 409, message: 'x', code: 'REQUEST_IN_PROGRESS' });
    expect(error.code).toBe('REQUEST_IN_PROGRESS');
    expect(error.status).toBe(409);
  });

  it('tells the two 409 meanings apart by code', () => {
    expect(mapError(409, { code: 'VERSION_CONFLICT' }).code).toBe('VERSION_CONFLICT');
    expect(mapError(409, { code: 'DEVICE_BUSY' }).code).toBe('DEVICE_BUSY');
  });

  it.each([
    [400, 'VALIDATION'], [401, 'UNAUTHENTICATED'], [403, 'FORBIDDEN'], [404, 'DEVICE_OFFLINE'],
    [409, 'DEVICE_BUSY'], [429, 'RATE_LIMITED'], [502, 'TURN_FAILED'], [503, 'DEPENDENCY_UNAVAILABLE'], [504, 'ACK_TIMEOUT'],
  ])('falls back to the status for old endpoints without a code: %i → %s', (status, code) => {
    expect(mapError(status, { statusCode: status, message: 'Lỗi cũ' }).code).toBe(code);
  });

  it('ignores a code it does not know and falls back to the status', () => {
    expect(mapError(403, { code: 'SOMETHING_NEW' }).code).toBe('FORBIDDEN');
    expect(mapError(418, { code: 'SOMETHING_NEW' }).code).toBe('UNKNOWN');
  });

  it('joins validation message arrays and survives non-object bodies', () => {
    expect(mapError(400, { message: ['a', 'b'] }).message).toBe('a; b');
    expect(mapError(500, null).message).toBe('HTTP 500');
    expect(mapError(500, 'oops').code).toBe('UNKNOWN');
  });

  it('names the dependency for DEPENDENCY_UNAVAILABLE', () => {
    const error = mapError(503, { code: 'DEPENDENCY_UNAVAILABLE', dependency: 'ollama' });
    expect(error.dependency).toBe('ollama');
    expect(error.userMessage).toContain('Ollama');
    expect(mapError(503, { code: 'DEPENDENCY_UNAVAILABLE', dependency: 'bridge' }).userMessage).toContain('cầu nối');
  });

  it('gives each device error its own Vietnamese text', () => {
    const texts = ['DEVICE_OFFLINE', 'DEVICE_BUSY', 'ACK_TIMEOUT', 'NETWORK'].map(code => new ApiError(code as never, 'm').userMessage);
    expect(new Set(texts).size).toBe(4);
  });

  it('keeps NOT_FOUND apart from DEVICE_OFFLINE although both are 404', () => {
    const missing = mapError(404, { code: 'NOT_FOUND', message: 'Bài hát không có trong thư viện.' });
    expect(missing.code).toBe('NOT_FOUND');
    expect(missing.userMessage).toBe('Bài hát không có trong thư viện.');
    expect(mapError(404, { code: 'DEVICE_OFFLINE' }).code).toBe('DEVICE_OFFLINE');
    expect(mapError(500, { code: 'INTERNAL', message: 'Không đọc được bài nhạc này.' }).code).toBe('INTERNAL');
  });

  it('prefers the server text for login failures', () => {
    expect(mapError(401, { message: 'Sai tên đăng nhập hoặc mật khẩu.' }).userMessage).toBe('Sai tên đăng nhập hoặc mật khẩu.');
    expect(mapError(429, { message: 'Thử lại sau 5 phút.' }).userMessage).toBe('Thử lại sau 5 phút.');
  });
});
