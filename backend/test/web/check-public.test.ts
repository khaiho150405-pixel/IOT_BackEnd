import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SCRIPT = pathToFileURL(resolve(__dirname, '..', '..', '..', 'scripts', 'check-public.mjs')).href;

test('check:public finds LAN addresses, tunnels, keys, tokens, Ollama and test hooks, not ordinary code', async t => {
  const { scanText, scanFolder } = await import(SCRIPT);
  const rules = (text: string) => scanText(text).map((f: any) => f.rule);
  assert.deepEqual(rules('fetch("/api/devices"); const ws = `${proto}//${location.host}/api/live`; x = "127.0.0.1"'), []);
  assert.deepEqual(rules('a="1.2.3.4"; v="10.0.0.12"; version="1.10.0.5.2"'), ['Địa chỉ LAN riêng']);
  assert.ok(rules('http://192.168.1.63:3443').includes('Địa chỉ LAN riêng'));
  assert.ok(rules('https://abc-def.trycloudflare.com').includes('Tên tunnel'));
  assert.ok(rules('-----BEGIN PRIVATE KEY-----').includes('Khóa riêng PEM'));
  assert.ok(rules('AIzaSyA1234567890abcdefghijklmnopqrstuv').includes('Khóa Google/Gemini'));
  assert.ok(rules('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MSJ9.c2lnbmF0dXJlLXZhbHVl').includes('JWT'));
  assert.ok(rules('process.env.DEVICE_TOKEN').includes('Tên biến bí mật'));
  assert.ok(rules('http://127.0.0.1:11434/api/chat').includes('Địa chỉ Ollama/voice bridge'));
  assert.ok(rules('fetch("/__test/clock")').includes('Hàm chỉ dành cho test'));
  assert.equal(scanText('xin chao real-token-value-123', ['real-token-value-123']).length, 1);
  // Passwords: only the demo account's (README.md) may ship; form attributes are not passwords.
  assert.deepEqual(rules('h("input",{type:`password`,autoComplete:`current-password`}); login({username:e,password:t}); x={password:!0}'), []);
  assert.deepEqual(rules('const DEMO={username:"demo",password:"demo1234"}'), []);
  assert.deepEqual(rules('const A={username:"chu",password:"mat-khau-that-99"}'), ['Mật khẩu']);
  assert.deepEqual(rules("u.newPassword = 'abcd1234'"), ['Mật khẩu']);
  assert.deepEqual(rules('fill("mat-khau-e2e-123")'), ['Mật khẩu']);
  assert.ok(!scanText('{password:"mat-khau-that-99"}')[0].match.includes('mat-khau-that'), 'the finding does not repeat the password');

  const dir = mkdtempSync(join(tmpdir(), 'aiot-build-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>AIoT</title>');
  writeFileSync(join(dir, 'assets', 'index-1.js'), 'const api="/api/devices";');
  assert.deepEqual(scanFolder(dir), []);
  writeFileSync(join(dir, 'assets', 'leak-2.js'), 'const lan="192.168.1.20";');
  assert.deepEqual(scanFolder(dir).map((f: any) => f.file.replace(/\\/g, '/')), ['assets/leak-2.js']);
});
