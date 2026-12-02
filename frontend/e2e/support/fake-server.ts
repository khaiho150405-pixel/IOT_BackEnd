/**
 * Stand-in for backend/scripts/e2e-server.mjs while package NB is not merged (PLAN 3.5): same
 * routes the app uses today, a random port, fake credentials, a simulated ESP32. Delete this file
 * and global-setup's import of it once the real e2e-server is wired in.
 *
 * It speaks the existing /api/live protocol over a hand-rolled WebSocket (text frames only), so the
 * frontend package needs no extra dependency.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { Socket } from 'node:net';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const OWNER = { username: 'chu-e2e', password: 'mat-khau-e2e', displayName: 'Chủ nhà' };

const APP_ROOT = resolve(fileURLToPath(new URL('../../../backend/public/app', import.meta.url)));
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

interface Board {
  connected: boolean;
  ledEnabled: boolean;
  temperature: number;
  humidity: number;
  sampledAt: number;
  ackDelayMs: number;
}

interface LiveClientState { socket: Socket; kind: 'pending' | 'guest' | 'owner'; token?: string; last?: string }

export interface FakeServer {
  port: number;
  url: string;
  close(): Promise<void>;
}

function frame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  const head = length < 126 ? Buffer.from([0x80 | opcode, length])
    : Buffer.from([0x80 | opcode, 126, length >> 8, length & 255]);
  return Buffer.concat([head, payload]);
}

/** Reads the client's (masked) frames; returns decoded text messages and control opcodes. */
function* parseFrames(buffer: Buffer): Generator<{ opcode: number; data: Buffer; used: number }> {
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const opcode = buffer[offset]! & 0x0f;
    const masked = (buffer[offset + 1]! & 0x80) !== 0;
    let length = buffer[offset + 1]! & 0x7f;
    let cursor = offset + 2;
    if (length === 126) { if (buffer.length < cursor + 2) return; length = buffer.readUInt16BE(cursor); cursor += 2; }
    else if (length === 127) return; // never needed here
    const mask = masked ? buffer.subarray(cursor, cursor + 4) : null;
    if (masked) cursor += 4;
    if (buffer.length < cursor + length) return;
    const data = Buffer.from(buffer.subarray(cursor, cursor + length));
    if (mask) for (let i = 0; i < data.length; i++) data[i] = data[i]! ^ mask[i % 4]!;
    offset = cursor + length;
    yield { opcode, data, used: offset };
  }
}

