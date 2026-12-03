import 'reflect-metadata';
import 'dotenv/config';
import {
  BadRequestException, Controller, Get, Inject, Module, NotFoundException, Param, Post, Body, Query, Req, Res,
} from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AuthController } from './auth/auth.controller';
import { AuthGuard, Require, clientIp, clientSource, currentUser, isPrivateClient } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { AiotGateway } from './aiot/aiot.gateway';
import { AiotMqttService } from './aiot/mqtt.service';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer as createHttpsServer, Server as HttpsServer } from 'node:https';
import { DevicesService } from './aiot/devices.service';
import { HISTORY_RANGES, HistoryRange, SensorMonitor } from './aiot/sensor-monitor';
import { LiveHub } from './network/live';
import { ensureTls } from './network/tls';
import { MdnsHandle, startMdns } from './network/mdns';
import { MANIFEST, SERVICE_WORKER, appBuildId, appIcon, appServiceWorker } from './network/pwa';
import { CoreServicesModule } from './web/core-services.module';
import { webModules } from './web/index';
import { DeviceControlService } from './web/device-control/device-control.service';
import type { ControlContext } from './web/device-control/device-control.service';
import { Idempotent } from './web/db/idempotency';
import { network, publicDir, redirectToHttps, webAppRoot } from './web/app-shell/app-shell';
import { Public } from './web/security/security';

const PAGE_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

/** Read once: WEB_APP_ROOT=app sends /, /dashboard and /mobile to the new app (one restart to switch back). */
const APP_ROOT = webAppRoot();

async function sendPage(response: any, file: string, req?: any) {
  if (req && redirectToHttps(req, response)) return;
  const html = await readFile(join(publicDir(), file), 'utf8');
  response.setHeader('Content-Security-Policy', PAGE_CSP);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.type('html').send(html);
}

/** Legacy page or, with WEB_APP_ROOT=app, the new app. */
function sendRootPage(response: any, file: string, req: any) {
  if (APP_ROOT === 'app') {
    if (!redirectToHttps(req, response)) response.redirect(302, '/app/');
    return;
  }
  return sendPage(response, file, req);
}

/** Who is calling and with which Idempotency-Key, for the audit trail written by DeviceControlService. */
function controlContext(req: any): ControlContext {
  const key = req.headers?.['idempotency-key'];
  return { actor: { user: currentUser(req), source: clientSource(req), ip: clientIp(req) }, requestId: typeof key === 'string' ? key : undefined };
}

@Controller()
class HealthController {
  constructor(@Inject(AiotGateway) private readonly gateway: AiotGateway,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(DevicesService) private readonly devicesView: DevicesService,
    @Inject(SensorMonitor) private readonly monitor: SensorMonitor,
    @Inject(DeviceControlService) private readonly control: DeviceControlService) {}

  @Get('health') @Public() health() {
    return {
      status: 'ok',
      protocol: 'aiot-pcm16-v2',
      mqtt: {
        enabled: process.env.MQTT_ENABLED !== 'false',
        port: Number(process.env.MQTT_PORT || 1883),
      },
    };
  }

  // Pages are public; every API they call requires a signed-in account.
  @Get() @Public() root(@Req() req: any, @Res() response: any) {
    if (!redirectToHttps(req, response)) response.redirect(302, APP_ROOT === 'app' ? '/app/' : '/dashboard');
  }
  @Get('dashboard') @Public() dashboard(@Req() req: any, @Res() response: any) { return sendRootPage(response, 'dashboard.html', req); }
  @Get('mobile') @Public() mobile(@Req() req: any, @Res() response: any) { return sendRootPage(response, 'mobile.html', req); }
  /** Certificate install guide; stays reachable over plain HTTP on purpose. */
  @Get('trust') @Public() trust(@Res() response: any) { return sendPage(response, 'trust.html'); }

  @Get('ca.crt')
  @Public()
  caCertificate(@Res() response: any) {
    if (!network.tls) throw new NotFoundException('HTTPS đang tắt.');
    response.setHeader('Content-Type', 'application/x-x509-ca-cert');
    response.setHeader('Content-Disposition', 'attachment; filename="aiot-smart-room-ca.crt"');
    response.send(network.tls.caCert);
  }

  /**
   * Addresses for the /trust page. The laptop's LAN addresses are only told to clients on the
   * same private network; through a tunnel or from the Internet the list stays empty.
   */
  @Get('api/network')
  @Public()
  networkInfo(@Req() req: any) {
    const local = isPrivateClient(req);
    return { https: !!network.tls, httpsPort: network.httpsPort, mdnsName: local ? network.mdnsName ?? null : null,
      ips: local ? network.tls?.ips.filter(ip => ip !== '127.0.0.1') ?? [] : [] };
  }

