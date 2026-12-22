import { db, getChat, now, uid } from './db';
import { bus } from './bus';
import { createChat } from './chats';
import { runs, sendToChat } from './runs';

export type Schedule = { id: string; name: string; project_id: string | null; prompt: string; model: string | null; every: string; next_at: number | null; last_at: number | null;
  last_chat: string | null; enabled: number; reuse_chat: number; history: string; created: number };

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** "30m" | "2h" | "1d" | "daily 09:00" | "weekdays 08:30" | "mon 08:00" | ISO one-off. Returns next run time after `from`, or null. */
export function nextRun(every: string, from = Date.now()): number | null {
  const e = every.trim().toLowerCase();
  const iv = e.match(/^(?:every\s+)?(\d+)\s*(m|min|h|d)$/);
  if (iv) return from + Number(iv[1]) * ({ m: 60_000, min: 60_000, h: 3600_000, d: 86400_000 } as Record<string, number>)[iv[2]!]!;
  const at = e.match(/^(daily|weekdays|sun|mon|tue|wed|thu|fri|sat)\s+(\d{1,2}):(\d{2})$/);
  if (at) {
    const [, kind, hh, mm] = at;
    for (let i = 0; i < 8; i++) {
      const d = new Date(from); d.setDate(d.getDate() + i); d.setHours(Number(hh), Number(mm), 0, 0);
      if (d.getTime() <= from) continue;
      const wd = d.getDay();
      if (kind === 'daily' || (kind === 'weekdays' && wd > 0 && wd < 6) || DAYS[wd] === kind) return d.getTime();
    }
    return null;
  }
  const t = Date.parse(every);
  return Number.isFinite(t) && t > from ? t : null;
}
export const isRepeating = (every: string) => !Number.isFinite(Date.parse(every)) || /^\d+\s*(m|h|d)$/.test(every.trim());

export const listSchedules = () => db.query('SELECT * FROM schedules ORDER BY created DESC').all() as Schedule[];
export function createSchedule(o: { name: string; prompt: string; every: string; project_id?: string | null; model?: string | null; reuse_chat?: number }) {
  const next = nextRun(o.every);
  if (!next) throw new Error(`Can't understand schedule "${o.every}"`);
  const id = uid();
  db.query('INSERT INTO schedules (id, name, project_id, prompt, model, every, next_at, enabled, reuse_chat, created) VALUES (?,?,?,?,?,?,?,1,?,?)')
    .run(id, o.name, o.project_id ?? null, o.prompt, o.model ?? null, o.every, next, o.reuse_chat ?? 0, now());
  bus.emit({ t: 'schedules' });
  return db.query('SELECT * FROM schedules WHERE id = ?').get(id) as Schedule;
}
export function updateSchedule(id: string, p: Partial<Schedule>) {
  const s = db.query('SELECT * FROM schedules WHERE id = ?').get(id) as Schedule | null;
  if (!s) return;
  const n = { ...s, ...p };
  if (p.every || p.enabled) n.next_at = nextRun(n.every);
  db.query('UPDATE schedules SET name=?, prompt=?, model=?, every=?, project_id=?, enabled=?, reuse_chat=?, next_at=? WHERE id=?')
    .run(n.name, n.prompt, n.model, n.every, n.project_id, n.enabled, n.reuse_chat, n.next_at, id);
  bus.emit({ t: 'schedules' });
}
export function deleteSchedule(id: string) { db.query('DELETE FROM schedules WHERE id = ?').run(id); bus.emit({ t: 'schedules' }); }

export async function fireSchedule(s: Schedule) {
  let chatId = s.reuse_chat && s.last_chat && getChat(s.last_chat) ? s.last_chat : null;
  if (!chatId) chatId = (await createChat({ projectId: s.project_id, title: `⏱ ${s.name}`, model: s.model, kind: 'auto' })).id;
  sendToChat(chatId, s.prompt);
  const hist = [{ at: now(), chat: chatId }, ...JSON.parse(s.history)].slice(0, 30);
  const next = isRepeating(s.every) ? nextRun(s.every) : null;
  db.query('UPDATE schedules SET last_at = ?, last_chat = ?, next_at = ?, enabled = ?, history = ? WHERE id = ?').run(now(), chatId, next, next ? s.enabled : 0, JSON.stringify(hist), s.id);
  bus.emit({ t: 'schedules' });
  return chatId;
}

/** Every 20 s: due schedules + chats waiting for a usage-limit reset. */
export function startTicker() {
  setInterval(() => {
    for (const s of db.query('SELECT * FROM schedules WHERE enabled = 1 AND next_at IS NOT NULL AND next_at <= ?').all(now()) as Schedule[]) {
      void fireSchedule(s).catch((e) => console.error('[schedule]', s.name, e));
    }
    // snoozed chats wake up
    const woke = db.query('UPDATE chats SET snoozed_until = NULL WHERE snoozed_until IS NOT NULL AND snoozed_until <= ? RETURNING id').all(now()) as { id: string }[];
    for (const w of woke) { const c = getChat(w.id); if (c) bus.emit({ t: 'chat', chat: c }); }
    // "Resume at reset"
    for (const r of db.query("SELECT k, v FROM kv WHERE k LIKE 'resume:%'").all() as { k: string; v: string }[]) {
      const at = JSON.parse(r.v) as number;
      if (at > now()) continue;
      const chatId = r.k.slice(7);
      db.query('DELETE FROM kv WHERE k = ?').run(r.k);
      runs.get(chatId)?.close();
      runs.runs.delete(chatId);
      sendToChat(chatId, 'The usage limit has reset. Continue where you left off.');
    }
  }, 20_000);
}
