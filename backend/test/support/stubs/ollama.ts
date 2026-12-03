import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

/**
 * Fake Ollama for tests (no model, a few MB of RAM). POST /api/chat answers the backend's
 * intent prompt with fixed decisions; GET /api/tags lists the model.
 *   "bật đèn" → led_on · "tắt đèn" → led_off · "mấy giờ rồi" → chat with the time
 *   "phát nhạc <bài>" → music_play with the track named in the room state · "dừng nhạc" → music_stop
 *   anything else → chat.
 * Control: stub.configure({ delayMs, fail, down }) or POST /__stub/config with the same JSON.
 * `down` closes connections without answering (like Ollama stopped); `fail` answers HTTP 500.
 */
export interface StubConfig { delayMs: number; fail: boolean; down: boolean }
export interface OllamaStub {
  url: string;
  calls: { input: string; intent: string }[];
  configure(change: Partial<StubConfig>): StubConfig;
  close(): Promise<void>;
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

export function decide(input: string, roomState = '') {
  const text = fold(input);
  if (/\bbat den\b/.test(text)) return { intent: 'led_on', reply: 'Em đã bật đèn, đại ca.', trackId: '' };
  if (/\btat den\b/.test(text)) return { intent: 'led_off', reply: 'Em đã tắt đèn, đại ca.', trackId: '' };
  if (/\b(dung|tat) nhac\b/.test(text)) return { intent: 'music_stop', reply: 'Em dừng nhạc rồi đại ca.', trackId: '' };
  if (/\bphat nhac\b|\bmo nhac\b/.test(text)) {
    const tracks = [...roomState.matchAll(/([a-zA-Z0-9_-]+): ([^;.]+)/g)].map(m => ({ id: m[1], title: m[2].trim() }));
    const wanted = text.replace(/.*\b(phat|mo) nhac\b/, '').trim();
    const track = tracks.find(t => wanted && fold(t.title).includes(wanted)) ?? tracks[0];
    return track ? { intent: 'music_play', reply: `Em mở bài ${track.title} cho đại ca nghe nhé.`, trackId: track.id } :
      { intent: 'chat', reply: 'Dạ thư viện nhạc đang trống ạ.', trackId: '' };
  }
  if (/\bmay gio\b/.test(text)) {
    const time = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
    return { intent: 'chat', reply: `Dạ bây giờ là ${time} đại ca ạ.`, trackId: '' };
  }
  return { intent: 'chat', reply: 'Dạ em nghe rồi đại ca.', trackId: '' };
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

export async function startOllamaStub(options: { port?: number; model?: string } = {}): Promise<OllamaStub> {
  const config: StubConfig = { delayMs: 0, fail: false, down: false };
  const calls: OllamaStub['calls'] = [];
  const model = options.model ?? 'qwen2.5:3b';
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://stub');
    if (url.pathname === '/__stub/config' && req.method === 'POST') { Object.assign(config, await readJson(req)); json(res, 200, config); return; }
    if (config.down) { req.socket.destroy(); return; }
    if (config.delayMs) await new Promise(resolve => setTimeout(resolve, config.delayMs));
    if (config.fail) { json(res, 500, { error: 'stub failure' }); return; }
    if (url.pathname === '/api/tags') { json(res, 200, { models: [{ name: model, model }] }); return; }
    if (url.pathname === '/api/version') { json(res, 200, { version: 'stub' }); return; }
    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const body = await readJson(req);
      const last = [...(body.messages ?? [])].reverse().find((m: any) => m.role === 'user')?.content ?? '';
      const input = /NGƯỜI DÙNG NÓI: "([\s\S]*)"\s*$/.exec(last)?.[1] ?? last;
      const roomState = /thư viện nhạc: ([^\n]*)/.exec(last)?.[1] ?? '';
      const decision = decide(input, roomState);
      calls.push({ input, intent: decision.intent });
      json(res, 200, { model, created_at: new Date().toISOString(), done: true,
        message: { role: 'assistant', content: JSON.stringify(decision) } });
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
