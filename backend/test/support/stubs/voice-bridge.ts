import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

/**
 * Fake local voice bridge (scripts/local-voice-bridge.py) so the backend never starts
 * PhoWhisper: GET /health reports the configured ASR engine, POST /transcribe returns a fixed
 * transcript, POST /synthesize returns short silent PCM16 (16 kHz) marked as the edge voice.
 * Control: stub.configure({ transcript, delayMs, fail, down }) or POST /__stub/config.
 */
export interface BridgeConfig { transcript: string; delayMs: number; fail: boolean; down: boolean }
export interface BridgeStub {
  url: string;
  calls: { path: string }[];
  configure(change: Partial<BridgeConfig>): BridgeConfig;
  close(): Promise<void>;
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

export async function startVoiceBridgeStub(options: { port?: number; asr?: string } = {}): Promise<BridgeStub> {
  const config: BridgeConfig = { transcript: 'trợ lý ơi bật đèn', delayMs: 0, fail: false, down: false };
  const calls: BridgeStub['calls'] = [];
  const asr = options.asr ?? process.env.LOCAL_ASR_ENGINE ?? 'vosk';
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://stub');
    if (url.pathname === '/__stub/config' && req.method === 'POST') {
      Object.assign(config, JSON.parse((await readBody(req)).toString('utf8') || '{}'));
      json(res, 200, config); return;
    }
    if (config.down) { req.socket.destroy(); return; }
    await readBody(req);
    calls.push({ path: url.pathname });
    if (config.delayMs) await new Promise(resolve => setTimeout(resolve, config.delayMs));
    if (config.fail) { json(res, 500, { error: 'stub failure' }); return; }
    if (url.pathname === '/health') { json(res, 200, { status: 'ok', asr, stub: true }); return; }
    if (url.pathname === '/transcribe' && req.method === 'POST') { json(res, 200, { text: config.transcript, confidence: 0.95, language: 'vi' }); return; }
    if (url.pathname === '/synthesize' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'x-tts-engine': 'edge' }).end(Buffer.alloc(6400));
      return;
    }
    json(res, 404, { error: 'not found' });
  });
  server.listen(options.port ?? 0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', () => resolve()));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    configure(change) { Object.assign(config, change); return { ...config }; },
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