  @Get('manifest.webmanifest')
  @Public()
  manifest(@Res() response: any) {
    response.type('application/manifest+json').send(JSON.stringify(MANIFEST));
  }

  /** With WEB_APP_ROOT=app the new app's worker (one cache per build); otherwise the legacy one. */
  @Get('sw.js')
  @Public()
  serviceWorker(@Res() response: any) {
    response.setHeader('Cache-Control', 'no-cache');
    response.type('application/javascript').send(APP_ROOT === 'app' ? appServiceWorker(appBuildId(join(publicDir(), 'app'))) : SERVICE_WORKER);
  }

  @Get('icons/:file')
  @Public()
  icon(@Param('file') file: string, @Res() response: any) {
    const match = /^(icon|maskable|apple-touch)-(\d+)\.png$/.exec(file);
    const size = match ? Number(match[2]) : 0;
    if (!match || ![180, 192, 512].includes(size)) throw new NotFoundException();
    response.setHeader('Cache-Control', 'public, max-age=86400');
    response.type('png').send(appIcon(size, match[1] === 'maskable'));
  }

  @Get('api/mobile/info')
  @Require('authenticated')
  async mobileInfo(@Req() req: any) {
    const host = req.headers.host ? req.headers.host.split(':')[0] : '127.0.0.1';
    return {
      user: currentUser(req),
      broker: {
        host,
        port: Number(process.env.MQTT_PORT || 1883),
        // MQTT clients sign in with the same username/password and only see their devices.
        topics: {
          deviceCommand: 'aiot/device/<MAC>/command',
          deviceLedSet: 'aiot/device/<MAC>/led/set',
          deviceSensor: 'aiot/device/<MAC>/sensor',
          deviceState: 'aiot/device/<MAC>/state',
          deviceChat: 'aiot/device/<MAC>/chat',
        },
      },
      devices: await this.devicesView.visibleDevices(currentUser(req)),
    };
  }

  /** Visitors without an account: only temperature, humidity and LED state (read-only). */
  @Get('api/public/devices')
  @Public()
  async publicDevices() {
    return { devices: await this.devicesView.publicDevices() };
  }

  /** Live devices the user may see, with names/rooms and what the user may do on each. */
  @Get(['api/devices', 'api/dashboard/devices', 'api/mobile/devices'])
  @Require('authenticated')
  async devices(@Req() req: any) {
    return { devices: await this.devicesView.visibleDevices(currentUser(req)) };
  }

  /** LED on/off: waits for the board's ACK (504 ACK_TIMEOUT). The Idempotency-Key header is optional here (old pages). */
  @Post(['api/devices/:deviceId/led', 'api/dashboard/devices/:deviceId/led', 'api/mobile/devices/:deviceId/led'])
  @Require('device:control', 'deviceId')
  @Idempotent()
  async setLed(@Req() req: any, @Param('deviceId') deviceId: string, @Body() body: any) {
    if (typeof body?.enabled !== 'boolean') throw new BadRequestException('enabled phải là true hoặc false.');
    return this.control.setLed(deviceId, body.enabled, controlContext(req));
  }

  /** Sensor history (averages with min/max per bucket) and the alert limits to draw on the chart. */
  @Get(['api/devices/:deviceId/history', 'api/mobile/devices/:deviceId/history'])
  @Require('device:view', 'deviceId')
  async sensorHistory(@Param('deviceId') deviceId: string, @Query('range') range?: string) {
    const key = (range || '24h') as HistoryRange;
    if (!Object.hasOwn(HISTORY_RANGES, key)) throw new BadRequestException(`range phải là một trong: ${Object.keys(HISTORY_RANGES).join(', ')}.`);
    return { ...(await this.monitor.history(deviceId, key)), settings: this.monitor.getSettings() };
  }

  @Get('api/alerts/settings')
  @Require('authenticated')
  alertSettings() { return { settings: this.monitor.getSettings() }; }

  @Post('api/alerts/settings')
  @Require('device:manage')
  updateAlertSettings(@Req() req: any, @Body() body: any) {
    try {
      const settings = this.monitor.updateSettings(body);
      void this.auth.audit({ user: currentUser(req), source: clientSource(req), action: 'alert:settings', ip: clientIp(req),
        detail: `${settings.enabled ? 'bật' : 'tắt'} · nhiệt độ ${settings.temperatureLow}–${settings.temperatureHigh} °C · độ ẩm ${settings.humidityLow}–${settings.humidityHigh} % · giữ ${settings.holdSeconds} s` });
      return { settings };
    } catch (error) { throw new BadRequestException((error as Error).message); }
  }

