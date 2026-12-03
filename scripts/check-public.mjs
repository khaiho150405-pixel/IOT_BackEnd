#!/usr/bin/env node
/**
 * check:public — the web app build (backend/public/app) must not contain anything private:
 * LAN addresses, tunnel host names, keys, tokens, the Ollama/voice bridge address, private keys
 * or test-only hooks, passwords (only the demo account's password of `npm run demo`, written in README.md,
 * is allowed: ALLOWED_PASSWORDS). Extra literal values to look for (e.g. a real DEVICE_TOKEN on the demo
 * laptop) can be passed in CHECK_PUBLIC_SECRETS, separated by newlines or commas.
 * Usage: node scripts/check-public.mjs [folder]   (exit 1 when something is found)
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TEXT = /\.(html?|js|mjs|cjs|css|json|map|webmanifest|txt|svg|xml)$/i;

export const RULES = [
  { name: 'Địa chỉ LAN riêng', pattern: /(?<![\d.])(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?![\d.])/g },
  { name: 'Tên tunnel', pattern: /[a-z0-9-]+\.(?:trycloudflare\.com|cfargotunnel\.com|ngrok(?:-free)?\.(?:app|io|dev))/gi },
  { name: 'Khóa riêng PEM', pattern: /-----BEGIN (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----/g },
  { name: 'Khóa Google/Gemini', pattern: /AIza[0-9A-Za-z_-]{35}/g },
  { name: 'JWT', pattern: /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { name: 'Tên biến bí mật', pattern: /\b(?:DEVICE_TOKEN|AUTH_JWT_SECRET|GEMINI_API_KEY|OWNER_PASSWORD|MQTT_PASSWORD|VAPID_PRIVATE_KEY)\b/g },
  { name: 'Địa chỉ Ollama/voice bridge', pattern: /(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(?:11434|8010)\b|\/api\/(?:chat|generate|tags)\b/g },
  { name: 'Hàm chỉ dành cho test', pattern: /__test\/|AIOT_E2E|__stub\//g },
  // A literal after a "...password" key ({password:"x"}, newPassword = 'x'), and the e2e owner's password.
  { name: 'Mật khẩu', pattern: /[A-Za-z_$]*[Pp]assword["'`]?\s*[:=]\s*["'`]([^"'`\s]{4,})["'`]|mat-khau-e2e-123/g, value: 1 },
];

/** The demo account of `npm run demo` (README.md, "Web app"; frontend/src/app/demo.tsx): demo database only. */
export const ALLOWED_PASSWORDS = Object.freeze(['demo1234']);

/** Findings in one text: [{ rule, match }]. */
export function scanText(text, extraSecrets = []) {
  const found = [];
  for (const rule of RULES) for (const match of text.matchAll(rule.pattern)) {
    if (rule.value && ALLOWED_PASSWORDS.includes(match[rule.value])) continue;
    found.push({ rule: rule.name, match: rule.value && match[rule.value] ? `${match[0].slice(0, match[0].length - match[rule.value].length - 1)}…` : match[0] });
  }
  for (const secret of extraSecrets) if (secret && text.includes(secret)) found.push({ rule: 'Giá trị bí mật (CHECK_PUBLIC_SECRETS)', match: `${secret.slice(0, 4)}…` });
  return found;
}

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (entry.isFile() && TEXT.test(entry.name)) yield path;
  }
}

export function scanFolder(dir, extraSecrets = []) {
  const findings = [];
  for (const file of files(dir)) {
    if (statSync(file).size > 20_000_000) continue;
    for (const finding of scanText(readFileSync(file, 'utf8'), extraSecrets)) findings.push({ file: relative(dir, file), ...finding });
  }
  return findings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = resolve(process.argv[2] || join(ROOT, 'backend', 'public', 'app'));
  if (!existsSync(dir)) {
    console.log(`check:public: chưa có bản build ở ${relative(ROOT, dir) || dir}, bỏ qua.`);
    process.exit(0);
  }
  const secrets = String(process.env.CHECK_PUBLIC_SECRETS || '').split(/[\n,]/).map(s => s.trim()).filter(s => s.length >= 8);
  const findings = scanFolder(dir, secrets);
  if (findings.length) {
    console.error(`check:public: ${findings.length} chỗ không được có trong bản build:`);
    for (const f of findings.slice(0, 50)) console.error(`  ${f.file}: ${f.rule}: ${f.match}`);
    process.exit(1);
  }
  console.log(`check:public: sạch (${relative(ROOT, dir)}).`);
}
