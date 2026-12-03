import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { BadRequestException, Controller, Get, HttpException, Module, NotFoundException } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { dependencyUnavailable, deviceError, ERROR_STATUS, errorBody, WebError, WebExceptionFilter } from '../../src/web/errors';
import { boot, call } from './helpers';

test('error bodies keep { statusCode, message } of the legacy pages and add a stable code', () => {
  assert.deepEqual(errorBody(new WebError('VERSION_CONFLICT', 'Đã có bản mới hơn.')),
    { status: 409, body: { statusCode: 409, message: 'Đã có bản mới hơn.', code: 'VERSION_CONFLICT' } });
  assert.deepEqual(errorBody(dependencyUnavailable('ollama', 'Ollama không trả lời.')).body,
    { statusCode: 503, message: 'Ollama không trả lời.', code: 'DEPENDENCY_UNAVAILABLE', dependency: 'ollama' });
  assert.equal(errorBody(new BadRequestException('sai')).body.code, 'VALIDATION');
  assert.equal(errorBody(new BadRequestException('sai')).body.message, 'sai');
  assert.equal(errorBody(new HttpException({ statusCode: 429, message: 'chậm lại' }, 429)).body.code, 'RATE_LIMITED');
  assert.equal(errorBody(new HttpException('plain', 418)).body.code, 'HTTP_418');
  assert.deepEqual(errorBody(new Error('secret detail')), { status: 500, body: { statusCode: 500, message: 'Internal server error', code: 'INTERNAL' } });
  for (const [code, status] of Object.entries({ ACK_TIMEOUT: 504, DEPENDENCY_UNAVAILABLE: 503, VERSION_CONFLICT: 409,
    REQUEST_IN_PROGRESS: 409, VALIDATION: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, RATE_LIMITED: 429,
    DEVICE_OFFLINE: 404, DEVICE_BUSY: 409, TURN_FAILED: 502 })) assert.equal(ERROR_STATUS[code as keyof typeof ERROR_STATUS], status, code);
});

test('gateway errors keep their legacy status codes and gain codes', () => {
  const code = (message: string) => { try { deviceError(new Error(message), 'bận'); } catch (error) { return errorBody(error).body; } };
  assert.deepEqual(code('DEVICE_OFFLINE'), { statusCode: 404, message: 'ESP32 đang ngoại tuyến.', code: 'DEVICE_OFFLINE' });
  assert.deepEqual(code('DEVICE_BUSY'), { statusCode: 409, message: 'bận', code: 'DEVICE_BUSY' });
  assert.equal(code('TURN_FAILED')!.statusCode, 502);
  assert.equal(code('LED acknowledgement timed out')!.code, 'ACK_TIMEOUT');
  assert.throws(() => deviceError(new Error('other'), 'x'), /other/);
});

@Controller()
class FailingController {
  @Get('gone') gone() { throw new NotFoundException('Không có.'); }
  @Get('crash') crash() { throw new Error('token=abc must not leak'); }
}
@Module({ controllers: [FailingController], providers: [{ provide: APP_FILTER, useClass: WebExceptionFilter }] })
class FilterModule {}

test('the global filter answers every error with code, and hides unknown errors', async t => {
  const { url } = await boot(t, FilterModule);
  assert.deepEqual((await call(`${url}/gone`)).body, { statusCode: 404, message: 'Không có.', error: 'Not Found', code: 'NOT_FOUND' });
  const crash = await call(`${url}/crash`);
  assert.equal(crash.status, 500);
  assert.deepEqual(crash.body, { statusCode: 500, message: 'Internal server error', code: 'INTERNAL' });
  assert.equal((await call(`${url}/no-such-route`)).body.code, 'NOT_FOUND');
});
