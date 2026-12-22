import { Database } from 'bun:sqlite';
import { config } from './config';

export const db = new Database(config.dbPath, { create: true });
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

export const uid = () => crypto.randomUUID();
export const now = () => Date.now();

// Every schema change is appended here, never edited: index = version.
const MIGRATIONS: string[] = [
  `CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
   CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, color TEXT, created INTEGER NOT NULL, opened INTEGER NOT NULL DEFAULT 0, settings TEXT);
   CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, sort INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE chats (
     id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, parent_id TEXT, group_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
     kind TEXT NOT NULL DEFAULT 'chat', title TEXT NOT NULL DEFAULT 'New chat', cwd TEXT NOT NULL,
     branch TEXT, base_branch TEXT, worktree INTEGER NOT NULL DEFAULT 0,
     session_id TEXT, model TEXT, effort TEXT, mode TEXT NOT NULL DEFAULT 'default',
     pinned INTEGER NOT NULL DEFAULT 0, snoozed_until INTEGER, settled INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
     compare_id TEXT, task_id TEXT, goal TEXT, goal_runs INTEGER NOT NULL DEFAULT 0,
     cost_usd REAL NOT NULL DEFAULT 0, budget_usd REAL, last_error TEXT, unread INTEGER NOT NULL DEFAULT 0,
     created INTEGER NOT NULL, updated INTEGER NOT NULL);
   CREATE INDEX chats_updated ON chats(updated DESC);
   CREATE INDEX chats_parent ON chats(parent_id);
   CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, uuid TEXT, type TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE INDEX messages_chat ON messages(chat_id, id);
   CREATE TABLE usage (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT, project_id TEXT, model TEXT, day TEXT NOT NULL,
     input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
     cost REAL NOT NULL DEFAULT 0, turns INTEGER NOT NULL DEFAULT 0, ms INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
   CREATE INDEX usage_day ON usage(day);
   CREATE TABLE notifications (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT, chat_id TEXT, level TEXT NOT NULL DEFAULT 'info', read INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
   CREATE TABLE memories (id TEXT PRIMARY KEY, scope TEXT NOT NULL DEFAULT 'global', title TEXT NOT NULL, body TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'note',
     tags TEXT NOT NULL DEFAULT '', importance INTEGER NOT NULL DEFAULT 3, hits INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL);
   CREATE TABLE memory_links (a TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE, PRIMARY KEY (a, b));
   CREATE TABLE chat_tasks (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', notes TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL, updated INTEGER NOT NULL);
   CREATE TABLE secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL, note TEXT, created INTEGER NOT NULL);
   CREATE TABLE checkpoints (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, user_uuid TEXT, prompt TEXT,
     before_sha TEXT, after_sha TEXT, files INTEGER, added INTEGER, removed INTEGER, at INTEGER NOT NULL);
   CREATE INDEX checkpoints_chat ON checkpoints(chat_id, id);
   CREATE TABLE review_comments (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, file TEXT NOT NULL, line INTEGER, hunk TEXT, body TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'open', at INTEGER NOT NULL);
   CREATE TABLE merge_queue (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, project_id TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'queued', log TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, updated INTEGER NOT NULL);
   CREATE TABLE specs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
   CREATE TABLE board_tasks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, spec_id TEXT, num INTEGER NOT NULL,
     title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '', test_strategy TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'backlog', priority TEXT NOT NULL DEFAULT 'medium', deps TEXT NOT NULL DEFAULT '[]', chat_id TEXT, sort REAL NOT NULL DEFAULT 0,
     created INTEGER NOT NULL, updated INTEGER NOT NULL);
   CREATE TABLE schedules (id TEXT PRIMARY KEY, name TEXT NOT NULL, project_id TEXT, prompt TEXT NOT NULL, model TEXT, every TEXT NOT NULL, next_at INTEGER,
     last_at INTEGER, last_chat TEXT, enabled INTEGER NOT NULL DEFAULT 1, reuse_chat INTEGER NOT NULL DEFAULT 0, history TEXT NOT NULL DEFAULT '[]', created INTEGER NOT NULL);
   CREATE TABLE workflows (id TEXT PRIMARY KEY, name TEXT NOT NULL, project_id TEXT, steps TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
   CREATE TABLE workflow_runs (id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE, chat_id TEXT, step INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'running', input TEXT, at INTEGER NOT NULL, updated INTEGER NOT NULL);
   CREATE TABLE webhooks (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL, project_id TEXT, template TEXT NOT NULL, model TEXT, workflow_id TEXT,
     enabled INTEGER NOT NULL DEFAULT 1, calls INTEGER NOT NULL DEFAULT 0, last_at INTEGER, created INTEGER NOT NULL);`,
];

const version = (db.query('PRAGMA user_version').get() as { user_version: number }).user_version;
for (let i = version; i < MIGRATIONS.length; i++) {
  db.transaction(() => { db.exec(MIGRATIONS[i]!); db.exec(`PRAGMA user_version = ${i + 1}`); })();
}

export function kvGet<T>(k: string): T | undefined {
  const r = db.query('SELECT v FROM kv WHERE k = ?').get(k) as { v: string } | null;
  return r ? (JSON.parse(r.v) as T) : undefined;
}
export function kvSet(k: string, v: unknown) {
  if (v === undefined) db.query('DELETE FROM kv WHERE k = ?').run(k);
  else db.query('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, JSON.stringify(v));
}

export type ProjectRow = { id: string; name: string; path: string; color: string | null; created: number; opened: number; settings: string | null };
export type ChatRow = {
  id: string; project_id: string | null; parent_id: string | null; group_id: string | null; kind: string; title: string; cwd: string;
  branch: string | null; base_branch: string | null; worktree: number; session_id: string | null; model: string | null; effort: string | null; mode: string;
  pinned: number; snoozed_until: number | null; settled: number; archived: number; compare_id: string | null; task_id: string | null;
  goal: string | null; goal_runs: number; cost_usd: number; budget_usd: number | null; last_error: string | null; unread: number; created: number; updated: number;
};

export const getChat = (id: string) => db.query('SELECT * FROM chats WHERE id = ?').get(id) as ChatRow | null;
export const getProject = (id: string | null | undefined) => (id ? (db.query('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | null) : null);

/** Patch a row with only the given columns (column names come from code, never from the client). */
export function patch(table: string, id: string, fields: Record<string, unknown>, allowed: readonly string[]) {
  const keys = Object.keys(fields).filter((k) => allowed.includes(k));
  if (!keys.length) return;
  db.query(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...(keys.map((k) => fields[k] as any)), id);
}
