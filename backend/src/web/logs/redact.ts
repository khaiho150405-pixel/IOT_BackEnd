/**
 * Removes secrets from log text before the Nhật ký API returns it (SECURITY.md "Nhật ký"):
 * bearer/Authorization values, cookies (refresh cookie included), JWTs, Gemini API keys, VAPID
 * keys, Web Push endpoints (capability URLs), passwords and any `token=`/`secret=`/`key=` value,
 * long opaque tokens, and the literal values of secret environment variables (DEVICE_TOKEN,
 * GEMINI_API_KEY, AUTH_JWT_SECRET, OWNER_PASSWORD, VAPID_PRIVATE_KEY...). Pure, no I/O.
 */
export const HIDDEN = '[đã ẩn]';

/** Names whose value is a secret wherever they appear (`name=value`, `name: value`, `"name":"value"`). */
const SECRET_NAME = String.raw`[A-Za-z0-9_\-]*(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|private[_-]?key|vapid[A-Za-z0-9_\-]*|p256dh|credential)[A-Za-z0-9_\-]*`;
const NAMED = new RegExp(String.raw`(["']?\b${SECRET_NAME}["']?\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'[^']*'|[^\s,;&}\]]+)`, 'gi');
/** Short names that are only secrets as JSON keys (Push subscription `auth`, `session`, `cookie`): "auth:login" stays. */
const JSON_NAMED = /("(?:auth|session|sessionId|cookie|sid)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi;
const PATTERNS: Array<[RegExp, string | ((...m: string[]) => string)]> = [
  // Header lines: everything after the colon is the secret.
  [/\b((?:proxy-)?authorization\s*[:=]\s*)(?:(bearer|basic|token)\s+)?[^\s,;]+/gi, (_m, head, scheme) => `${head}${scheme ? `${scheme} ` : ''}${HIDDEN}`],
  [/\b((?:set-)?cookie\s*[:=]\s*)[^\r\n]*/gi, (_m, head) => `${head}${HIDDEN}`],
  [/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${HIDDEN}`],
  // Refresh cookie and any cookie pair of this app.
  [/\b(__(?:Secure|Host)-[A-Za-z0-9_-]+|aiot_[a-z_]+)=[^\s;,]+/g, `$1=${HIDDEN}`],
  // JSON Web Tokens.
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, HIDDEN],
  // Google (Gemini) API keys.
  [/\bAIza[0-9A-Za-z_-]{30,}/g, HIDDEN],
  // Web Push endpoints: the URL itself grants sending to that browser.
  [/https?:\/\/(?:[a-z0-9-]+\.)*(?:fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com|web\.push\.apple\.com|wns2?-[a-z0-9-]+\.notify\.windows\.com)[^\s"'<>]*/gi, '[endpoint Push]'],
  // URL credentials (user:password@host).
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, `$1${HIDDEN}@`],
];
/** A run of 40+ token characters that is not a plain hex id (UUID handled by the dash break) nor a path. */
const OPAQUE = /(?<![A-Za-z0-9_\-/\\.])[A-Za-z0-9_\-+=]{40,}(?![A-Za-z0-9_\-/\\])/g;
const SECRET_ENV = /(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|VAPID)/i;

/** Values of secret environment variables (8+ characters), longest first. */
export function secretValues(env: NodeJS.ProcessEnv = process.env): string[] {
  const values = new Set<string>();
  for (const [name, value] of Object.entries(env)) {
    if (!value || !SECRET_ENV.test(name)) continue;
    const trimmed = value.trim();
    if (trimmed.length >= 8 && !/^(true|false|\d+)$/i.test(trimmed)) values.add(trimmed);
  }
  return [...values].sort((a, b) => b.length - a.length);
}

let cached: { env: NodeJS.ProcessEnv; at: number; values: string[] } | undefined;
function envSecrets(): string[] {
  // Environment rarely changes; re-read at most once per 10 s (tests change process.env).
  if (!cached || cached.env !== process.env || Date.now() - cached.at > 10_000)
    cached = { env: process.env, at: Date.now(), values: secretValues(process.env) };
  return cached.values;
}

export function redact(text: string, secrets: readonly string[] = envSecrets()): string {
  if (!text) return text;
  let out = text;
  for (const secret of secrets) if (out.includes(secret)) out = out.split(secret).join(HIDDEN);
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement as never);
  out = out.replace(NAMED, (_m, head: string, value: string) => {
    const quote = value[0] === '"' || value[0] === "'" ? value[0] : '';
    return `${head}${quote}${HIDDEN}${quote}`;
  });
  out = out.replace(JSON_NAMED, `$1"${HIDDEN}"`);
  return out.replace(OPAQUE, run => /[A-Za-z]/.test(run) && /\d/.test(run) ? HIDDEN : run);
}

/** Redacts every string field of a flat item (keys stay). */
export function redactFields<T extends Record<string, unknown>>(item: T): T {
  const out: Record<string, unknown> = { ...item };
  for (const [key, value] of Object.entries(out)) if (typeof value === 'string' && key !== 'id' && key !== 'at') out[key] = redact(value);
  return out as T;
}
