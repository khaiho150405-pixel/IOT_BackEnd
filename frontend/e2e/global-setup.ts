import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const SERVER_SCRIPT = fileURLToPath(new URL('../../backend/scripts/e2e-server.mjs', import.meta.url));

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => resolve(port));
  });
});

/**
 * Starts the isolated backend (backend/scripts/e2e-server.mjs: random ports, fake owner, simulated
 * ESP32, stub Ollama and bridge) and tells the test workers where it is. It never reads backend/.env
 * or backend/data/, and never touches the owner's running backend.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const port = await freePort();
  const controlPort = await freePort();
  const child: ChildProcess = spawn(process.execPath,
    [SERVER_SCRIPT, '--port', String(port), '--control-port', String(controlPort), '--web-app-root', 'app'],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  let output = '';
  const info = await new Promise<{ baseUrl: string; controlUrl: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`e2e-server not ready after 150 s\n${output.slice(-2000)}`)), 150_000);
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const line = /AIOT_E2E_READY (\{.*\})/.exec(output);
      if (line?.[1]) { clearTimeout(timer); resolve(JSON.parse(line[1])); }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`e2e-server exited (${code})\n${output.slice(-2000)}`)); });
  });
  process.env.E2E_BASE_URL = info.baseUrl;
  process.env.E2E_CONTROL_URL = info.controlUrl;

  return async () => {
    const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
    await fetch(`${info.controlUrl}/stop`, { method: 'POST' }).catch(() => child.kill());
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 15_000))]);
    if (child.exitCode === null) child.kill();
  };
}