export async function startFakeServer(): Promise<FakeServer> {
  const board: Board = { connected: true, ledEnabled: false, temperature: 27.4, humidity: 61, sampledAt: Date.now(), ackDelayMs: 150 };
  const accessTokens = new Map<string, number>();
  const refreshTokens = new Set<string>();
  let refreshCount = 0;
  const clients = new Set<LiveClientState>();

  const view = (owner: boolean) => ({
    id: owner ? 'esp32-s3-e2e' : 'a1b2c3d4e5f6',
    name: 'Phòng khách',
    connected: board.connected,
    ledEnabled: board.connected ? board.ledEnabled : undefined,
    sensor: { temperature: board.temperature, humidity: board.humidity, receivedAt: new Date(board.sampledAt).toISOString(), stale: !board.connected },
    alerts: [],
    canControl: owner,
    canChat: owner,
    ...(owner ? { rssiDbm: -58, uptimeMs: 3_600_000, resetReason: 'power-on', roomId: null, busy: false } : {}),
  });

  const issue = () => {
    const accessToken = `a-${randomBytes(12).toString('hex')}`;
    const refreshToken = `r-${randomBytes(12).toString('hex')}`;
    accessTokens.set(accessToken, Date.now() + 15 * 60_000);
    refreshTokens.add(refreshToken);
    return {
      accessToken, refreshToken, expiresIn: 900,
      user: { id: 'u-owner', username: OWNER.username, displayName: OWNER.displayName, role: 'owner', expiresAt: null },
    };
  };
  const validToken = (token: string | undefined) => !!token && (accessTokens.get(token) ?? 0) > Date.now();
  const bearer = (req: IncomingMessage) => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const readBody = (req: IncomingMessage) => new Promise<Record<string, unknown>>(resolveBody => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk as Buffer));
    req.on('end', () => { try { resolveBody(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch { resolveBody({}); } });
  });
  const denied = (res: ServerResponse) => send(res, 401, { statusCode: 401, message: 'Phiên đăng nhập không hợp lệ.', code: 'UNAUTHENTICATED' });

  // The simulated board produces a sample every 2 s while connected, like the firmware.
  const sampler = setInterval(() => { if (board.connected) board.sampledAt = Date.now(); }, 2000);

  const handleApi = async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    const path = url.pathname;
    const method = req.method ?? 'GET';
    if (path === '/health') return send(res, 200, { status: 'ok' });
    if (path === '/api/auth/status') return send(res, 200, { setupRequired: false });
    if (path === '/api/auth/login' && method === 'POST') {
      const body = await readBody(req);
      if (body.username === OWNER.username && body.password === OWNER.password) return send(res, 200, issue());
      return send(res, 401, { statusCode: 401, message: 'Sai tên đăng nhập hoặc mật khẩu.' });
    }
    if (path === '/api/auth/refresh' && method === 'POST') {
      const body = await readBody(req);
      refreshCount++;
      if (typeof body.refreshToken !== 'string' || !refreshTokens.delete(body.refreshToken)) return denied(res);
      return send(res, 200, issue());
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      const body = await readBody(req);
      if (typeof body.refreshToken === 'string') refreshTokens.delete(body.refreshToken);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/public/devices') return send(res, 200, { devices: [view(false)] });
    if (path === '/api/devices') return validToken(bearer(req)) ? send(res, 200, { devices: [view(true)] }) : denied(res);
    const led = /^\/api\/devices\/([^/]+)\/led$/.exec(path);
    if (led && method === 'POST') {
      if (!validToken(bearer(req))) return denied(res);
      const body = await readBody(req);
      if (typeof body.enabled !== 'boolean') return send(res, 400, { statusCode: 400, message: 'enabled phải là true hoặc false.', code: 'VALIDATION' });
      if (!board.connected) return send(res, 404, { statusCode: 404, message: 'ESP32 đang offline.', code: 'DEVICE_OFFLINE' });
      await new Promise(done => setTimeout(done, board.ackDelayMs));
      board.ledEnabled = body.enabled;
      return send(res, 200, view(true));
    }
    // Test controls: only this fake has them.
    if (path === '/__sim/device' && method === 'POST') {
      const body = await readBody(req);
      if (typeof body.connected === 'boolean') { board.connected = body.connected; if (body.connected) board.sampledAt = Date.now(); }
      return send(res, 200, { ok: true });
    }
    if (path === '/__sim/reset' && method === 'POST') {
      Object.assign(board, { connected: true, ledEnabled: false, ackDelayMs: 150, sampledAt: Date.now() });
      accessTokens.clear(); refreshTokens.clear(); refreshCount = 0;
      return send(res, 200, { ok: true });
    }
    if (path === '/__sim/stats') return send(res, 200, { refreshCount, liveClients: clients.size });
    return send(res, 404, { statusCode: 404, message: 'Not Found' });
  };

  const serveStatic = (res: ServerResponse, pathname: string) => {
    const relative = normalize(decodeURIComponent(pathname.slice('/app/'.length))).replace(/^([/\\])+/, '');
    let file = join(APP_ROOT, relative);
    if (!file.startsWith(APP_ROOT)) { res.writeHead(403); return res.end(); }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      if (extname(relative)) { res.writeHead(404); return res.end(); }
      file = join(APP_ROOT, 'index.html'); // client-side routes fall back to the app shell
    }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(readFileSync(file));
  };

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
    if (url.pathname.startsWith('/app/')) return serveStatic(res, url.pathname);
    handleApi(req, res, url).catch(() => { if (!res.headersSent) send(res, 500, { statusCode: 500, message: 'error' }); });
  });

  // ---- /api/live ----
  const pushOne = (client: LiveClientState) => {
    if (client.kind === 'pending') return;
    if (client.kind === 'owner' && !validToken(client.token)) {
      client.kind = 'pending';
      client.socket.write(frame(1, Buffer.from(JSON.stringify({ type: 'auth_required' }))));
      return;
    }
    const devices = [view(client.kind === 'owner')];
    const signature = JSON.stringify(devices);
    if (signature === client.last) return;
    client.last = signature;
    client.socket.write(frame(1, Buffer.from(JSON.stringify({ type: 'devices', devices }))));
  };
  const pusher = setInterval(() => { for (const client of clients) pushOne(client); }, 500);

  server.on('upgrade', (req, socket: Socket) => {
    if (new URL(req.url ?? '/', 'http://localhost').pathname !== '/api/live') { socket.destroy(); return; }
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const client: LiveClientState = { socket, kind: 'pending' };
    clients.add(client);
    const reply = (message: unknown) => socket.write(frame(1, Buffer.from(JSON.stringify(message))));
    socket.on('data', chunk => {
      for (const { opcode, data } of parseFrames(chunk as Buffer)) {
        if (opcode === 8) { socket.end(frame(8, Buffer.alloc(0))); return; }
        if (opcode === 9) { socket.write(frame(10, data)); continue; }
        if (opcode !== 1) continue;
        let message: { type?: string; token?: string };
        try { message = JSON.parse(data.toString()); } catch { continue; }
        if (message.type === 'guest') {
          client.kind = 'guest'; client.token = undefined; client.last = undefined;
          reply({ type: 'ready', user: null }); pushOne(client);
        } else if (message.type === 'auth') {
          if (!validToken(message.token)) {
            reply({ type: 'auth_failed' });
            const code = Buffer.alloc(2); code.writeUInt16BE(4401);
            socket.end(frame(8, code));
            return;
          }
          client.kind = 'owner'; client.token = message.token; client.last = undefined;
          reply({ type: 'ready', user: { username: OWNER.username } }); pushOne(client);
        }
      }
    });
    const drop = () => { clients.delete(client); };
    socket.on('close', drop);
    socket.on('error', () => { drop(); socket.destroy(); });
  });

  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>(done => {
      clearInterval(sampler); clearInterval(pusher);
      for (const client of clients) client.socket.destroy();
      server.close(() => done());
      server.closeAllConnections();
    }),
  };
}
