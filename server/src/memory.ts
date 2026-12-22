import { SQL } from 'bun';
import { db, now, uid, kvGet, kvSet, type ChatRow } from './db';
import { bus } from './bus';

// The memory brain: categorised, tagged, linked notes, global or per project. Agents read and write them
// through the keel MCP tools; a cheap keyword match adds hints to each prompt (no model call).
//
// Storage: the local keel.db, or with KEEL_MEMORY_DB=postgres://… a shared Postgres "brain" database that other
// apps can use too (same notes, same links; the note text column is `text`). Global notes are shared both ways;
// project notes are scoped `project:<id>` and only match that project.

export type Memory = {
  id: string; scope: string; title: string; body: string; category: string; tags: string; importance: number; hits: number; created: number; updated: number;
  /** shared DB only: the file another app mirrors the note from, and which app wrote it */
  source?: string | null; origin?: string;
};
export const CATEGORIES = ['decision', 'convention', 'architecture', 'gotcha', 'todo', 'reference', 'preference', 'note'] as const;

export const scopeOf = (chat: Pick<ChatRow, 'project_id'>) => (chat.project_id ? `project:${chat.project_id}` : 'global');
/** Keel's uuids shortened to 8 (memory_get takes a prefix); ids written by other apps are kept whole. */
export const shortId = (id: string) => (/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(id) ? id.slice(0, 8) : id);

// ---------- store ----------
type Arg = string | number | null;
type Store = {
  kind: 'sqlite' | 'postgres'; label: string; cols: string;
  all<T>(q: string, ...a: Arg[]): Promise<T[]>;
  get<T>(q: string, ...a: Arg[]): Promise<T | null>;
  run(q: string, ...a: Arg[]): Promise<void>;
  exec(q: string): Promise<void>;
};

const sqliteStore: Store = {
  kind: 'sqlite', label: 'local keel.db', cols: '*',
  all: async <T>(q: string, ...a: Arg[]) => db.query(q).all(...a) as T[],
  get: async <T>(q: string, ...a: Arg[]) => db.query(q).get(...a) as T | null,
  run: async (q: string, ...a: Arg[]) => { db.query(q).run(...a); },
  exec: async (q: string) => { db.exec(q); },
};

function pgStore(url: string): Store {
  const u = new URL(url);
  const sql = new SQL(url, { max: 4, idleTimeout: 120, connectionTimeout: 10 });
  const num = (q: string) => { let i = 0; return q.replace(/\?/g, () => `$${++i}`); };
  return {
    kind: 'postgres', label: `${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname}`,
    cols: 'id, scope, title, text AS body, category, tags, importance, hits, created, updated, source, origin',
    all: async <T>(q: string, ...a: Arg[]) => [...await sql.unsafe(num(q), a)] as T[],
    get: async <T>(q: string, ...a: Arg[]) => ((await sql.unsafe(num(q), a))[0] ?? null) as T | null,
    run: async (q: string, ...a: Arg[]) => { await sql.unsafe(num(q), a); },
    exec: async (q: string) => { await sql.unsafe(q); },
  };
}

const url = (process.env.KEEL_MEMORY_DB ?? '').trim();
const store: Store = url ? pgStore(url) : sqliteStore;
const pg = store.kind === 'postgres';
export const memoryStore = () => ({ kind: store.kind, label: store.label });

/** Idempotent DDL (IF NOT EXISTS), so any app sharing the database can create the schema first. */
const PG_SCHEMA = `
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL DEFAULT 'global', text TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '', chat_id TEXT,
  created DOUBLE PRECISION NOT NULL, updated DOUBLE PRECISION NOT NULL, title TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'other',
  importance INTEGER NOT NULL DEFAULT 3, rated INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, hits INTEGER NOT NULL DEFAULT 0,
  recalled DOUBLE PRECISION, source TEXT, origin TEXT NOT NULL DEFAULT '',
  fts tsvector GENERATED ALWAYS AS (setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', replace(tags, ',', ' ')), 'B')
    || setweight(to_tsvector('english', text), 'C')) STORED);
CREATE INDEX IF NOT EXISTS memories_scope ON memories (scope, updated DESC);
CREATE INDEX IF NOT EXISTS memories_category ON memories (category);
CREATE INDEX IF NOT EXISTS memories_fts ON memories USING GIN (fts);
CREATE TABLE IF NOT EXISTS memory_links (a TEXT NOT NULL, b TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'link', auto INTEGER NOT NULL DEFAULT 0,
  created DOUBLE PRECISION NOT NULL DEFAULT 0, PRIMARY KEY (a, b));
CREATE INDEX IF NOT EXISTS memory_links_b ON memory_links (b);`;

/** Shared DB: create the schema and copy this install's local notes in once (per database). */
export async function initMemory() {
  if (!pg) return;
  try {
    await store.exec(PG_SCHEMA);
    const key = `memories.pg.migrated:${store.label}`;
    if (kvGet<number>(key)) return;
    const rows = db.query('SELECT * FROM memories').all() as Memory[];
    for (const m of rows) {
      await store.run(`INSERT INTO memories (id, scope, text, tags, created, updated, title, category, importance, rated, hits, origin)
        VALUES (?,?,?,?,?,?,?,?,?,1,?,'keel') ON CONFLICT (id) DO NOTHING`, m.id, m.scope, m.body, m.tags, m.created, m.updated, m.title, m.category, m.importance, m.hits);
    }
    for (const l of db.query('SELECT a, b FROM memory_links').all() as { a: string; b: string }[]) {
      await store.run(`INSERT INTO memory_links (a, b, kind, auto, created) VALUES (?,?,'link',0,?) ON CONFLICT (a, b) DO NOTHING`, l.a, l.b, now());
    }
    kvSet(key, now());
    console.log(`memory: shared DB ${store.label}, copied ${rows.length} local notes in`);
  } catch (e) { console.error(`memory: shared DB ${store.label} not ready:`, (e as Error).message); }
}

