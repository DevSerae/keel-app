import { createHmac, timingSafeEqual } from 'node:crypto';
import { config, authConfigured } from './config';
import { kvGet, kvSet } from './db';

// Single owner. Two ways in, either or both:
//  1. Cloudflare Access: the Cf-Access-Jwt-Assertion header is verified against the team's signing keys + AUD.
//  2. Password: POST /api/login sets an HMAC-signed session cookie.
// With neither configured Keel only answers loopback requests.

const secret = (() => {
  let s = kvGet<string>('auth:secret');
  if (!s) { s = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'); kvSet('auth:secret', s); }
  return s;
})();

const sign = (v: string) => createHmac('sha256', secret).update(v).digest('base64url');
export const COOKIE = 'keel_session';

export function makeSession(days = 30) {
  const exp = Date.now() + days * 86400_000;
  const v = `owner.${exp}`;
  return { value: `${v}.${sign(v)}`, maxAge: days * 86400 };
}

function checkSession(cookieHeader: string | null) {
  const m = cookieHeader?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return false;
  const parts = m[1]!.split('.');
  if (parts.length !== 3) return false;
  const v = `${parts[0]}.${parts[1]}`;
  const a = Buffer.from(sign(v)), b = Buffer.from(parts[2]!);
  return a.length === b.length && timingSafeEqual(a, b) && Number(parts[1]) > Date.now();
}

export function checkPassword(p: string) {
  if (!config.password) return false;
  const a = Buffer.from(createHmac('sha256', secret).update(p).digest()), b = Buffer.from(createHmac('sha256', secret).update(config.password).digest());
  return timingSafeEqual(a, b);
}

// --- Cloudflare Access JWT (RS256) ---
let jwks: { keys: (JsonWebKey & { kid: string })[]; at: number } | null = null;
const keyCache = new Map<string, CryptoKey>();
async function cfKey(kid: string) {
  if (keyCache.has(kid)) return keyCache.get(kid)!;
  if (!jwks || Date.now() - jwks.at > 3600_000 || !jwks.keys.some((k) => k.kid === kid)) {
    const r = await fetch(`https://${config.cfTeam}/cdn-cgi/access/certs`);
    jwks = { keys: ((await r.json()) as { keys: (JsonWebKey & { kid: string })[] }).keys, at: Date.now() };
  }
  const jwk = jwks.keys.find((k) => k.kid === kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  keyCache.set(kid, key);
  return key;
}
const b64 = (s: string) => Buffer.from(s, 'base64url');
async function checkAccess(token: string | null): Promise<string | null> {
  if (!token || !config.cfTeam || !config.cfAud) return null;
  try {
    const [h, p, s] = token.split('.');
    const header = JSON.parse(b64(h!).toString()), payload = JSON.parse(b64(p!).toString());
    if (header.alg !== 'RS256') return null;
    const key = await cfKey(header.kid);
    if (!key) return null;
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(s!), new TextEncoder().encode(`${h}.${p}`));
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!ok || !aud.includes(config.cfAud) || payload.exp * 1000 < Date.now()) return null;
    const email = String(payload.email ?? '').toLowerCase();
    if (config.ownerEmail && email !== config.ownerEmail) return null;
    return email || 'owner';
  } catch { return null; }
}

const isLoopback = (ip: string | undefined) => !!ip && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');

export type AuthState = { ok: boolean; via?: 'access' | 'password' | 'local'; needPassword?: boolean; email?: string };

export async function authenticate(req: Request, ip: string | undefined): Promise<AuthState> {
  if (!authConfigured()) return isLoopback(ip) || process.env.KEEL_INSECURE === '1' ? { ok: true, via: 'local' } : { ok: false };
  let email: string | null = null;
  if (config.cfTeam && config.cfAud) {
    email = await checkAccess(req.headers.get('cf-access-jwt-assertion'));
    if (!email && !config.password) return { ok: false };
  }
  if (config.password) {
    if (checkSession(req.headers.get('cookie'))) return { ok: true, via: 'password', email: email ?? undefined };
    return { ok: false, needPassword: true };
  }
  return { ok: true, via: 'access', email: email ?? undefined };
}
