import { db, now, kvGet, kvSet, type ChatRow } from './db';
import { bus } from './bus';
import { getSettings } from './settings';
import { notify } from './notifications';

const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

/** One row per model per turn, from a result message's modelUsage (cost is the SDK's API-equivalent estimate). */
export function recordUsage(chat: ChatRow, m: any, ms: number) {
  const mu: Record<string, any> = m.modelUsage ?? {};
  const prevTotal = (db.query('SELECT cost_usd FROM chats WHERE id = ?').get(chat.id) as { cost_usd: number } | null)?.cost_usd ?? 0;
  // total_cost_usd is cumulative for the process; record only this turn's delta
  const base = kvGet<{ cost: number; models: Record<string, any> }>(`usagebase:${chat.id}`) ?? { cost: 0, models: {} };
  const last = base.cost;
  const total = Number(m.total_cost_usd ?? 0);
  const delta = total >= last ? total - last : total;
  const ins = db.query(`INSERT INTO usage (chat_id, project_id, model, day, input, output, cache_read, cache_write, cost, turns, ms, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  const entries = Object.entries(mu);
  const prev = base.models;
  const totalTok = entries.reduce((s, [, u]) => s + (u.inputTokens ?? 0) + (u.outputTokens ?? 0), 0) || 1;
  for (const [model, u] of entries) {
    const p = prev[model] ?? {};
    const d = (k: string) => ((u[k] ?? 0) >= (p[k] ?? 0) ? (u[k] ?? 0) - (p[k] ?? 0) : (u[k] ?? 0));
    const share = ((u.inputTokens ?? 0) + (u.outputTokens ?? 0)) / totalTok;
    ins.run(chat.id, chat.project_id, model, day(), d('inputTokens'), d('outputTokens'), d('cacheReadInputTokens'), d('cacheCreationInputTokens'), delta * share, 1, ms, now());
  }
  kvSet(`usagebase:${chat.id}`, { cost: total, models: mu });
  const newTotal = prevTotal + delta;
  db.query('UPDATE chats SET cost_usd = ? WHERE id = ?').run(newTotal, chat.id);
  const s = getSettings();
  const cap = chat.budget_usd ?? s.budgets.chatUsd;
  if (cap && prevTotal < cap * s.budgets.warnPct / 100 && newTotal >= cap * s.budgets.warnPct / 100)
    notify({ title: 'Chat budget warning', body: `${chat.title}: $${newTotal.toFixed(2)} of $${cap}`, chatId: chat.id, level: 'warn' });
  const today = spentToday();
  if (s.budgets.dailyUsd && today - delta < s.budgets.dailyUsd * s.budgets.warnPct / 100 && today >= s.budgets.dailyUsd * s.budgets.warnPct / 100)
    notify({ title: 'Daily budget warning', body: `$${today.toFixed(2)} of $${s.budgets.dailyUsd} today`, level: 'warn' });
  bus.emit({ t: 'usage' });
}

export const spentToday = () => (db.query('SELECT COALESCE(SUM(cost),0) c FROM usage WHERE day = ?').get(day()) as { c: number }).c;

export function usageReport(days = 30) {
  const since = day(Date.now() - (days - 1) * 86400_000);
  const q = (sql: string) => db.query(sql).all(since);
  return {
    days: q(`SELECT day, SUM(input) input, SUM(output) output, SUM(cache_read) cache_read, SUM(cache_write) cache_write, SUM(cost) cost, SUM(turns) turns FROM usage WHERE day >= ? GROUP BY day ORDER BY day`),
    models: q(`SELECT model, SUM(input) input, SUM(output) output, SUM(cache_read) cache_read, SUM(cache_write) cache_write, SUM(cost) cost, SUM(turns) turns FROM usage WHERE day >= ? GROUP BY model ORDER BY cost DESC`),
    chats: q(`SELECT u.chat_id, c.title, SUM(u.cost) cost, SUM(u.input + u.output) tokens, SUM(u.turns) turns FROM usage u LEFT JOIN chats c ON c.id = u.chat_id WHERE day >= ? GROUP BY u.chat_id ORDER BY cost DESC LIMIT 25`),
    projects: q(`SELECT u.project_id, p.name, SUM(u.cost) cost, SUM(u.turns) turns FROM usage u LEFT JOIN projects p ON p.id = u.project_id WHERE day >= ? GROUP BY u.project_id ORDER BY cost DESC`),
    today: spentToday(),
  };
}