// ---------- notes ----------
export async function saveMemory(m: { id?: string; scope: string; title: string; body: string; category?: string; tags?: string[] | string; importance?: number }) {
  const tags = Array.isArray(m.tags) ? m.tags.join(',') : (m.tags ?? '');
  const existing = m.id ? await getMemory(m.id) : await store.get<Memory>(`SELECT ${store.cols} FROM memories WHERE scope = ? AND lower(title) = lower(?)`, m.scope, m.title);
  if (existing) {
    await store.run(`UPDATE memories SET title = ?, ${pg ? 'text' : 'body'} = ?, category = ?, tags = ?, importance = ?, scope = ?, updated = ?${pg && m.importance !== undefined ? ', rated = 1' : ''} WHERE id = ?`,
      m.title, m.body, m.category ?? existing.category, tags || existing.tags, m.importance ?? existing.importance, m.scope, now(), existing.id);
    bus.emit({ t: 'memory' });
    return (await getMemory(existing.id))!;
  }
  const id = uid();
  if (pg) {
    await store.run(`INSERT INTO memories (id, scope, title, text, category, tags, importance, rated, created, updated, origin) VALUES (?,?,?,?,?,?,?,?,?,?,'keel')`,
      id, m.scope, m.title, m.body, m.category ?? 'note', tags, m.importance ?? 3, m.importance !== undefined ? 1 : 0, now(), now());
  } else {
    await store.run('INSERT INTO memories (id, scope, title, body, category, tags, importance, created, updated) VALUES (?,?,?,?,?,?,?,?,?)',
      id, m.scope, m.title, m.body, m.category ?? 'note', tags, m.importance ?? 3, now(), now());
  }
  bus.emit({ t: 'memory' });
  return (await getMemory(id))!;
}
export const getMemory = (id: string) => store.get<Memory>(`SELECT ${store.cols} FROM memories WHERE id = ?`, id);
export async function deleteMemory(id: string) {
  await store.run('DELETE FROM memory_links WHERE a = ? OR b = ?', id, id);
  await store.run('DELETE FROM memories WHERE id = ?', id);
  bus.emit({ t: 'memory' });
}

const words = (s: string) => [...new Set(s.toLowerCase().match(/[a-z0-9][a-z0-9_.-]{2,}/g) ?? [])].filter((w) => !STOP.has(w));
const STOP = new Set('the and for with that this from you your are was were have has can not but all any into what when where which how why who its our out use using make made just also then than them they there here about would could should will shall over more some such only very'.split(' '));

export async function searchMemories(q: string, scopes: string[], limit = 20) {
  const rows = await store.all<Memory>(`SELECT ${store.cols} FROM memories WHERE scope IN (${scopes.map(() => '?').join(',')}) ORDER BY importance DESC, updated DESC LIMIT 2000`, ...scopes);
  const ws = words(q);
  if (!ws.length) return rows.slice(0, limit);
  return rows.map((m) => {
    const hay = `${m.title} ${m.tags} ${m.category}`.toLowerCase(), body = m.body.toLowerCase();
    let score = 0;
    for (const w of ws) { if (hay.includes(w)) score += 3; else if (body.includes(w)) score += 1; }
    return { m, score: score ? score + m.importance * 0.3 : 0 };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.m);
}

export async function listMemories(scope?: string) {
  return scope ? store.all<Memory>(`SELECT ${store.cols} FROM memories WHERE scope = ? ORDER BY updated DESC`, scope)
    : store.all<Memory>(`SELECT ${store.cols} FROM memories ORDER BY updated DESC`);
}
export const links = () => store.all<{ a: string; b: string }>('SELECT a, b FROM memory_links');
export async function link(a: string, b: string) {
  if (a === b) return;
  const [x, y] = [a, b].sort() as [string, string];
  if (pg) await store.run(`INSERT INTO memory_links (a, b, kind, auto, created) VALUES (?, ?, 'link', 0, ?) ON CONFLICT (a, b) DO NOTHING`, x, y, now());
  else await store.run('INSERT OR IGNORE INTO memory_links (a, b) VALUES (?, ?)', x, y);
  bus.emit({ t: 'memory' });
}
export async function unlink(a: string, b: string) {
  const [x, y] = [a, b].sort() as [string, string];
  await store.run('DELETE FROM memory_links WHERE a = ? AND b = ?', x, y);
  bus.emit({ t: 'memory' });
}

/** Hidden context for a prompt: titles of matching memories, so the agent knows what to memory_get. */
export async function memoryHint(chat: ChatRow, prompt: string, firstTurn: boolean) {
  const scopes = [scopeOf(chat), 'global'];
  const hits = await searchMemories(prompt, scopes, 6);
  const top = firstTurn ? await store.all<Memory>(`SELECT ${store.cols} FROM memories WHERE scope IN (?, 'global') AND importance >= 4 ORDER BY importance DESC, updated DESC LIMIT 8`, scopes[0]!) : [];
  const all = [...new Map([...top, ...hits].map((m) => [m.id, m])).values()];
  if (!all.length) return '';
  for (const m of hits) await store.run('UPDATE memories SET hits = hits + 1 WHERE id = ?', m.id);
  return `Keel memory notes that may be relevant (read with memory_get <id> before relying on them):\n${all.map((m) => `- [${shortId(m.id)}] (${m.category}) ${m.title}`).join('\n')}`;
}

/** For the doctor: is the store reachable, and how many notes. */
export async function memoryHealth() {
  const r = await store.get<{ n: number }>('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM memories');
  return { ...memoryStore(), notes: Number(r?.n ?? 0) };
}
