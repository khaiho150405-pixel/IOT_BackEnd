import 'reflect-metadata';
import { INestApplication, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AddressInfo } from 'node:net';
import { request as httpRequest } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { PUBLIC_ROUTE } from '../../src/web/security/security';

/**
 * The real AppModule of src/main.ts, captured without starting the server: NestFactory.create is
 * swapped for one call so main() hands over its module and stops. Environment: in-memory
 * database, no .env, no Ollama/voice bridge/MQTT/HTTPS/mDNS (closed local ports).
 */
export const TEST_DEVICE_TOKEN = 'security-test-device-token-0123456789';

let captured: Promise<any> | undefined;

export function appModule(): Promise<any> {
  captured ??= (async () => {
    Object.assign(process.env, {
      DOTENV_CONFIG_PATH: join(tmpdir(), 'aiot-security-none.env'), AUTH_DB_FILE: ':memory:', AI_PROVIDER: 'ollama',
      OLLAMA_URL: 'http://127.0.0.1:9', LOCAL_VOICE_BRIDGE_URL: 'http://127.0.0.1:9',
      LOCALAPPDATA: mkdtempSync(join(tmpdir(), 'aiot-sec-')), DEVICE_TOKEN: TEST_DEVICE_TOKEN,
      MQTT_ENABLED: 'false', MDNS_ENABLED: 'false', HTTPS_ENABLED: 'false', HA_DISCOVERY: 'false',
    });
    for (const key of ['DATABASE_URL', 'OWNER_USERNAME', 'OWNER_PASSWORD', 'AUTH_JWT_SECRET', 'GEMINI_API_KEY', 'AIOT_E2E', 'WEB_APP_ROOT'])
      delete process.env[key];
    const factory = NestFactory as any;
    const original = factory.create;
    let module: any;
    factory.create = async (m: any) => { module = m; throw new Error('captured by the security tests'); };
    const error = console.error;
    console.error = () => undefined;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../../src/main');
      for (let i = 0; !module && i < 500; i++) await sleep(10);
      await sleep(20); // main().catch runs after the rejection
    } finally {
      factory.create = original;
      console.error = error;
      process.exitCode = 0;
    }
    if (!module) throw new Error('AppModule was not captured');
    return module;
  })();
  return captured;
}

/** Starts the full app on a random port (REST + /api/live + /aiot attached like main()). */
export async function startApp(t: { after(fn: () => unknown): void }) {
  const module = await appModule();
  const app: INestApplication = await NestFactory.create(module, { logger: false });
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  app.use(require('cookie-parser')());
  await app.init();
  const { AiotGateway } = await import('../../src/aiot/aiot.gateway');
  const { LiveHub } = await import('../../src/network/live');
  app.get(AiotGateway).attach(app.getHttpServer());
  app.get(LiveHub).attach(app.getHttpServer());
  await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const port = (app.getHttpServer().address() as AddressInfo).port;
  return { app, port, url: `http://127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` };
}

export const OWNER = { username: 'chu-bm', password: 'owner-pass-123' };
export const ACCOUNT = { username: 'ban-bm', password: 'account-pass-123' };

/** Owner, a second account and an offline device "desk"; tokens from the token API. */
export async function personas(app: INestApplication) {
  const { AuthService } = await import('../../src/auth/auth.service');
  const auth = app.get(AuthService);
  await auth.setup(OWNER);
  const owner = await auth.login(OWNER.username, OWNER.password);
  const ownerUser = (await auth.authenticate(owner.accessToken))!;
  await auth.createUser(ownerUser, { ...ACCOUNT, displayName: 'Bạn' });
  const account = await auth.login(ACCOUNT.username, ACCOUNT.password);
  await auth.touchDevice('desk');
  return { auth, owner, account };
}

export async function request(url: string, init: { method?: string; token?: string; origin?: string | null; body?: unknown;
  headers?: Record<string, string>; cookie?: string } = {}) {
  const headers: Record<string, string> = { ...init.headers };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.origin) headers.Origin = init.origin;
  if (init.cookie) headers.Cookie = init.cookie;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  // node:http rather than fetch: tests must be able to set Host (tunnel) and see every Set-Cookie.
  const { status, rawHeaders, text } = await new Promise<{ status: number; rawHeaders: Record<string, string | string[] | undefined>; text: string }>((resolve, reject) => {
    const req = httpRequest(url, { method: init.method ?? 'GET', headers }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode!, rawHeaders: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(init.body !== undefined ? JSON.stringify(init.body) : undefined);
  });
  const response = new Headers();
  for (const [name, value] of Object.entries(rawHeaders)) for (const v of [value ?? []].flat()) response.append(name, v);
  let body: any = text;
  try { body = text ? JSON.parse(text) : undefined; } catch { /* not JSON */ }
  return { status, headers: response, body, text };
}

export interface RouteInfo { method: string; path: string; controller: string; handler: string; access: string }

const METHODS: Record<number, string> = { [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PUT]: 'PUT',
  [RequestMethod.DELETE]: 'DELETE', [RequestMethod.PATCH]: 'PATCH', [RequestMethod.ALL]: 'ALL', [RequestMethod.OPTIONS]: 'OPTIONS', [RequestMethod.HEAD]: 'HEAD' };

const join2 = (base: string, path: string) => `/${[base, path].map(p => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/')}`;

/** Every route of a module tree (with aliases), read from Nest metadata; access = @Require / @Public / 'none'. */
export function listRoutes(root: any): RouteInfo[] {
  const seen = new Set<any>();
  const routes: RouteInfo[] = [];
  const visit = (module: any) => {
    if (!module || seen.has(module)) return;
    seen.add(module);
    for (const imported of Reflect.getMetadata(MODULE_METADATA.IMPORTS, module) ?? []) visit(imported);
    for (const controller of Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, module) ?? []) {
      const bases = [Reflect.getMetadata(PATH_METADATA, controller) ?? ''].flat();
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = controller.prototype[name];
        if (name === 'constructor' || typeof handler !== 'function' || Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;
        const method = METHODS[Reflect.getMetadata(METHOD_METADATA, handler)];
        const paths = [Reflect.getMetadata(PATH_METADATA, handler) ?? ''].flat();
        const require = Reflect.getMetadata('aiot:require', handler) ?? Reflect.getMetadata('aiot:require', controller);
        const isPublic = Reflect.getMetadata(PUBLIC_ROUTE, handler) ?? Reflect.getMetadata(PUBLIC_ROUTE, controller);
        const access = require ? require.action : isPublic ? 'public' : 'none';
        for (const base of bases) for (const path of paths)
          routes.push({ method, path: join2(base, path), controller: controller.name, handler: name, access });
      }
    }
  };
  visit(root);
  return routes;
}
