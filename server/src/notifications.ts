import { db, now, uid } from './db';
import { bus } from './bus';

export type Notification = { id: string; title: string; body: string | null; chat_id: string | null; level: string; read: number; at: number };

export function notify(n: { title: string; body?: string; chatId?: string | null; level?: 'info' | 'ok' | 'warn' | 'error'; silentIfVisible?: boolean }) {
  const row: Notification = { id: uid(), title: n.title, body: n.body ?? null, chat_id: n.chatId ?? null, level: n.level ?? 'info', read: 0, at: now() };
  db.query('INSERT INTO notifications (id, title, body, chat_id, level, read, at) VALUES (?,?,?,?,?,?,?)').run(row.id, row.title, row.body, row.chat_id, row.level, 0, row.at);
  db.query('DELETE FROM notifications WHERE id IN (SELECT id FROM notifications ORDER BY at DESC LIMIT -1 OFFSET 500)').run();
  bus.emit({ t: 'notify', n: row, silentIfVisible: !!n.silentIfVisible });
  return row;
}
export const listNotifications = () => db.query('SELECT * FROM notifications ORDER BY at DESC LIMIT 100').all() as Notification[];
export const markRead = (id?: string) => (id ? db.query('UPDATE notifications SET read = 1 WHERE id = ?').run(id) : db.query('UPDATE notifications SET read = 1').run());
