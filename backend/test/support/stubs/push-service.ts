import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Fake Web Push service (RFC 8030) on 127.0.0.1 for tests (the backend accepts it only with AIOT_E2E=1
 * or a test resolver). It records every request and can play a browser: subscriber() makes a key pair
 * like PushManager.subscribe() and decrypts what the backend sent (RFC 8291, aes128gcm).
 */
export interface PushRecord { path: string; headers: IncomingHttpHeaders; body: Buffer }
export interface PushStubConfig {
  /** Status answered to deliveries (201 = accepted, 404/410 = subscription gone, 301 = redirect). */
  status: number;
  /** Location sent with a 3xx. */
  location?: string;
}
export interface Subscriber {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** The JSON a browser posts (PushSubscription.toJSON()). */
  json(): { endpoint: string; expirationTime: null; keys: { p256dh: string; auth: string } };
  /** Decrypts an aes128gcm body sent to this subscriber (throws if it is not valid RFC 8291). */
  decrypt(body: Buffer): string;
}
export interface PushServiceStub {
  url: string;
  requests: PushRecord[];
  configure(change: Partial<PushStubConfig>): PushStubConfig;
  subscriber(name?: string): Subscriber;
  close(): Promise<void>;
}

/** RFC 8291 section 3.4 + RFC 8188: one record, last-record padding delimiter 0x02. */
export function decryptAes128gcm(body: Buffer, uaPrivate: Buffer, uaPublic: Buffer, authSecret: Buffer): string {
  const salt = body.subarray(0, 16);
  const idLength = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idLength);
  const cipherText = body.subarray(21 + idLength);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(cipherText.subarray(cipherText.length - 16));
  const plain = Buffer.concat([decipher.update(cipherText.subarray(0, cipherText.length - 16)), decipher.final()]);
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  if (plain[end] !== 2) throw new Error('missing last-record padding delimiter');
  return plain.subarray(0, end).toString('utf8');
}

export async function startPushServiceStub(port = 0): Promise<PushServiceStub> {
  const config: PushStubConfig = { status: 201 };
  const requests: PushRecord[] = [];
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const path = new URL(req.url ?? '/', 'http://stub').pathname;
    if (path === '/__stub/requests') { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(requests.map(r => ({ path: r.path, headers: r.headers, body: r.body.toString('base64') })))); return; }
    requests.push({ path, headers: req.headers, body: Buffer.concat(chunks) });
    res.writeHead(config.status, config.location ? { Location: config.location } : {}).end();
  });
  server.listen(port, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', () => resolve()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url, requests,
    configure(change) { Object.assign(config, change); return { ...config }; },
    subscriber(name = randomBytes(8).toString('hex')) {
      const ecdh = createECDH('prime256v1');
      const uaPublic = ecdh.generateKeys();
      const uaPrivate = ecdh.getPrivateKey();
      const auth = randomBytes(16);
      const keys = { p256dh: uaPublic.toString('base64url'), auth: auth.toString('base64url') };
      const endpoint = `${url}/push/${name}`;
      return { endpoint, keys, json: () => ({ endpoint, expirationTime: null, keys }), decrypt: body => decryptAes128gcm(body, uaPrivate, uaPublic, auth) };
    },
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
