import { db, now, uid } from './db';
import { bus } from './bus';

export type ChatTask = { id: string; chat_id: string; title: string; status: string; notes: string; sort: number; updated: number };
export const TASK_STATUS = ['pending', 'in_progress', 'done', 'blocked', 'skipped'] as const;

export const listTasks = (chatId: string) => db.query('SELECT * FROM chat_tasks WHERE chat_id = ? ORDER BY sort').all(chatId) as ChatTask[];
export function planTasks(chatId: string, steps: string[], replace: boolean) {
  db.transaction(() => {
    if (replace) db.query('DELETE FROM chat_tasks WHERE chat_id = ?').run(chatId);
    let sort = (db.query('SELECT COALESCE(MAX(sort), 0) s FROM chat_tasks WHERE chat_id = ?').get(chatId) as { s: number }).s;
    for (const s of steps) db.query('INSERT INTO chat_tasks (id, chat_id, title, sort, updated) VALUES (?,?,?,?,?)').run(uid(), chatId, s, ++sort, now());
  })();
  bus.emit({ t: 'tasks', chatId });
  return listTasks(chatId);
}
export function updateTask(chatId: string, id: string, p: { status?: string; title?: string; note?: string }) {
  const t = (db.query('SELECT * FROM chat_tasks WHERE chat_id = ? AND (id = ? OR id LIKE ?)').get(chatId, id, `${id}%`)) as ChatTask | null;
  if (!t) return null;
  db.query('UPDATE chat_tasks SET status = ?, title = ?, notes = ?, updated = ? WHERE id = ?')
    .run(p.status ?? t.status, p.title ?? t.title, p.note ? `${t.notes}${t.notes ? '\n' : ''}${p.note}` : t.notes, now(), t.id);
  bus.emit({ t: 'tasks', chatId });
  return t.id;
}
export const formatTasks = (ts: ChatTask[]) => ts.map((t) => `[${t.status === 'done' ? 'x' : t.status === 'in_progress' ? '~' : t.status === 'blocked' ? '!' : t.status === 'skipped' ? '-' : ' '}] ${t.id.slice(0, 8)} ${t.title}`).join('\n') || '(no tasks)';
