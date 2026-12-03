#!/usr/bin/env node
/**
 * npm run demo — the web app without the ESP32 board, Ollama or PhoWhisper: the real backend with
 * a simulated board and fake AI services (backend/scripts/demo-server.mjs), sample data, its own
 * folder backend/.demo/ and its own ports (HTTP 3200, HTTPS 3543). Builds the web app first when
 * backend/public/app is missing or older than the sources. Stop with Ctrl+C.
 *
 * Options: --port <HTTP> · --https-port <HTTPS> · --host <address> (default 0.0.0.0, LAN too)
 *   --reset (sample data from scratch) · --no-build · --log (backend log in this window)
 *   --data-dir <folder named .demo> (tests)
 * Prints `AIOT_DEMO_READY {json}` once it is ready (frontend/e2e/demo.spec.ts waits for it).
 */
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildIfStale } from './build-if-stale.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const flag = name => args.includes(`--${name}`);

function fail(message) {
  console.error(`\n[demo] ${message}\n`);
  process.exit(1);
}

const [major] = process.versions.node.split('.').map(Number);
if (major < 22) fail(`Cần Node.js 22 trở lên (máy này: ${process.versions.node}). Cài bản LTS ở https://nodejs.org rồi chạy lại.`);
for (const dir of ['backend', 'frontend'])
  if (!existsSync(join(ROOT, dir, 'node_modules'))) fail(`Chưa cài thư viện cho ${dir}/. Chạy: npm install --prefix ${dir}   (làm cho cả backend và frontend)`);

if (!flag('no-build') && !buildIfStale({ parts: ['frontend'], log: line => console.log(line) }))
  fail('Không build được web app (xem lỗi ở trên).');

const { startDemo, DemoError } = await import(pathToFileURL(join(ROOT, 'backend', 'scripts', 'demo-server.mjs')).href);

function lanAddresses() {
  return Object.values(networkInterfaces()).flat()
    .filter(a => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => a.address);
}

console.log('[demo] Đang khởi động backend demo (thiết bị giả lập, AI giả)... lần đầu mất khoảng 10-60 giây.');
let demo;
try {
  demo = await startDemo({
    port: option('port'), httpsPort: option('https-port'), host: option('host'), dataDir: option('data-dir'),
    reset: flag('reset'), log: flag('log'),
  });
} catch (error) {
  fail(error instanceof DemoError ? error.message : `Demo không khởi động được: ${error.message}`);
}

const host = option('host') ?? '0.0.0.0';
const lan = host === '0.0.0.0' ? lanAddresses() : [];
console.log(`
==============================================================
  AIoT Smart Room - CHẾ ĐỘ DEMO (thiết bị giả lập, dữ liệu mẫu)
==============================================================
  Mở trên máy này:  https://localhost:${demo.httpsPort}/app/
                    (trình duyệt báo chứng chỉ chưa tin cậy: chọn Nâng cao → Tiếp tục;
                     hoặc mở http://localhost:${demo.port}/app/ không cần chứng chỉ)
${lan.map(ip => `  Máy khác cùng mạng: https://${ip}:${demo.httpsPort}/app/`).join('\n') || '  (Không thấy địa chỉ LAN.)'}

  Tài khoản demo:   ${demo.account.username} / ${demo.account.password}
                    (CHỈ có trong dữ liệu demo, không dùng cho máy thật)
  Dữ liệu demo:     ${demo.dataDir}  (chạy lại giữ nguyên; --reset để làm lại từ đầu)
  Dừng:             Ctrl+C
==============================================================`);
console.log(`AIOT_DEMO_READY ${JSON.stringify({ baseUrl: demo.baseUrl, httpsUrl: demo.httpsUrl, account: demo.account, deviceId: demo.deviceId, dataDir: demo.dataDir })}`);

let stopping = false;
const shutdown = async () => {
  if (stopping) { console.log('[demo] Thoát ngay.'); demo.child.kill(); process.exit(1); }
  stopping = true;
  console.log('\n[demo] Đang tắt (lưu dữ liệu xong mới thoát)...');
  await demo.stop().catch(error => console.error(`[demo] ${error.message}`));
  console.log('[demo] Đã tắt.');
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
demo.child.once('exit', code => setTimeout(() => {
  // Ctrl+C reaches the backend too (same console): only an exit without it is unexpected.
  if (stopping) return;
  console.error(`[demo] Backend demo dừng bất ngờ (mã ${code}). Cuối log (${join(demo.dataDir, 'backend.log')}):\n${demo.logTail(20)}`);
  void demo.stop().finally(() => process.exit(1));
}, 1500));