  @Post(['api/devices/:deviceId/text', 'api/dashboard/devices/:deviceId/text', 'api/mobile/devices/:deviceId/text'])
  @Require('device:chat', 'deviceId')
  @Idempotent()
  async submitText(@Req() req: any, @Param('deviceId') deviceId: string, @Body() body: any) {
    if (typeof body?.text !== 'string' || !body.text.trim() || [...body.text].length > 400)
      throw new BadRequestException('Nhập câu dài tối đa 400 ký tự.');
    return this.control.submitText(deviceId, body.text, controlContext(req));
  }
}
@Module({
  imports: [CoreServicesModule, ...webModules()],
  controllers: [HealthController, AuthController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
class AppModule {}

async function main() {
  const provider = (process.env.AI_PROVIDER || 'ollama').toLowerCase();
  if (!['gemini', 'ollama'].includes(provider)) throw new Error('AI_PROVIDER must be gemini or ollama.');
  if (provider === 'gemini' && (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY.startsWith('YOUR_')))
    throw new Error('Set GEMINI_API_KEY in backend/.env or choose AI_PROVIDER=ollama.');
  // OLLAMA_URL defaults to localhost; LOCALAPPDATA locates the local speech Python environment/models.
  if (provider === 'ollama' && !process.env.LOCALAPPDATA)
    throw new Error('LOCALAPPDATA is required to locate the local voice models.');
  if (!process.env.DEVICE_TOKEN || process.env.DEVICE_TOKEN.length < 24 || process.env.DEVICE_TOKEN.startsWith('CHANGE_ME'))
    throw new Error('Set a random DEVICE_TOKEN (24+ characters) in backend/.env and include/config.h');
  for (const [key, min, max] of [['VAD_RMS', 1, 20000], ['VAD_SILENCE_MS', 300, 3000], ['VAD_MAX_MS', 2000, 20000], ['PORT', 1, 65535]] as const) {
    if (process.env[key] && (!Number.isFinite(Number(process.env[key])) || Number(process.env[key]) < min || Number(process.env[key]) > max)) throw new Error(`Invalid ${key}`);
  }
  const app = await NestFactory.create(AppModule);
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  // Cookies are only read by the web session endpoints (package BM).
  app.use(cookieParser());
  app.enableShutdownHooks();
  await app.init();
  app.get(AiotGateway).attach(app.getHttpServer());
  app.get(LiveHub).attach(app.getHttpServer());
  app.get(AiotMqttService).attachWebSocket(app.getHttpServer());
  const port = Number(process.env.PORT || 3100);
  const host = process.env.HOST || '0.0.0.0';
  await app.listen(port, host);
  console.log(`[AIoT] Server is listening at http://${host}:${port} (WEB_APP_ROOT=${APP_ROOT})`);

  // Local HTTPS for browsers/phones (the ESP32 keeps using plain ws:// on PORT).
  let httpsServer: HttpsServer | undefined;
  let mdns: MdnsHandle | undefined;
  const mdnsLabel = (process.env.MDNS_NAME || 'aiot').trim();
  if (process.env.HTTPS_ENABLED !== 'false') {
    network.httpsPort = Number(process.env.HTTPS_PORT || 3443);
    network.tls = ensureTls(process.env.TLS_DIR || join(process.cwd(), 'data', 'tls'), mdnsLabel);
    httpsServer = createHttpsServer({ key: network.tls.key, cert: network.tls.cert }, app.getHttpAdapter().getInstance());
    app.get(LiveHub).attach(httpsServer);
    app.get(AiotMqttService).attachWebSocket(httpsServer);
    await new Promise<void>((resolve, reject) => {
      httpsServer!.once('error', reject);
      httpsServer!.listen(network.httpsPort, host, () => resolve());
    });
    console.log(`[AIoT] HTTPS for browsers at https://${mdnsLabel}.local:${network.httpsPort} (install the CA from /trust)`);
  }
  if (process.env.MDNS_ENABLED !== 'false') {
    mdns = startMdns(mdnsLabel);
    if (mdns) network.mdnsName = mdns.name;
  }
  app.getHttpServer().once('close', () => { httpsServer?.close(); mdns?.stop(); });
}
main().catch(error => { console.error(error?.stack || error?.message || error); process.exitCode = 1; });
