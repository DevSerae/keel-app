import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { db, kvGet, kvSet, now, uid } from './db';
import { bus } from './bus';
import { config } from './config';

// Secrets are encrypted at rest with a key file in the data dir. Agents ask for one with request_secret:
// the owner types the value into a card; it goes to the project's .env or this store, never into the chat.

const keyFile = path.join(config.dataDir, 'secret.key');
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, randomBytes(32), { mode: 0o600 });
const KEY = fs.readFileSync(keyFile);

const enc = (v: string) => { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', KEY, iv); const d = Buffer.concat([c.update(v, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64'); };
const dec = (v: string) => { const b = Buffer.from(v, 'base64'); const d = createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };

/** For other modules that keep one encrypted value (e.g. the memory database password). */
export const encrypt = enc, decrypt = dec;

export const listSecrets = () => (db.query('SELECT name, note, created FROM secrets ORDER BY name').all()) as { name: string; note: string | null; created: number }[];
export function setSecret(name: string, value: string, note?: string) {
  db.query('INSERT INTO secrets (name, value, note, created) VALUES (?,?,?,?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, note = COALESCE(excluded.note, note)').run(name, enc(value), note ?? null, now());
}
export function getSecret(name: string) { const r = db.query('SELECT value FROM secrets WHERE name = ?').get(name) as { value: string } | null; return r ? dec(r.value) : null; }
export const deleteSecret = (name: string) => db.query('DELETE FROM secrets WHERE name = ?').run(name);

export type SecretRequest = { id: string; chatId: string; name: string; reason: string; target: 'env' | 'store'; envPath?: string; at: number };
const waiting = new Map<string, SecretRequest & { resolve: (ok: boolean) => void }>();

export function requestSecret(r: Omit<SecretRequest, 'id' | 'at'>) {
  return new Promise<boolean>((resolve) => {
    const req: SecretRequest = { ...r, id: uid(), at: now() };
    waiting.set(req.id, { ...req, resolve });
    bus.emit({ t: 'secret', req });
  });
}
export const pendingSecrets = () => [...waiting.values()].map(({ resolve, ...r }) => r);

export function answerSecret(id: string, value: string | null) {
  const r = waiting.get(id);
  if (!r) return false;
  waiting.delete(id);
  bus.emit({ t: 'secret_done', id });
  if (value === null) { r.resolve(false); return true; }
  if (r.target === 'env' && r.envPath) {
    let txt = ''; try { txt = fs.readFileSync(r.envPath, 'utf8'); } catch { /* new */ }
    const line = `${r.name}=${/[\s#"']/.test(value) ? JSON.stringify(value) : value}`;
    const re = new RegExp(`^${r.name}=.*$`, 'm');
    txt = re.test(txt) ? txt.replace(re, line) : `${txt}${txt && !txt.endsWith('\n') ? '\n' : ''}${line}\n`;
    fs.writeFileSync(r.envPath, txt, { mode: 0o600 });
  } else setSecret(r.name, value, r.reason);
  r.resolve(true);
  return true;
}
void kvGet; void kvSet;
